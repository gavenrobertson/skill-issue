---
title: "Transformers and LLMs: Challenges"
summary: Hard problems that assemble a working LLM inference stack, from causal self-attention and rotary multi-head attention to a complete tiny decoder-only model, a seeded top-k/top-p sampler, a KV-cache equivalence check and ggml's Q4_0 weight format.
---

These problems build, piece by piece, what llama.cpp does when you type a prompt: project and attend,
rotate positions, run a full model forward, sample the next token reproducibly, cache keys and values, and
store weights in 4 bits. The specifications are exact. Floating-point outputs use the stated decimals,
and the tests were checked so that correct solutions print the same digits whatever reasonable order
they add in. Hidden tests include single-token sequences, exact logit ties, and contexts that fill up.

## Warm-up: predict the output

:::quiz
A model generates 4 tokens greedily after a 3-token prompt. Without a cache, every step reruns the model
on the whole sequence; with a cache, only new positions get keys and values. How many key/value rows
does a one-layer model compute in each case?

- [ ] 12 and 4
- [x] 18 and 6
- [ ] 22 and 7
- [ ] 18 and 4

Without a cache the four forward passes see lengths 3, 4, 5 and 6: `18` rows. With a cache the prefill
computes 3 rows and each of the next three steps one more: `6`. (The 4th generated token is never fed
back, so its key and value are never needed.)
:::

:::quiz
Under the track's sampling rules, what does top-p sampling with `p = 0.01` reduce to?

- [ ] uniform sampling over all tokens
- [x] greedy decoding (the largest logit, ties to the smaller ID), although one random number is still drawn
- [ ] an error, because no token has probability 0.01
- [ ] sampling among the tokens with probability below 0.01

The running sum reaches `0.01` at the very first token (the most likely one), so only it is kept. Its
renormalized probability is 1, so every draw selects it. The generator still advances, which matters
when a later step uses a larger `p`.
:::

## Problems

:::exercise Causal self-attention from embeddings {hard}
Implement one causal self-attention head starting from the input embeddings: project with learned
matrices, then attend.

`Q = X Wq`, `K = X Wk`, `V = X Wv` (`X` is `n x d_model`, each `W` is `d_model x d_k`); scores
`q_i · k_j / sqrt(d_k)` for `j <= i`; stable softmax per row; `out_i = sum_j w_ij v_j`.

**Input:** `n d_model d_k`, then `X`, `Wq`, `Wk`, `Wv` (rows of reals).
**Output:**

```
weights:
<n rows of n weights; masked entries 0.0000>
output:
<n rows of d_k values>
focus: f0 f1 ... f(n-1)
```

All reals with 4 decimals. `focus` gives, for each row `i`, the position `j <= i` with the largest
**score**; scores within `1e-9` count as equal and the smaller `j` wins.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n, dm, dk;
    std::cin >> n >> dm >> dk;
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
Mat matmul(const Mat& a, const Mat& b) {
    Mat c(a.size(), std::vector<double>(b[0].size(), 0.0));
    for (std::size_t i = 0; i < a.size(); ++i)
        for (std::size_t k = 0; k < b.size(); ++k)
            for (std::size_t j = 0; j < b[0].size(); ++j) c[i][j] += a[i][k] * b[k][j];
    return c;
}
void print(const Mat& m) {
    for (const auto& row : m) {
        for (std::size_t j = 0; j < row.size(); ++j) std::cout << (j ? " " : "") << fmt(row[j], 4);
        std::cout << '\n';
    }
}

int main() {
    int n, dm, dk;
    std::cin >> n >> dm >> dk;
    Mat x = read(n, dm), wq = read(dm, dk), wk = read(dm, dk), wv = read(dm, dk);
    Mat q = matmul(x, wq), k = matmul(x, wk), v = matmul(x, wv);
    const double kTie = 1e-9;
    Mat w(n, std::vector<double>(n, 0.0)), out(n, std::vector<double>(dk, 0.0));
    std::vector<int> focus(n);
    for (int i = 0; i < n; ++i) {
        std::vector<double> s(i + 1);
        for (int j = 0; j <= i; ++j) {
            double dot = 0;
            for (int c = 0; c < dk; ++c) dot += q[i][c] * k[j][c];
            s[j] = dot / std::sqrt(static_cast<double>(dk));
        }
        int best = 0;
        for (int j = 1; j <= i; ++j)
            if (s[j] > s[best] + kTie) best = j;
        focus[i] = best;
        double mx = *std::max_element(s.begin(), s.end()), sum = 0;
        for (int j = 0; j <= i; ++j) sum += w[i][j] = std::exp(s[j] - mx);
        for (int j = 0; j <= i; ++j) w[i][j] /= sum;
        for (int j = 0; j <= i; ++j)
            for (int c = 0; c < dk; ++c) out[i][c] += w[i][j] * v[j][c];
    }
    std::cout << "weights:\n";
    print(w);
    std::cout << "output:\n";
    print(out);
    std::cout << "focus:";
    for (int f : focus) std::cout << ' ' << f;
    std::cout << '\n';
}
```

```hint
Build `Q`, `K`, `V` with one small matmul helper; everything after that is the causal attention of
lesson 1.
```

```hint
Find `focus` on the **scores** (exact sums of products), before the softmax: probabilities come out of
`exp` and are a worse place to compare.
```

```stdin
3 3 2
1 0 1
0 2 0
1 1 -1
1 0
0 1
1 1
1 0
0 1
0 0
1 0
0 1
1 1
```

```expected
weights:
1.0000 0.0000 0.0000
0.0558 0.9442 0.0000
0.3333 0.3333 0.3333
output:
2.0000 1.0000
0.1116 1.9442
0.6667 1.0000
focus: 0 1 0
```

```stdin
2 2 2
1 1
1 1
1 0
0 1
1 0
0 1
2 0
0 3
```

```expected
weights:
1.0000 0.0000
0.5000 0.5000
output:
2.0000 3.0000
2.0000 3.0000
focus: 0 0
```

```stdin
4 2 2
0.5 -0.5
1 0.25
-1 1
0.2 0.8
1 0.5
-0.5 1
0.3 0.7
1 -1
1 0
0.5 2
```

```expected hidden
weights:
1.0000 0.0000 0.0000 0.0000
0.4147 0.5853 0.0000 0.0000
0.6814 0.2277 0.0908 0.0000
0.4598 0.3138 0.0782 0.1482
output:
0.2500 -1.0000
0.7622 -0.1220
0.3811 -0.3859
0.5178 0.0907
focus: 0 1 0 0
```

```stdin
1 2 1
3 -4
0.5
0.25
2
1
-1
1
```

```expected hidden
weights:
1.0000
output:
-7.0000
focus: 0
```
:::

:::exercise Rotary multi-head attention {hard}
Implement the attention sub-layer of a Llama-style model: projections, **RoPE** on queries and keys, causal
multi-head attention and the output projection.

1. `Q = X Wq`, `K = X Wk`, `V = X Wv`, all `n x d_model` (each `W` is `d_model x d_model`).
2. Split into `h` heads of `d_head = d_model / h` columns.
3. Within each head, rotate the query and key of position `pos` (its row index) with RoPE on adjacent
   pairs: pair `i` (head columns `2i`, `2i + 1`) by the angle `pos * base^(-2i / d_head)`.
4. Causal attention per head with scale `1 / sqrt(d_head)` and a stable softmax.
5. Concatenate the heads into `n x d_model` and multiply by `Wo` (`d_model x d_model`).

**Input:** `n d_model h base`, then `X`, `Wq`, `Wk`, `Wv`, `Wo`.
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
    double base;
    std::cin >> n >> dm >> h >> base;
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
Mat matmul(const Mat& a, const Mat& b) {
    Mat c(a.size(), std::vector<double>(b[0].size(), 0.0));
    for (std::size_t i = 0; i < a.size(); ++i)
        for (std::size_t k = 0; k < b.size(); ++k)
            for (std::size_t j = 0; j < b[0].size(); ++j) c[i][j] += a[i][k] * b[k][j];
    return c;
}

// rotate the columns [c0, c0 + dh) of every row by RoPE, position = row index
void rope(Mat& m, int c0, int dh, double base) {
    for (std::size_t pos = 0; pos < m.size(); ++pos)
        for (int i = 0; i < dh / 2; ++i) {
            double angle = static_cast<double>(pos) * std::pow(base, -2.0 * i / dh);
            double c = std::cos(angle), s = std::sin(angle);
            double a = m[pos][c0 + 2 * i], b = m[pos][c0 + 2 * i + 1];
            m[pos][c0 + 2 * i] = a * c - b * s;
            m[pos][c0 + 2 * i + 1] = a * s + b * c;
        }
}

int main() {
    int n, dm, h;
    double base;
    std::cin >> n >> dm >> h >> base;
    Mat x = read(n, dm), wq = read(dm, dm), wk = read(dm, dm), wv = read(dm, dm), wo = read(dm, dm);
    Mat q = matmul(x, wq), k = matmul(x, wk), v = matmul(x, wv);
    const int dh = dm / h;
    Mat concat(n, std::vector<double>(dm, 0.0));
    for (int head = 0; head < h; ++head) {
        const int c0 = head * dh;
        rope(q, c0, dh, base);
        rope(k, c0, dh, base);
        for (int i = 0; i < n; ++i) {
            std::vector<double> w(i + 1);
            for (int j = 0; j <= i; ++j) {
                double dot = 0;
                for (int c = c0; c < c0 + dh; ++c) dot += q[i][c] * k[j][c];
                w[j] = dot / std::sqrt(static_cast<double>(dh));
            }
            double mx = *std::max_element(w.begin(), w.end()), sum = 0;
            for (double& s : w) sum += s = std::exp(s - mx);
            for (int j = 0; j <= i; ++j)
                for (int c = c0; c < c0 + dh; ++c) concat[i][c] += w[j] / sum * v[j][c];
        }
    }
    Mat out = matmul(concat, wo);
    for (const auto& row : out) {
        for (int c = 0; c < dm; ++c) std::cout << (c ? " " : "") << fmt(row[c], 4);
        std::cout << '\n';
    }
}
```

```hint
RoPE uses the **head** dimension: the frequencies restart in every head, `theta_i = base^(-2i/d_head)`
with `i` counting pairs inside the head.
```

```hint
Values are not rotated, only queries and keys. And position 0 is never rotated at all (angle 0), which
makes a good first check.
```

```stdin
2 4 2 10000
1 0 0 1
0 1 1 0
1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1
1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1
1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1
1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1
```

```expected
1.0000 0.0000 0.0000 1.0000
0.2138 0.7862 0.5280 0.4720
```

```stdin
3 2 1 100
1 0.5
-0.5 1
0.25 -1
1 0.2 -0.3 0.9
0.6 -0.4 0.1 1.1
1 0 0 1
0 1 1 0
```

```expected
0.5000 1.0000
0.8997 -0.1990
-0.1201 0.3420
```

```stdin
3 4 1 10000
0.2 -0.4 0.6 0.1
-0.3 0.5 0.2 -0.7
0.9 0.1 -0.5 0.3
0.5 0 0.2 -0.1 0.1 0.4 0 0.3 -0.2 0.1 0.6 0 0 -0.3 0.1 0.5
0.3 0.2 0 0.1 -0.1 0.6 0.2 0 0 0.1 0.4 -0.2 0.2 0 -0.1 0.7
1 0 0.5 0 0 1 0 0.5 0.5 0 1 0 0 0.5 0 1
0.6 -0.2 0 0.1 0.1 0.7 -0.3 0 0 0.2 0.5 0.1 -0.1 0 0.2 0.8
```

```expected hidden
0.2750 -0.2050 0.4350 0.0400
0.0946 -0.0112 0.1415 -0.1835
0.2068 -0.0018 0.0900 0.0181
```
:::

:::exercise Forward pass of a tiny language model {hard}
Run a complete (pre-trained) one-layer decoder-only transformer, **TinyLM**, on a token sequence and
predict the next token at every position.

**TinyLM:** vocabulary `V`, width `d`, MLP width `f`, maximum context `C`; RMSNorm with `eps = 1e-5`
(`rms(x, g)_i = g_i * x_i / sqrt(mean(x^2) + 1e-5)`); row vectors times matrices; no biases.

```
x_i   = E[t_i] + P[i]                                   token + learned position embedding
a_i   = rms(x_i, g1);  q_i = a_i Wq,  k_i = a_i Wk,  v_i = a_i Wv
x_i  += (sum_{j<=i} softmax_j(q_i·k_j / sqrt(d)) v_j) Wo  single-head causal attention
x_i  += relu(rms(x_i, g2) W1) W2                          MLP
h_i   = rms(x_i, gf);  logits_i[v] = h_i · E[v]           tied LM head
```

**Input:** `V d f C`; then `E` (`V x d`), `P` (`C x d`), `g1` (`d`), `Wq`, `Wk`, `Wv`, `Wo` (each `d x d`),
`g2` (`d`), `W1` (`d x f`), `W2` (`f x d`), `gf` (`d`); then `n` (`1 <= n <= C`) and the `n` token IDs.
**Output:** `logits:` and the `V` logits of the **last** position (4 decimals); then `next:` and, for every
position, the argmax of its logits (values within `1e-9` count as equal; the smaller ID wins).

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int v, d, f, c;
    std::cin >> v >> d >> f >> c;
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
Vec mul(const Vec& x, const Mat& w) {
    Vec out(w[0].size(), 0.0);
    for (std::size_t i = 0; i < x.size(); ++i)
        for (std::size_t j = 0; j < out.size(); ++j) out[j] += x[i] * w[i][j];
    return out;
}
Vec rms(const Vec& x, const Vec& g) {
    double ms = 0;
    for (double v : x) ms += v * v;
    ms /= static_cast<double>(x.size());
    Vec out(x.size());
    for (std::size_t i = 0; i < x.size(); ++i) out[i] = g[i] * x[i] / std::sqrt(ms + 1e-5);
    return out;
}

struct TinyLM {
    int v, d, f, c;
    Mat e, p, wq, wk, wv, wo, w1, w2;
    Vec g1, g2, gf;

    // logits for every position of `tokens`
    Mat forward(const std::vector<int>& tokens) const {
        const std::size_t n = tokens.size();
        Mat x(n), q(n), k(n), val(n);
        for (std::size_t i = 0; i < n; ++i) {
            x[i] = e[static_cast<std::size_t>(tokens[i])];
            for (int j = 0; j < d; ++j) x[i][j] += p[i][j];
            Vec a = rms(x[i], g1);
            q[i] = mul(a, wq), k[i] = mul(a, wk), val[i] = mul(a, wv);
        }
        Mat logits(n);
        for (std::size_t i = 0; i < n; ++i) {
            Vec s(i + 1);
            for (std::size_t j = 0; j <= i; ++j) {
                double dot = 0;
                for (int t = 0; t < d; ++t) dot += q[i][t] * k[j][t];
                s[j] = dot / std::sqrt(static_cast<double>(d));
            }
            double mx = *std::max_element(s.begin(), s.end()), sum = 0;
            for (double& z : s) sum += z = std::exp(z - mx);
            Vec attn(d, 0.0);
            for (std::size_t j = 0; j <= i; ++j)
                for (int t = 0; t < d; ++t) attn[t] += s[j] / sum * val[j][t];
            Vec o = mul(attn, wo);
            for (int t = 0; t < d; ++t) x[i][t] += o[t];
            Vec hid = mul(rms(x[i], g2), w1);
            for (double& z : hid) z = std::max(z, 0.0);
            Vec m = mul(hid, w2);
            for (int t = 0; t < d; ++t) x[i][t] += m[t];
            Vec h = rms(x[i], gf);
            logits[i].assign(v, 0.0);
            for (int tok = 0; tok < v; ++tok)
                for (int t = 0; t < d; ++t) logits[i][tok] += h[t] * e[tok][t];
        }
        return logits;
    }
};

int main() {
    TinyLM m;
    std::cin >> m.v >> m.d >> m.f >> m.c;
    m.e = read(m.v, m.d);
    m.p = read(m.c, m.d);
    m.g1 = read(1, m.d)[0];
    m.wq = read(m.d, m.d), m.wk = read(m.d, m.d), m.wv = read(m.d, m.d), m.wo = read(m.d, m.d);
    m.g2 = read(1, m.d)[0];
    m.w1 = read(m.d, m.f), m.w2 = read(m.f, m.d);
    m.gf = read(1, m.d)[0];
    int n;
    std::cin >> n;
    std::vector<int> tokens(n);
    for (auto& t : tokens) std::cin >> t;

    Mat logits = m.forward(tokens);
    std::cout << "logits:";
    for (double z : logits.back()) std::cout << ' ' << fmt(z, 4);
    std::cout << "\nnext:";
    const double kTie = 1e-9;
    for (const auto& row : logits) {
        int best = 0;
        for (int tok = 1; tok < m.v; ++tok)
            if (row[tok] > row[best] + kTie) best = tok;
        std::cout << ' ' << best;
    }
    std::cout << '\n';
}
```

```hint
Write it as the sequence in the box, one position at a time for the per-position parts. Compute `q`, `k`,
`v` for all positions from the **embeddings** first; the residual updates come after.
```

```hint
The LM head is tied: the logit of token `v` is the dot product of the final normalized state with row
`v` of the **embedding** matrix `E`.
```

```hint
Check the trivial cases: with `n = 1` the attention output is just `v_0`; with `Wo`, `W2` all zero the
logits are `rms(E[t] + P[i], gf) · E[v]`.
```

```stdin
4 2 2 4
1 0
0 1
-1 0
0 -1
0 0
0.1 0
0 0.1
0.1 0.1
1 1
1 0 0 1
1 0 0 1
1 0 0 1
0 0 0 0
1 1
0 0 0 0
0 0 0 0
1 1
3
0 1 2
```

```expected
logits: -1.4072 0.1407 1.4072 -0.1407
next: 0 1 2
```

```stdin
5 4 3 6
0.5 -0.2 0.1 0.3
-0.4 0.6 0.2 -0.1
0.1 0.1 -0.7 0.4
0.3 -0.5 0.4 0.2
-0.2 -0.3 -0.1 -0.6
0.05 0 0 0
0 0.05 0 0
0 0 0.05 0
0 0 0 0.05
0.05 0.05 0 0
0 0 0.05 0.05
1 1 1 1
0.4 -0.1 0.2 0 0.1 0.3 0 -0.2 -0.3 0 0.5 0.1 0.2 0.2 -0.1 0.4
0.1 0.5 -0.2 0.3 0 0.2 0.4 -0.1 0.3 -0.3 0.1 0.2 -0.2 0.1 0 0.5
0.6 0 0.1 -0.2 0.2 0.4 0 0.1 -0.1 0.3 0.5 0 0 -0.2 0.1 0.7
0.5 0.1 0 -0.1 -0.2 0.6 0.1 0 0 0.2 0.4 0.3 0.1 0 -0.3 0.5
1 1 1 1
0.5 -0.3 0.2 0.1 0.4 -0.2 -0.3 0.2 0.6 0.2 0.1 -0.4
0.3 -0.2 0.1 0.4 0.2 -0.1 -0.3 0.5 0 0.1 -0.2 0.3
1.2 0.8 1 0.9
4
0 3 1 4
```

```expected
logits: -1.0272 0.3410 -0.4943 -0.5899 1.2595
next: 0 0 1 4
```

```stdin
3 2 1 2
1 0
0 1
1 0
0 0
0 0
1 1
0 0 0 0
0 0 0 0
0 0 0 0
0 0 0 0
1 1
0 0
0 0
1 1
2
2 1
```

```expected hidden
logits: 0.0000 1.4142 0.0000
next: 0 1
```

```stdin
4 2 2 4
1 0
0 1
-1 0
0 -1
0 0
0.1 0
0 0.1
0.1 0.1
1 1
1 0 0 1
1 0 0 1
1 0 0 1
0 0 0 0
1 1
0 0 0 0
0 0 0 0
1 1
1
3
```

```expected hidden
logits: 0.0000 -1.4142 0.0000 1.4142
next: 3
```
:::

:::exercise Seeded top-k and top-p generation {hard}
Generate text from a **bigram language model** (the logits for the next token depend only on the
current token) with the track's sampling rules from the generation lesson, exactly: order by logit
(ties: smaller ID first), top-k (`0` = all), stable softmax with temperature, top-p (keep through the
first token whose running sum is `>= p`, then renormalize), and one `rng.uniform()` per sampled token
with the first kept token whose running sum exceeds `u` (`u < cum`; if none, the last kept token).
The `Rng` is the track's splitmix64 generator.

Token 0 is `<eos>`. A run starts from a given token, samples up to `N` tokens, and stops right after
sampling `<eos>` (which is printed).

**Input:** `V`, then `V` words (the vocabulary, word 0 is `<eos>`), then the `V x V` logit table (row =
current token, column = next token). Then `r` and `r` runs, each `start N T k p seed`; every run creates
a fresh `Rng(seed)`.
**Output:** per run, `run i:` followed by the sampled words separated by spaces.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int v;
    std::cin >> v;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <numeric>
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
};

int sample(const std::vector<double>& l, double temperature, int k, double top_p, Rng& rng) {
    const int v = static_cast<int>(l.size());
    std::vector<int> order(v);
    std::iota(order.begin(), order.end(), 0);
    std::stable_sort(order.begin(), order.end(), [&](int a, int b) { return l[a] > l[b]; });
    if (k > 0 && k < v) order.resize(static_cast<std::size_t>(k));
    std::vector<double> prob(order.size());
    double sum = 0;
    for (std::size_t i = 0; i < order.size(); ++i) sum += prob[i] = std::exp((l[order[i]] - l[order[0]]) / temperature);
    for (double& x : prob) x /= sum;
    std::size_t keep = order.size();
    if (top_p < 1.0) {
        double cum = 0;
        for (std::size_t i = 0; i < order.size(); ++i) {
            cum += prob[i];
            if (cum >= top_p) {
                keep = i + 1;
                break;
            }
        }
    }
    double kept = 0;
    for (std::size_t i = 0; i < keep; ++i) kept += prob[i];
    double u = rng.uniform(), cum = 0;
    for (std::size_t i = 0; i < keep; ++i) {
        cum += prob[i] / kept;
        if (u < cum) return order[i];
    }
    return order[keep - 1];
}

int main() {
    int v;
    std::cin >> v;
    std::vector<std::string> words(v);
    for (auto& w : words) std::cin >> w;
    std::vector<std::vector<double>> table(v, std::vector<double>(v));
    for (auto& row : table)
        for (auto& x : row) std::cin >> x;
    int r;
    std::cin >> r;
    for (int run = 0; run < r; ++run) {
        int tok, n, k;
        double t, p;
        std::uint64_t seed;
        std::cin >> tok >> n >> t >> k >> p >> seed;
        Rng rng(seed);
        std::cout << "run " << run << ':';
        for (int s = 0; s < n; ++s) {
            tok = sample(table[tok], t, k, p, rng);
            std::cout << ' ' << words[tok];
            if (tok == 0) break;
        }
        std::cout << '\n';
    }
}
```

```hint
Write `sample(logits, T, k, p, rng)` as a function following the five steps literally, and test it
against the exercises of the generation lesson before building the loop around it.
```

```hint
Order with `std::stable_sort` on the logits (descending): equal logits stay in ID order. Every sampled
token consumes exactly one `uniform()`, even when only one token survives the filters.
```

```stdin
6
<eos> the cat sat on mat
0 3 0 0 0 0
0 0 2.5 0 0 2.4
0.5 0 0 3 0 0
0 0 0 0 3 0
0 3 0 0 0 0
2 0 0 0.5 0 0
3
0 12 1 0 1 42
0 12 1 2 0.9 42
0 12 0.5 0 1 7
```

```expected
run 0: the cat sat on the <eos>
run 1: the cat sat on the mat <eos>
run 2: the cat sat on the cat sat on the cat sat on
```

```stdin
4
<eos> a b c
0 1 1 1
1 0 2 2
1 2 0 2
1 2 2 0
3
1 10 1 0 1 1
1 10 1 1 1 1
2 10 2 3 0.8 99
```

```expected
run 0: c b b c b c <eos>
run 1: b a b a b a b a b a
run 2: a b <eos>
```

```stdin
3
<eos> x y
0 0 0
-1 0.5 0.5
-1 0.5 0.5
3
1 15 1 0 1 2024
1 15 1 0 0.4 2024
2 15 3 2 1 5
```

```expected hidden
run 0: y x x x y y x y x x y y y y x
run 1: x x x x x x x x x x x x x x x
run 2: x y x x x x y y x y x x y x y
```

```checks
must 0x9[eE]3779[bB]97[fF]4[aA]7[cC]15 :: Use the track's splitmix64 Rng.
```
:::

:::exercise KV cache equivalence check {hard}
Implement greedy generation for **TinyLM** (the model of the "Forward pass of a tiny language model"
problem, same input layout) twice: once **recomputing** the whole sequence at every step, and once with a
**KV cache** (prefill the prompt, then compute the query, key and value of only the newest position and
attend over the cached keys and values). Prove they agree and count the work.

**Generation:** starting from the prompt, repeat while fewer than `N` tokens have been generated and the
sequence is shorter than `C`: compute the last position's logits, take the argmax (ties within `1e-9`:
smaller ID) and append it.

**Counting:** a forward pass over `L` positions without cache computes `L` key/value rows and
`L(L+1)/2` attention scores. With the cache, the prefill over the `P` prompt tokens computes `P` rows
and `P(P+1)/2` scores, and each later step whose new token is the `L`-th position computes 1 row and `L`
scores.

**Input:** the TinyLM parameters as in the forward-pass problem; then `P` and the `P` prompt tokens
(`1 <= P <= C`); then `N`.
**Output:**

```
recompute: <generated IDs>
cached: <generated IDs>
identical: yes|no
max logit difference: D        (largest |difference| between the two methods' last-position logits over all steps, 6 decimals)
kv rows: recompute R, cached K
scores: recompute S1, cached S2
```

If no token can be generated (the prompt already fills the context), the two ID lists are empty.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int v, d, f, c;
    std::cin >> v >> d >> f >> c;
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
Vec mul(const Vec& x, const Mat& w) {
    Vec out(w[0].size(), 0.0);
    for (std::size_t i = 0; i < x.size(); ++i)
        for (std::size_t j = 0; j < out.size(); ++j) out[j] += x[i] * w[i][j];
    return out;
}
Vec rms(const Vec& x, const Vec& g) {
    double ms = 0;
    for (double v : x) ms += v * v;
    ms /= static_cast<double>(x.size());
    Vec out(x.size());
    for (std::size_t i = 0; i < x.size(); ++i) out[i] = g[i] * x[i] / std::sqrt(ms + 1e-5);
    return out;
}

struct TinyLM {
    int v, d, f, c;
    Mat e, p, wq, wk, wv, wo, w1, w2;
    Vec g1, g2, gf;

    struct Kv {                               // the cache: one key and value row per position
        Mat k, v;
    };

    // embedding + q/k/v of one position
    void project(int token, std::size_t pos, Vec& x, Vec& q, Vec& k, Vec& val) const {
        x = e[static_cast<std::size_t>(token)];
        for (int j = 0; j < d; ++j) x[j] += p[pos][j];
        Vec a = rms(x, g1);
        q = mul(a, wq), k = mul(a, wk), val = mul(a, wv);
    }
    // rest of the layer for one position, attending over keys/values [0, keys.size())
    Vec finish(Vec x, const Vec& q, const Mat& keys, const Mat& vals, long long& scores) const {
        Vec s(keys.size());
        for (std::size_t j = 0; j < keys.size(); ++j) {
            double dot = 0;
            for (int t = 0; t < d; ++t) dot += q[t] * keys[j][t];
            s[j] = dot / std::sqrt(static_cast<double>(d));
            ++scores;
        }
        double mx = *std::max_element(s.begin(), s.end()), sum = 0;
        for (double& z : s) sum += z = std::exp(z - mx);
        Vec attn(d, 0.0);
        for (std::size_t j = 0; j < keys.size(); ++j)
            for (int t = 0; t < d; ++t) attn[t] += s[j] / sum * vals[j][t];
        Vec o = mul(attn, wo);
        for (int t = 0; t < d; ++t) x[t] += o[t];
        Vec hid = mul(rms(x, g2), w1);
        for (double& z : hid) z = std::max(z, 0.0);
        Vec m = mul(hid, w2);
        for (int t = 0; t < d; ++t) x[t] += m[t];
        Vec h = rms(x, gf), logits(v, 0.0);
        for (int tok = 0; tok < v; ++tok)
            for (int t = 0; t < d; ++t) logits[tok] += h[t] * e[tok][t];
        return logits;
    }
};

int argmax(const Vec& l) {
    const double kTie = 1e-9;
    int best = 0;
    for (int i = 1; i < static_cast<int>(l.size()); ++i)
        if (l[i] > l[best] + kTie) best = i;
    return best;
}

int main() {
    TinyLM m;
    std::cin >> m.v >> m.d >> m.f >> m.c;
    m.e = read(m.v, m.d);
    m.p = read(m.c, m.d);
    m.g1 = read(1, m.d)[0];
    m.wq = read(m.d, m.d), m.wk = read(m.d, m.d), m.wv = read(m.d, m.d), m.wo = read(m.d, m.d);
    m.g2 = read(1, m.d)[0];
    m.w1 = read(m.d, m.f), m.w2 = read(m.f, m.d);
    m.gf = read(1, m.d)[0];
    int plen, n;
    std::cin >> plen;
    std::vector<int> prompt(plen);
    for (auto& t : prompt) std::cin >> t;
    std::cin >> n;

    // 1) recompute everything at every step
    std::vector<int> seq = prompt, gen_a;
    std::vector<Vec> logits_a;
    long long rows_a = 0, scores_a = 0;
    while (static_cast<int>(gen_a.size()) < n && static_cast<int>(seq.size()) < m.c) {
        const std::size_t len = seq.size();
        Mat x(len), q(len), k(len), val(len);
        for (std::size_t i = 0; i < len; ++i) m.project(seq[i], i, x[i], q[i], k[i], val[i]);
        rows_a += static_cast<long long>(len);
        Vec last;
        for (std::size_t i = 0; i < len; ++i) {
            Mat keys(k.begin(), k.begin() + static_cast<std::ptrdiff_t>(i + 1));
            Mat vals(val.begin(), val.begin() + static_cast<std::ptrdiff_t>(i + 1));
            last = m.finish(x[i], q[i], keys, vals, scores_a);   // all rows, as a full forward pass does
        }
        logits_a.push_back(last);
        gen_a.push_back(argmax(last));
        seq.push_back(gen_a.back());
    }

    // 2) KV cache: prefill, then one new position per step
    TinyLM::Kv cache;
    std::vector<int> gen_b;
    std::vector<Vec> logits_b;
    long long rows_b = 0, scores_b = 0;
    seq = prompt;
    std::size_t done = 0;                      // positions already in the cache
    while (static_cast<int>(gen_b.size()) < n && static_cast<int>(seq.size()) < m.c) {
        Vec last;
        for (; done < seq.size(); ++done) {    // prefill: whole prompt; later: just the newest token
            Vec x, q, k, val;
            m.project(seq[done], done, x, q, k, val);
            cache.k.push_back(k);
            cache.v.push_back(val);
            ++rows_b;
            last = m.finish(x, q, cache.k, cache.v, scores_b);
        }
        logits_b.push_back(last);
        gen_b.push_back(argmax(last));
        seq.push_back(gen_b.back());
    }

    double diff = 0;
    for (std::size_t s = 0; s < logits_a.size() && s < logits_b.size(); ++s)
        for (int t = 0; t < m.v; ++t) diff = std::max(diff, std::abs(logits_a[s][t] - logits_b[s][t]));
    std::cout << "recompute:";
    for (int t : gen_a) std::cout << ' ' << t;
    std::cout << "\ncached:";
    for (int t : gen_b) std::cout << ' ' << t;
    std::cout << "\nidentical: " << (gen_a == gen_b ? "yes" : "no") << '\n';
    std::cout << "max logit difference: " << fmt(diff, 6) << '\n';
    std::cout << "kv rows: recompute " << rows_a << ", cached " << rows_b << '\n';
    std::cout << "scores: recompute " << scores_a << ", cached " << scores_b << '\n';
}
```

```hint
Split the forward pass into "project one position" (embedding, norm, `q`, `k`, `v`) and "finish one
position" (attention over a given list of keys and values, then the residuals, MLP and LM head). The
recompute version calls both for every position at every step; the cached version calls them only for
positions not yet in the cache.
```

```hint
In the cached version, the prefill also runs "finish" for every prompt position (a real multi-layer
model needs those outputs as the next layer's input), which is why it computes `P(P+1)/2` scores.
```

```hint
Count rows and scores where the work happens (increment a counter in the loops), then check the totals
against the formulas in the statement. If the generated tokens differ, the cache is being read at the
wrong positions.
```

```stdin
6 4 4 10
0.48 -0.28 0.29 0.58
0.2 0.48 -0.2 -0.78
0.02 0.14 -0.5 -0.18
-0.29 -0.76 -0.3 -0.19
-0.04 0.33 -0.16 0.77
0.5 0.68 0.31 0.27
0.07 0.6 -0.27 0.19
0.36 0.04 -0.43 -0.84
-0.83 -0.29 0.16 0.52
0.43 -0.39 0.86 -0.45
0.43 -0.86 0.51 0.34
0.91 0.79 0.38 0.68
0.48 0.22 -0.58 0.03
0.79 -0.52 0.95 0.09
-0.21 -0.99 -0.22 -0.64
0.31 0.8 0.82 0.23
1 1 1 1
-0.18 -0.63 0.3 0.09 0.34 -0.2 0.62 -0.46 -0.31 -0.37 0.2 0.64 -0.53 0.21 0.43 -0.44
-0.7 0.11 0.53 0.61 0.36 -0.13 -0.12 0.05 0.65 -0.32 -0.35 0.17 0.75 -0.5 -0.75 -0.62
0.1 0.17 -0.51 -0.5 0.15 0.23 0.3 0.37 -0.7 -0.02 0.54 0.73 -0.29 0.56 0.23 0.68
-0.43 0.31 0.55 -0.04 -0.64 -0.49 -0.55 -0.65 -0.56 0.19 -0.63 0.41 0.38 0.51 0.49 0.34
1 1 1 1
0.68 0.73 0.2 0.74 -0.63 -0.64 -0.7 -0.47 -0.2 -0.07 0.29 0.39 -0.67 -0.15 0.07 -0.2
-0.61 0.16 -0.2 0.29 -0.01 0.74 0.71 -0.68 0.42 0.35 -0.33 -0.61 -0.03 -0.23 0.38 0.67
1.0 0.9 1.0 1.1
3
1 4 2
7
```

```expected
recompute: 3 1 5 5 5 5 1
cached: 3 1 5 5 5 5 1
identical: yes
max logit difference: 0.000000
kv rows: recompute 42, cached 9
scores: recompute 161, cached 45
```

```stdin
4 2 2 4
1 0
0 1
-1 0
0 -1
0 0
0.1 0
0 0.1
0.1 0.1
1 1
1 0 0 1
1 0 0 1
1 0 0 1
0 0 0 0
1 1
0 0 0 0
0 0 0 0
1 1
1
1
10
```

```expected
recompute: 1 1 1
cached: 1 1 1
identical: yes
max logit difference: 0.000000
kv rows: recompute 6, cached 3
scores: recompute 10, cached 6
```

```stdin
4 2 2 4
1 0
0 1
-1 0
0 -1
0 0
0.1 0
0 0.1
0.1 0.1
1 1
1 0 0 1
1 0 0 1
1 0 0 1
0 0 0 0
1 1
0 0 0 0
0 0 0 0
1 1
4
0 1 2 3
5
```

```expected hidden
recompute:
cached:
identical: yes
max logit difference: 0.000000
kv rows: recompute 0, cached 0
scores: recompute 0, cached 0
```

```stdin
6 4 4 10
0.48 -0.28 0.29 0.58
0.2 0.48 -0.2 -0.78
0.02 0.14 -0.5 -0.18
-0.29 -0.76 -0.3 -0.19
-0.04 0.33 -0.16 0.77
0.5 0.68 0.31 0.27
0.07 0.6 -0.27 0.19
0.36 0.04 -0.43 -0.84
-0.83 -0.29 0.16 0.52
0.43 -0.39 0.86 -0.45
0.43 -0.86 0.51 0.34
0.91 0.79 0.38 0.68
0.48 0.22 -0.58 0.03
0.79 -0.52 0.95 0.09
-0.21 -0.99 -0.22 -0.64
0.31 0.8 0.82 0.23
1 1 1 1
-0.18 -0.63 0.3 0.09 0.34 -0.2 0.62 -0.46 -0.31 -0.37 0.2 0.64 -0.53 0.21 0.43 -0.44
-0.7 0.11 0.53 0.61 0.36 -0.13 -0.12 0.05 0.65 -0.32 -0.35 0.17 0.75 -0.5 -0.75 -0.62
0.1 0.17 -0.51 -0.5 0.15 0.23 0.3 0.37 -0.7 -0.02 0.54 0.73 -0.29 0.56 0.23 0.68
-0.43 0.31 0.55 -0.04 -0.64 -0.49 -0.55 -0.65 -0.56 0.19 -0.63 0.41 0.38 0.51 0.49 0.34
1 1 1 1
0.68 0.73 0.2 0.74 -0.63 -0.64 -0.7 -0.47 -0.2 -0.07 0.29 0.39 -0.67 -0.15 0.07 -0.2
-0.61 0.16 -0.2 0.29 -0.01 0.74 0.71 -0.68 0.42 0.35 -0.33 -0.61 -0.03 -0.23 0.38 0.67
1.0 0.9 1.0 1.1
1
0
20
```

```expected hidden
recompute: 5 1 4 5 5 5 5 5 1
cached: 5 1 4 5 5 5 5 5 1
identical: yes
max logit difference: 0.000000
kv rows: recompute 45, cached 9
scores: recompute 165, cached 45
```
:::

:::exercise ggml Q4_0 blocks {hard}
Quantize a weight vector into llama.cpp's **Q4_0** format and measure the damage.

The vector is split into blocks of **32** values. For each block:

1. `amax` is the largest `|x|` in the block and `max` is the first value (in block order) with
   `|x| == amax`, **with its sign**.
2. `d = max / -8` and `id = (d != 0) ? 1 / d : 0`.
3. Each value becomes `q = min(15, floor(x * id + 8.5))`, an integer in `0..15`.
4. Pack the 32 four-bit values into 16 bytes: byte `j` (`0 <= j < 16`) is `q[j] | (q[j + 16] << 4)`.
5. Dequantize: `x_hat = (q - 8) * d`.

(ggml stores `d` as a float16, making each block 18 bytes, or 4.5 bits per weight; here keep `d` as a
`double`.)

**Input:** `n` (a positive multiple of 32), then `n` reals.
**Output:** per block, `block b: d=D bytes=HH...` with `D` to 6 decimals and the 16 bytes as 32 lowercase
hex digits; then `max abs error: E` (6 decimals) over the whole vector; then
`size: fp32 F bytes, q4_0 Q bytes` (`Q = 18` per block).

```cpp starter
#include <cmath>
#include <cstdint>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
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

int main() {
    int n;
    std::cin >> n;
    std::vector<double> x(n);
    for (auto& v : x) std::cin >> v;
    double err = 0;
    for (int b = 0; b < n / 32; ++b) {
        const double* blk = x.data() + 32 * b;
        double amax = 0, mx = 0;
        for (int i = 0; i < 32; ++i)
            if (std::abs(blk[i]) > amax) amax = std::abs(blk[i]), mx = blk[i];
        double d = mx / -8, id = d != 0 ? 1 / d : 0;
        int q[32];
        for (int i = 0; i < 32; ++i) q[i] = std::min(15, static_cast<int>(std::floor(blk[i] * id + 8.5)));
        std::uint8_t packed[16];
        for (int j = 0; j < 16; ++j) packed[j] = static_cast<std::uint8_t>(q[j] | (q[j + 16] << 4));
        for (int i = 0; i < 32; ++i) err = std::max(err, std::abs((q[i] - 8) * d - blk[i]));
        std::cout << "block " << b << ": d=" << fmt(d, 6) << " bytes=";
        for (std::uint8_t byte : packed) std::cout << std::format("{:02x}", byte);
        std::cout << '\n';
    }
    std::cout << "max abs error: " << fmt(err, 6) << '\n';
    std::cout << "size: fp32 " << 4 * n << " bytes, q4_0 " << 18 * (n / 32) << " bytes\n";
}
```

```hint
Track `max` together with `amax` in one pass: update both only when `|x|` is **strictly** larger, which
keeps the first value on ties.
```

```hint
Because `d = max / -8`, the extreme value maps to `x * id = -8` and becomes `q = 0`, while the opposite
extreme `+8` would be `16` and is clamped to `15`. Q4_0 is slightly asymmetric on purpose: it uses all 16
codes.
```

```hint
The low nibble of byte `j` holds element `j` and the high nibble holds element `j + 16`: the two halves of
the block are interleaved, which lets SIMD code unpack them with one mask and one shift.
```

```stdin
32
1 -2 3 -4 5 -6 7 -8 0.6 -0.6 0.25 -0.25 2.6 -2.4 6 -6
0 1 2 3 4 5 6 7 -1 -2 -3 -4 -5 -6 -7 1.75
```

```expected
block 0: d=1.000000 bytes=8996abb4cdd2eff0796758483b261ea2
max abs error: 0.400000
size: fp32 128 bytes, q4_0 18 bytes
```

```stdin
64
0.12 -0.03 0.07 0.31 -0.22 0.05 0.18 -0.11 0.02 0.09 -0.27 0.14 0.01 -0.06 0.23 -0.19
0.04 -0.15 0.26 0.08 -0.02 0.13 -0.24 0.17 0.06 -0.09 0.21 -0.13 0.11 -0.01 0.16 -0.28
0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
```

```expected
block 0: d=-0.038750 bytes=75c916609e57e34b67a63fb4588a42fd
block 1: d=0.000000 bytes=88888888888888888888888888888888
max abs error: 0.018750
size: fp32 256 bytes, q4_0 36 bytes
```

```stdin
32
3 3 -3 1 1 1 1 1 1 1 1 1 1 1 1 1
-1 -1 -1 -1 -1 -1 -1 -1 -1 -1 -1 -1 -1 -1 -1 0.3
```

```expected hidden
block 0: d=-0.375000 bytes=b0b0bfb5b5b5b5b5b5b5b5b5b5b5b575
max abs error: 0.375000
size: fp32 128 bytes, q4_0 18 bytes
```
:::
