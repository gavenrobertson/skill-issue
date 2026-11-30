---
title: "Neural Networks from Scratch: Challenges"
summary: Hard problems that train and run complete neural networks reproducibly - a 2D classifier with mini-batch SGD, softmax regression with weight decay, early stopping on a regression network, a network inference engine with log-softmax, and XOR's local minima across seeds.
---

These problems are complete training programs. Each one fixes every source of randomness (the track's `Rng`, the initialization
rule, the shuffling rule), so a correct implementation reproduces the expected losses digit for digit. When yours doesn't, the
usual suspects are, in order: the order of random draws, a missing `1/B` in the gradient, the bias treated like a weight (or
penalized), and an off-by-one in what "loss at epoch e" means.

The conventions from the lessons, used by every problem below:

- **Initialization:** one `Rng` seeded with the given seed; layers in order; within a layer `W[i][j]` in row-major order, each
  `rng.uniform(-l, l)` with Xavier's `l = sqrt(6 / (n_in + n_out))`; biases 0.
- **Shuffling:** the same `Rng`, continuing after the initialization; at the start of every epoch the order is reset to
  `0 .. n-1` and shuffled with the module 1 Fisher-Yates `shuffle`; batches are consecutive slices (the last may be smaller).
- **Gradients** are means over the current batch; **cross-entropy** is computed from logits with log-sum-exp.

## Warm-up: predict the output

:::quiz
A training loop accidentally computes the batch gradient as the **sum** over the batch instead of the mean, with batch size 32.
What is the effect, compared with the correct code?

- [ ] None: the direction of the gradient is the same.
- [x] It behaves like the correct code with a learning rate 32 times larger (and the last, smaller batch gets a different factor).
- [ ] The loss is 32 times larger.
- [ ] The network can no longer learn.

The sum is `B` times the mean, so every step is `B` times longer: the same as multiplying the learning rate by `B`, which often
makes training diverge. The reported loss is unaffected (it's computed separately), which makes this bug sneaky.
:::

:::quiz
`logits = (1000, 0)`, true class `1`. What does the naive `-log(softmax(z)[1])` give in double precision, and what is the correct
cross-entropy?

- [ ] `inf` naive; `inf` correct, since the model is infinitely wrong
- [x] `inf` naive; `1000` with log-sum-exp
- [ ] `1000` both ways
- [ ] `0` naive; `1000` with log-sum-exp

`exp(1000)` overflows to `inf`, so the naive softmax gives class 1 the probability `1 / inf = 0`, and `-log(0) = inf` (class 0 even
gets `inf / inf = NaN`). With log-sum-exp, `LSE = 1000 + log(1 + e^-1000) = 1000`, and the loss is `LSE - z_1 = 1000`: large, finite
and correct, with a useful gradient.
:::

## Problems

:::exercise Train a 2D classifier {hard}
Train an MLP `2 → H (tanh) → K (softmax)` on 2D points with mini-batch SGD and report its progress and accuracy.

Follow the conventions above exactly: Xavier initialization (`W1` then `W2`), per-epoch reset-and-shuffle with the same `Rng`, batches
of `B`, mean gradients, update `θ -= lr · dθ` after each batch.

**Input:** `n m K H seed lr B E every`, then `n` training lines `x y label` and `m` test lines `x y label` (labels `0..K-1`).
**Output:** `epoch e: loss L` for `e = 0, every, 2·every, ...` up to `E`, where `L` is the mean cross-entropy over the **whole training
set** after `e` epochs (`L` in `std::format("{:.4f}")`); then `train accuracy a/n` and `test accuracy b/m` (predict the class with the
highest logit; the smallest index on ties); then `test predictions` followed by the `m` predicted classes separated by spaces.

```cpp starter
#include <cmath>
#include <cstdint>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n, m, K, H, B, E, every;
    std::uint64_t seed;
    double lr;
    std::cin >> n >> m >> K >> H >> seed >> lr >> B >> E >> every;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <format>
#include <iostream>
#include <utility>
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
    std::uint64_t below(std::uint64_t n) { return next() % n; }
};

template <typename T>
void shuffle(std::vector<T>& v, Rng& rng) {
    for (std::size_t i = v.size(); i > 1; --i) {
        const std::size_t j = rng.below(i);
        std::swap(v[i - 1], v[j]);
    }
}

using Vec = std::vector<double>;
using Mat = std::vector<Vec>;

struct MLP {
    Mat W1, W2;
    Vec b1, b2;

    MLP(int n_in, int H, int K, Rng& rng) : W1(n_in, Vec(H)), W2(H, Vec(K)), b1(H, 0.0), b2(K, 0.0) {
        for (Mat* W : {&W1, &W2}) {
            const double l = std::sqrt(6.0 / static_cast<double>(W->size() + (*W)[0].size()));
            for (auto& row : *W)
                for (double& v : row) v = rng.uniform(-l, l);
        }
    }
    // hidden activations and logits for one example
    Vec forward(const Vec& x, Vec& a1) const {
        a1 = b1;
        for (std::size_t i = 0; i < x.size(); ++i)
            for (std::size_t j = 0; j < a1.size(); ++j) a1[j] += x[i] * W1[i][j];
        for (double& v : a1) v = std::tanh(v);
        Vec z = b2;
        for (std::size_t j = 0; j < a1.size(); ++j)
            for (std::size_t k = 0; k < z.size(); ++k) z[k] += a1[j] * W2[j][k];
        return z;
    }
    void step(const Mat& X, const std::vector<int>& y, const std::vector<std::size_t>& order, std::size_t from,
              std::size_t to, double lr) {
        Mat dW1(W1.size(), Vec(b1.size(), 0.0)), dW2(W2.size(), Vec(b2.size(), 0.0));
        Vec db1(b1.size(), 0.0), db2(b2.size(), 0.0), a1;
        const double inv = 1.0 / static_cast<double>(to - from);
        for (std::size_t t = from; t < to; ++t) {
            const std::size_t r = order[t];
            Vec z = forward(X[r], a1);
            const double mx = *std::max_element(z.begin(), z.end());
            double s = 0;
            for (double& v : z) s += v = std::exp(v - mx);
            Vec dz1(a1.size(), 0.0);
            for (std::size_t k = 0; k < z.size(); ++k) {
                const double dz2 = (z[k] / s - (static_cast<int>(k) == y[r] ? 1.0 : 0.0)) * inv;
                db2[k] += dz2;
                for (std::size_t j = 0; j < a1.size(); ++j) {
                    dW2[j][k] += a1[j] * dz2;
                    dz1[j] += dz2 * W2[j][k];
                }
            }
            for (std::size_t j = 0; j < a1.size(); ++j) {
                dz1[j] *= 1 - a1[j] * a1[j];
                db1[j] += dz1[j];
                for (std::size_t i = 0; i < X[r].size(); ++i) dW1[i][j] += X[r][i] * dz1[j];
            }
        }
        for (std::size_t i = 0; i < W1.size(); ++i)
            for (std::size_t j = 0; j < b1.size(); ++j) W1[i][j] -= lr * dW1[i][j];
        for (std::size_t j = 0; j < W2.size(); ++j)
            for (std::size_t k = 0; k < b2.size(); ++k) W2[j][k] -= lr * dW2[j][k];
        for (std::size_t j = 0; j < b1.size(); ++j) b1[j] -= lr * db1[j];
        for (std::size_t k = 0; k < b2.size(); ++k) b2[k] -= lr * db2[k];
    }
    double loss(const Mat& X, const std::vector<int>& y) const {
        double L = 0;
        Vec a1;
        for (std::size_t r = 0; r < X.size(); ++r) {
            const Vec z = forward(X[r], a1);
            const double mx = *std::max_element(z.begin(), z.end());
            double s = 0;
            for (double v : z) s += std::exp(v - mx);
            L += (mx + std::log(s) - z[y[r]]) / static_cast<double>(X.size());
        }
        return L;
    }
    int predict(const Vec& x) const {
        Vec a1;
        const Vec z = forward(x, a1);
        return static_cast<int>(std::max_element(z.begin(), z.end()) - z.begin());
    }
};

int main() {
    int n, m, K, H, B, E, every;
    std::uint64_t seed;
    double lr;
    std::cin >> n >> m >> K >> H >> seed >> lr >> B >> E >> every;
    auto read = [](int count, Mat& X, std::vector<int>& y) {
        X.assign(count, Vec(2));
        y.assign(count, 0);
        for (int i = 0; i < count; ++i) std::cin >> X[i][0] >> X[i][1] >> y[i];
    };
    Mat X, Xt;
    std::vector<int> y, yt;
    read(n, X, y);
    read(m, Xt, yt);

    Rng rng(seed);
    MLP net(2, H, K, rng);
    std::vector<std::size_t> order(n);
    for (int e = 0; e <= E; ++e) {
        if (e % every == 0) std::cout << std::format("epoch {}: loss {:.4f}\n", e, net.loss(X, y));
        if (e == E) break;
        for (int i = 0; i < n; ++i) order[i] = static_cast<std::size_t>(i);
        shuffle(order, rng);
        for (std::size_t from = 0; from < order.size(); from += static_cast<std::size_t>(B))
            net.step(X, y, order, from, std::min(order.size(), from + static_cast<std::size_t>(B)), lr);
    }
    int train_ok = 0, test_ok = 0;
    for (int i = 0; i < n; ++i) train_ok += net.predict(X[i]) == y[i];
    std::vector<int> preds;
    for (int i = 0; i < m; ++i) {
        preds.push_back(net.predict(Xt[i]));
        test_ok += preds.back() == yt[i];
    }
    std::cout << "train accuracy " << train_ok << '/' << n << "\ntest accuracy " << test_ok << '/' << m << "\ntest predictions";
    for (int p : preds) std::cout << ' ' << p;
    std::cout << '\n';
}
```

```hint
Get the schedule right before worrying about the math: initialize `W1` and `W2` (that's `2·H + H·K` draws), and only then start the
epochs, each beginning with a reset and a shuffle that consume more draws from the **same** generator.
```

```hint
The loss printed at `epoch e` is a separate full pass over the training set with the current parameters, not an average of the batch
losses seen during the epoch.
```

```hint
Inside a batch, accumulate the gradient over its examples with the parameters fixed, and apply the update once at the end of the
batch. Divide by the size of **this** batch (the last one may be smaller).
```

```stdin
30 12 3 8 42 0.5 8 200 50
-1.9 0.5 0
0.9 -1.0 2
0.9 0.8 1
0.2 -1.0 2
0.8 0.9 1
-0.4 0.2 0
0.8 -1.0 2
-0.8 0.2 0
1.3 1.3 1
-1.5 -0.3 0
0.7 -1.8 2
1.6 1.1 1
0.6 1.9 1
-1.1 -0.4 0
-1.1 0.3 0
-0.8 -0.8 0
1.3 1.0 1
-0.3 -2.1 2
-0.5 -1.3 2
0.1 -1.2 2
0.9 -0.4 2
-1.2 -0.5 0
-1.3 -0.4 0
0.7 1.7 1
0.9 -1.5 2
1.0 1.7 1
-0.6 0.5 0
1.2 1.0 1
-0.2 -0.6 2
1.8 1.2 1
0.9 1.6 1
-0.5 -1.0 0
-0.5 -1.4 2
1.2 1.4 1
-0.1 -0.2 2
-1.9 0.7 0
1.9 1.3 1
-0.9 0.2 0
0.7 -0.5 2
1.5 1.3 1
0.9 -0.8 2
-0.7 -0.1 0
```

```expected
epoch 0: loss 1.2160
epoch 50: loss 0.0105
epoch 100: loss 0.0048
epoch 150: loss 0.0030
epoch 200: loss 0.0021
train accuracy 30/30
test accuracy 11/12
test predictions 1 2 2 1 2 0 1 0 2 1 2 0
```

```stdin
4 4 2 4 3 0.5 4 600 200
0 0 0
0 1 1
1 0 1
1 1 0
1 1 0
0 0 0
1 0 1
0 1 1
```

```expected
epoch 0: loss 0.7476
epoch 200: loss 0.0254
epoch 400: loss 0.0088
epoch 600: loss 0.0052
train accuracy 4/4
test accuracy 4/4
test predictions 0 0 1 1
```

```stdin
6 2 2 3 9 0.3 4 30 10
-2 0 0
-1 1 0
-1.5 -1 0
2 0 1
1 -1 1
1.5 1 1
-0.5 0 0
0.5 0 1
```

```expected hidden
epoch 0: loss 0.2416
epoch 10: loss 0.0351
epoch 20: loss 0.0167
epoch 30: loss 0.0108
train accuracy 6/6
test accuracy 2/2
test predictions 0 1
```

```stdin
30 12 3 2 7 1.0 30 100 25
-1.9 0.5 0
0.9 -1.0 2
0.9 0.8 1
0.2 -1.0 2
0.8 0.9 1
-0.4 0.2 0
0.8 -1.0 2
-0.8 0.2 0
1.3 1.3 1
-1.5 -0.3 0
0.7 -1.8 2
1.6 1.1 1
0.6 1.9 1
-1.1 -0.4 0
-1.1 0.3 0
-0.8 -0.8 0
1.3 1.0 1
-0.3 -2.1 2
-0.5 -1.3 2
0.1 -1.2 2
0.9 -0.4 2
-1.2 -0.5 0
-1.3 -0.4 0
0.7 1.7 1
0.9 -1.5 2
1.0 1.7 1
-0.6 0.5 0
1.2 1.0 1
-0.2 -0.6 2
1.8 1.2 1
0.9 1.6 1
-0.5 -1.0 0
-0.5 -1.4 2
1.2 1.4 1
-0.1 -0.2 2
-1.9 0.7 0
1.9 1.3 1
-0.9 0.2 0
0.7 -0.5 2
1.5 1.3 1
0.9 -0.8 2
-0.7 -0.1 0
```

```expected hidden
epoch 0: loss 1.1716
epoch 25: loss 0.0802
epoch 50: loss 0.0394
epoch 75: loss 0.0256
epoch 100: loss 0.0188
train accuracy 30/30
test accuracy 10/12
test predictions 1 2 2 1 1 0 1 0 2 1 2 0
```

```checks
must 0x9e3779b97f4a7c15 :: Use the track's splitmix64 Rng for initialization and shuffling.
mustnot std::shuffle :: Shuffle with the track's Fisher-Yates shuffle, not std::shuffle.
```
:::

:::exercise Softmax regression with weight decay {hard}
Train a **softmax regression** model (a linear classifier: `logits = x W + b`, no hidden layer) with mini-batch SGD and L2 weight decay.

`W` (`d × K`) and `b` start at **zero** (the loss is convex, so there is no symmetry to break). One `Rng` seeded with `seed` is used
only for the per-epoch reset-and-shuffle. For each batch: `dZ = (P - Y) / batch size`, `dW = Xᵀ dZ + λ W`, `db = column sums of dZ`,
then `W -= lr · dW`, `b -= lr · db` (the bias is not decayed).

**Input:** `n m d K seed lr lambda B E every`, then `n` training lines (`d` features, then the label) and `m` test lines (same format).
**Output:** `epoch e: loss L` for `e = 0, every, ...` up to `E`, with `L` = mean training cross-entropy `+ (λ/2) Σ W²`; then the `d`
rows of `W` and the line `b ...`, then `train accuracy a/n`, `test accuracy c/m`. Numbers in `std::format("{:.4f}")` separated by
spaces (`0.0000` instead of `-0.0000`); predictions take the highest logit, smallest index on ties.

```cpp starter
#include <cmath>
#include <cstdint>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n, m, d, K, B, E, every;
    std::uint64_t seed;
    double lr, lambda;
    std::cin >> n >> m >> d >> K >> seed >> lr >> lambda >> B >> E >> every;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <format>
#include <iostream>
#include <string>
#include <utility>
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
    std::uint64_t below(std::uint64_t n) { return next() % n; }
};

template <typename T>
void shuffle(std::vector<T>& v, Rng& rng) {
    for (std::size_t i = v.size(); i > 1; --i) {
        const std::size_t j = rng.below(i);
        std::swap(v[i - 1], v[j]);
    }
}

using Vec = std::vector<double>;
using Mat = std::vector<Vec>;

std::string f4(double x) {
    std::string s = std::format("{:.4f}", x);
    return s == "-0.0000" ? "0.0000" : s;
}

int main() {
    int n, m, d, K, B, E, every;
    std::uint64_t seed;
    double lr, lambda;
    std::cin >> n >> m >> d >> K >> seed >> lr >> lambda >> B >> E >> every;
    auto read = [d](int count, Mat& X, std::vector<int>& y) {
        X.assign(count, Vec(d));
        y.assign(count, 0);
        for (int i = 0; i < count; ++i) {
            for (double& v : X[i]) std::cin >> v;
            std::cin >> y[i];
        }
    };
    Mat X, Xt;
    std::vector<int> y, yt;
    read(n, X, y);
    read(m, Xt, yt);

    Mat W(d, Vec(K, 0.0));
    Vec b(K, 0.0);
    auto logits = [&](const Vec& x) {
        Vec z = b;
        for (int i = 0; i < d; ++i)
            for (int k = 0; k < K; ++k) z[k] += x[i] * W[i][k];
        return z;
    };
    auto loss = [&] {
        double L = 0;
        for (int r = 0; r < n; ++r) {
            const Vec z = logits(X[r]);
            const double mx = *std::max_element(z.begin(), z.end());
            double s = 0;
            for (double v : z) s += std::exp(v - mx);
            L += (mx + std::log(s) - z[y[r]]) / n;
        }
        double sq = 0;
        for (const auto& row : W)
            for (double v : row) sq += v * v;
        return L + lambda / 2 * sq;
    };
    auto predict = [&](const Vec& x) {
        const Vec z = logits(x);
        return static_cast<int>(std::max_element(z.begin(), z.end()) - z.begin());
    };

    Rng rng(seed);
    std::vector<int> order(n);
    for (int e = 0; e <= E; ++e) {
        if (e % every == 0) std::cout << "epoch " << e << ": loss " << f4(loss()) << '\n';
        if (e == E) break;
        for (int i = 0; i < n; ++i) order[i] = i;
        shuffle(order, rng);
        for (int from = 0; from < n; from += B) {
            const int to = std::min(n, from + B);
            Mat dW(d, Vec(K, 0.0));
            Vec db(K, 0.0);
            for (int t = from; t < to; ++t) {
                const int r = order[t];
                Vec z = logits(X[r]);
                const double mx = *std::max_element(z.begin(), z.end());
                double s = 0;
                for (double& v : z) s += v = std::exp(v - mx);
                for (int k = 0; k < K; ++k) {
                    const double dz = (z[k] / s - (k == y[r] ? 1.0 : 0.0)) / (to - from);
                    db[k] += dz;
                    for (int i = 0; i < d; ++i) dW[i][k] += X[r][i] * dz;
                }
            }
            for (int i = 0; i < d; ++i)
                for (int k = 0; k < K; ++k) W[i][k] -= lr * (dW[i][k] + lambda * W[i][k]);
            for (int k = 0; k < K; ++k) b[k] -= lr * db[k];
        }
    }
    for (const auto& row : W) {
        for (int k = 0; k < K; ++k) std::cout << (k ? " " : "") << f4(row[k]);
        std::cout << '\n';
    }
    std::cout << "b";
    for (double v : b) std::cout << ' ' << f4(v);
    int tr = 0, te = 0;
    for (int i = 0; i < n; ++i) tr += predict(X[i]) == y[i];
    for (int i = 0; i < m; ++i) te += predict(Xt[i]) == yt[i];
    std::cout << "\ntrain accuracy " << tr << '/' << n << "\ntest accuracy " << te << '/' << m << '\n';
}
```

```hint
With all-zero parameters every class gets probability `1/K`, so the loss at epoch 0 is exactly `log K`. Check that first.
```

```hint
The weight decay term `λ W` is added once per **batch** update (it is part of each step's gradient), not once per example.
```

```stdin
12 4 2 3 5 0.5 0.01 4 60 20
-1.9 0.5 0
0.9 -1.0 2
0.9 0.8 1
0.2 -1.0 2
0.8 0.9 1
-0.4 0.2 0
0.8 -1.0 2
-0.8 0.2 0
1.3 1.3 1
-1.5 -0.3 0
0.7 -1.8 2
1.6 1.1 1
0.9 1.6 1
-0.5 -1.0 0
-0.1 -0.2 2
-1.9 0.7 0
```

```expected
epoch 0: loss 1.0986
epoch 20: loss 0.1295
epoch 40: loss 0.1248
epoch 60: loss 0.1244
-2.1415 1.3749 0.7666
0.4612 1.6731 -2.1343
b 0.6133 -0.4594 -0.1539
train accuracy 12/12
test accuracy 2/4
```

```stdin
6 2 1 2 1 1.0 0 3 40 20
-3 0
-2 0
-1 0
1 1
2 1
3 1
-0.5 0
0.5 1
```

```expected
epoch 0: loss 0.6931
epoch 20: loss 0.0093
epoch 40: loss 0.0052
-2.0814 2.0814
b 0.0276 -0.0276
train accuracy 6/6
test accuracy 2/2
```

```stdin
6 2 1 2 1 1.0 0.5 3 40 20
-3 0
-2 0
-1 0
1 1
2 1
3 1
-0.5 0
0.5 1
```

```expected hidden
epoch 0: loss 0.6931
epoch 20: loss 0.2871
epoch 40: loss 0.2910
-0.5280 0.5280
b 0.0340 -0.0340
train accuracy 6/6
test accuracy 2/2
```

```stdin
5 1 3 2 77 0.2 0.05 2 15 5
1 0 0 0
0 1 0 1
0 0 1 1
1 1 0 0
1 0 1 0
0 1 1 1
```

```expected hidden
epoch 0: loss 0.6931
epoch 5: loss 0.4452
epoch 10: loss 0.3648
epoch 15: loss 0.3299
1.1055 -1.1055
-0.2500 0.2500
-0.2466 0.2466
b -0.1796 0.1796
train accuracy 5/5
test accuracy 1/1
```
:::

:::exercise Early stopping a regression network {hard}
Fit a noisy 1D function with a small regression MLP `1 → H (tanh) → 1`, and stop training early using a validation set.

**Model and training.** Xavier initialization with one `Rng` seeded with `seed` (`W1` is `1 × H`, `W2` is `H × 1`, both with limit
`sqrt(6 / (1 + H))`), biases 0. Loss: mean squared error `(1/n) Σ (ŷ - y)²`. Each epoch is **one full-batch** gradient descent step on
the training set with learning rate `lr` (the gradient of the loss at the output is `2 (ŷ - y) / n`).

**Early stopping.** After each epoch's update, compute the validation MSE. It improves if it is lower than the best so far by more than
`min_delta` (`val < best - min_delta`; epoch 1 always improves); remember the parameters of the best epoch; count consecutive epochs without improvement and stop at the end of the
epoch where the count reaches `patience`, or after `max_epochs`.

**Input:** `n_train n_val H seed lr max_epochs patience min_delta`, then `n_train` lines `x y`, `n_val` lines `x y`, then `q` and `q` query values
`x`.
**Output:** `stopped after epoch S`, `best epoch B`, `train mse T val mse V` (for the best parameters), then `f(x) = Y` for every query
(with the best parameters). Numbers in `std::format("{:.4f}")` (`0.0000` instead of `-0.0000`); `x` is printed as given in the input
(read it as a string as well).

```cpp starter
#include <cmath>
#include <cstdint>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n_train, n_val, H, max_epochs, patience;
    std::uint64_t seed;
    double lr, min_delta;
    std::cin >> n_train >> n_val >> H >> seed >> lr >> max_epochs >> patience >> min_delta;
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

struct Net {
    std::vector<double> w1, b1, w2;   // w1: 1 x H, w2: H x 1
    double b2 = 0;
    double operator()(double x) const {
        double out = b2;
        for (std::size_t j = 0; j < w1.size(); ++j) out += std::tanh(x * w1[j] + b1[j]) * w2[j];
        return out;
    }
};

double mse(const Net& net, const std::vector<double>& x, const std::vector<double>& y) {
    double s = 0;
    for (std::size_t i = 0; i < x.size(); ++i) s += (net(x[i]) - y[i]) * (net(x[i]) - y[i]);
    return s / static_cast<double>(x.size());
}

int main() {
    int n_train, n_val, H, max_epochs, patience;
    std::uint64_t seed;
    double lr, min_delta;
    std::cin >> n_train >> n_val >> H >> seed >> lr >> max_epochs >> patience >> min_delta;
    std::vector<double> xt(n_train), yt(n_train), xv(n_val), yv(n_val);
    for (int i = 0; i < n_train; ++i) std::cin >> xt[i] >> yt[i];
    for (int i = 0; i < n_val; ++i) std::cin >> xv[i] >> yv[i];

    Rng rng(seed);
    Net net{std::vector<double>(H), std::vector<double>(H, 0.0), std::vector<double>(H), 0.0};
    const double limit = std::sqrt(6.0 / (1 + H));
    for (double& v : net.w1) v = rng.uniform(-limit, limit);
    for (double& v : net.w2) v = rng.uniform(-limit, limit);

    Net best = net;
    double best_val = 0;
    int best_epoch = 0, bad = 0, stopped = 0;
    for (int epoch = 1; epoch <= max_epochs; ++epoch) {
        stopped = epoch;
        std::vector<double> gw1(H, 0.0), gb1(H, 0.0), gw2(H, 0.0);
        double gb2 = 0;
        for (int i = 0; i < n_train; ++i) {
            std::vector<double> a(H);
            double out = net.b2;
            for (int j = 0; j < H; ++j) {
                a[j] = std::tanh(xt[i] * net.w1[j] + net.b1[j]);
                out += a[j] * net.w2[j];
            }
            const double dout = 2 * (out - yt[i]) / n_train;
            gb2 += dout;
            for (int j = 0; j < H; ++j) {
                gw2[j] += a[j] * dout;
                const double dz = dout * net.w2[j] * (1 - a[j] * a[j]);
                gb1[j] += dz;
                gw1[j] += xt[i] * dz;
            }
        }
        for (int j = 0; j < H; ++j) {
            net.w1[j] -= lr * gw1[j];
            net.b1[j] -= lr * gb1[j];
            net.w2[j] -= lr * gw2[j];
        }
        net.b2 -= lr * gb2;

        const double val = mse(net, xv, yv);
        if (epoch == 1 || val < best_val - min_delta) {
            best_val = val;
            best = net;
            best_epoch = epoch;
            bad = 0;
        } else if (++bad == patience) {
            break;
        }
    }
    std::cout << "stopped after epoch " << stopped << "\nbest epoch " << best_epoch << "\ntrain mse " << f4(mse(best, xt, yt))
              << " val mse " << f4(best_val) << '\n';
    int q;
    std::cin >> q;
    for (int i = 0; i < q; ++i) {
        std::string tok;
        std::cin >> tok;
        std::cout << "f(" << tok << ") = " << f4(best(std::stod(tok))) << '\n';
    }
}
```

```hint
Why `min_delta`? Near its minimum the validation loss changes by tiny amounts per epoch, and "strictly lower" would then be decided
by rounding noise in the last bits. Requiring a real improvement makes the decision robust (and is what libraries offer as
`min_delta`).
```

```hint
Keep a full copy of the network (a struct you can assign) for the best epoch; at the end, report everything with that copy, not with the
network that kept training.
```

```hint
Backpropagation for a single output: with `dout = 2 (ŷ - y) / n`, the hidden unit `j` gets `dz_j = dout · w2_j · (1 - a_j²)`, then
`∂/∂w1_j += x · dz_j` and `∂/∂b1_j += dz_j`.
```

```stdin
16 8 6 11 0.05 3000 50 0.0001
-1.43 -0.87
1.17 0.79
2.48 0.60
0.65 0.38
-2.74 -0.16
-1.70 -0.89
1.96 0.82
-0.39 -0.45
-0.65 -0.31
0.39 0.44
3.00 -0.09
0.13 0.17
-2.22 -0.63
-0.91 -0.96
2.22 0.93
2.74 0.32
-3.00 -0.09
-2.48 -0.77
0.91 1.07
-0.13 -0.25
-1.96 -0.86
1.43 1.04
1.70 1.07
-1.17 -0.54
4
0
1.5
-1.5
2.9
```

```expected
stopped after epoch 2662
best epoch 2612
train mse 0.0284 val mse 0.0523
f(0) = -0.0281
f(1.5) = 0.8576
f(-1.5) = -0.8115
f(2.9) = 0.2718
```

```stdin
16 8 6 11 0.05 300 20 0.001
-1.43 -0.87
1.17 0.79
2.48 0.60
0.65 0.38
-2.74 -0.16
-1.70 -0.89
1.96 0.82
-0.39 -0.45
-0.65 -0.31
0.39 0.44
3.00 -0.09
0.13 0.17
-2.22 -0.63
-0.91 -0.96
2.22 0.93
2.74 0.32
-3.00 -0.09
-2.48 -0.77
0.91 1.07
-0.13 -0.25
-1.96 -0.86
1.43 1.04
1.70 1.07
-1.17 -0.54
2
0
1.5
```

```expected hidden
stopped after epoch 253
best epoch 233
train mse 0.0388 val mse 0.0680
f(0) = -0.0098
f(1.5) = 0.7646
```

```stdin
4 2 2 5 0.05 200 3 0
0 0
1 1
2 2
3 3
1.5 1.5
2.5 2.5
1
4
```

```expected hidden
stopped after epoch 200
best epoch 200
train mse 0.0045 val mse 0.0028
f(4) = 3.3378
```
:::

:::exercise Network inference engine {hard}
Write the inference half of a neural network library: load a network description, check that its layers fit together, and run a
batch through it, reporting each prediction with its **log-probability**.

**Input:** `L`, then `L` layers. Each layer starts with a line `dense N_IN N_OUT ACT` (`ACT` is `relu`, `tanh`, `sigmoid` or `none`),
followed by `N_IN` rows of `N_OUT` weights and one row of `N_OUT` biases. Then `B` and `B` rows of inputs (as many values as the first
layer's `N_IN`).
**Output:** if some layer `k` (1-based) has an `N_IN` different from the previous layer's `N_OUT`, print only
`error: layer k expects N_IN inputs but gets PREV` and stop. Otherwise, treat the last layer's outputs as logits and print, for each
input row, `class C logprob P entropy H`, where `C` is the arg-max (smallest index on ties), `P = z_C - LSE(z)` is its log-softmax and
`H = -Σ_k p_k log p_k` is the entropy (in nats) of the predicted distribution. Compute `log p_k` as `z_k - LSE(z)` (never as the log of
a probability), and print `P` and `H` with `std::format("{:.4f}")`, `0.0000` instead of `-0.0000`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int L;
    std::cin >> L;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

using Vec = std::vector<double>;

struct Layer {
    int n_in = 0, n_out = 0;
    std::string act;
    std::vector<Vec> W;
    Vec b;

    Vec forward(const Vec& x) const {
        Vec z = b;
        for (int i = 0; i < n_in; ++i)
            for (int j = 0; j < n_out; ++j) z[j] += x[i] * W[i][j];
        for (double& v : z) {
            if (act == "relu") v = std::max(v, 0.0);
            else if (act == "tanh") v = std::tanh(v);
            else if (act == "sigmoid") v = v >= 0 ? 1 / (1 + std::exp(-v)) : std::exp(v) / (1 + std::exp(v));
        }
        return z;
    }
};

std::string f4(double x) {
    std::string s = std::format("{:.4f}", x);
    return s == "-0.0000" ? "0.0000" : s;
}

int main() {
    int L;
    std::cin >> L;
    std::vector<Layer> layers(L);
    for (auto& l : layers) {
        std::string word;
        std::cin >> word >> l.n_in >> l.n_out >> l.act;
        l.W.assign(l.n_in, Vec(l.n_out));
        for (auto& row : l.W)
            for (double& v : row) std::cin >> v;
        l.b.assign(l.n_out, 0.0);
        for (double& v : l.b) std::cin >> v;
    }
    for (int k = 1; k < L; ++k)
        if (layers[k].n_in != layers[k - 1].n_out) {
            std::cout << "error: layer " << k + 1 << " expects " << layers[k].n_in << " inputs but gets " << layers[k - 1].n_out
                      << '\n';
            return 0;
        }

    int B;
    std::cin >> B;
    for (int r = 0; r < B; ++r) {
        Vec x(layers[0].n_in);
        for (double& v : x) std::cin >> v;
        for (const auto& l : layers) x = l.forward(x);
        const auto best = std::max_element(x.begin(), x.end());
        double s = 0;
        for (double z : x) s += std::exp(z - *best);
        const double lse = *best + std::log(s);
        double entropy = 0;
        for (double z : x) {
            const double logp = z - lse;
            entropy -= std::exp(logp) * logp;
        }
        std::cout << "class " << (best - x.begin()) << " logprob " << f4(*best - lse) << " entropy " << f4(entropy) << '\n';
    }
}
```

```hint
Validate all the shapes right after reading the description, before running anything: a real library reports a bad model file at load
time, not halfway through a batch.
```

```hint
The entropy needs `p_k log p_k` for every class. With `log p_k = z_k - LSE` you can compute `p_k = exp(log p_k)`; a class with a
logit 1000 below the maximum then contributes `exp(-1000) · (-1000) = 0 · (-1000) = 0`, correctly, instead of `0 · log 0 = NaN`.
```

```stdin
2
dense 2 3 relu
1 0 -1
0 1 1
0 0 0
dense 3 2 none
1 -1
-1 1
0.5 0.5
0 0
3
1 0
0 1
2 2
```

```expected
class 0 logprob -0.1269 entropy 0.3653
class 1 logprob -0.1269 entropy 0.3653
class 0 logprob -0.6931 entropy 0.6931
```

```stdin
2
dense 2 3 tanh
1 2 3
4 5 6
0 0 0
dense 2 1 none
1
1
0
1
1 1
```

```expected
error: layer 2 expects 2 inputs but gets 3
```

```stdin
1
dense 1 3 none
1000 0 -1000
0 0 0
3
1
0
-1
```

```expected hidden
class 0 logprob 0.0000 entropy 0.0000
class 0 logprob -1.0986 entropy 1.0986
class 2 logprob 0.0000 entropy 0.0000
```

```stdin
3
dense 1 2 sigmoid
2 -2
0 0
dense 2 2 tanh
1 0
0 1
0 0
dense 2 3 none
3.5 0 -3
0 3 1
0 0 0
2
0
4
```

```expected hidden
class 0 logprob -0.6272 entropy 0.8321
class 0 logprob -0.0740 entropy 0.2789
```
:::

:::exercise XOR and local minima {hard}
XOR is the smallest problem that needs a hidden layer, and with very few hidden units, gradient descent doesn't always solve it: some
initializations end in a **local minimum**. Measure how often, over a range of seeds.

For each seed `s = s0, s0 + 1, ..., s0 + count - 1`: build the network `2 → H (tanh) → 2 (softmax)` with Xavier initialization from
`Rng(s)` (`W1` then `W2`, row-major, biases 0), train it with full-batch gradient descent (all 4 XOR examples `00→0, 01→1, 10→1, 11→0`
in that order, mean gradients, learning rate `lr`) for `E` epochs, and compute its final mean cross-entropy. A run is **solved** if the
final loss is below `0.1`, and **stuck** otherwise.

**Input:** `H s0 count lr E`.
**Output:** one line per seed, `seed S: loss L solved` or `seed S: loss L stuck` (`L` in `std::format("{:.4f}")`), then
`solved K of COUNT`.

```cpp starter
#include <cmath>
#include <cstdint>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int H, count, E;
    std::uint64_t s0;
    double lr;
    std::cin >> H >> s0 >> count >> lr >> E;
}
```

```cpp solution
#include <algorithm>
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

using Vec = std::vector<double>;
using Mat = std::vector<Vec>;

double train_xor(int H, std::uint64_t seed, double lr, int E) {
    const double X[4][2] = {{0, 0}, {0, 1}, {1, 0}, {1, 1}};
    const int y[4] = {0, 1, 1, 0};
    Rng rng(seed);
    Mat W1(2, Vec(H)), W2(H, Vec(2));
    const double l = std::sqrt(6.0 / (2 + H));
    for (auto& row : W1)
        for (double& v : row) v = rng.uniform(-l, l);
    for (auto& row : W2)
        for (double& v : row) v = rng.uniform(-l, l);
    Vec b1(H, 0.0), b2(2, 0.0);

    auto forward = [&](int r, Vec& a1) {
        a1 = b1;
        for (int i = 0; i < 2; ++i)
            for (int j = 0; j < H; ++j) a1[j] += X[r][i] * W1[i][j];
        for (double& v : a1) v = std::tanh(v);
        Vec z = b2;
        for (int j = 0; j < H; ++j)
            for (int k = 0; k < 2; ++k) z[k] += a1[j] * W2[j][k];
        return z;
    };
    auto loss = [&] {
        double L = 0;
        Vec a1;
        for (int r = 0; r < 4; ++r) {
            const Vec z = forward(r, a1);
            const double m = std::max(z[0], z[1]);
            L += (m + std::log(std::exp(z[0] - m) + std::exp(z[1] - m)) - z[y[r]]) / 4;
        }
        return L;
    };

    for (int epoch = 0; epoch < E; ++epoch) {
        Mat dW1(2, Vec(H, 0.0)), dW2(H, Vec(2, 0.0));
        Vec db1(H, 0.0), db2(2, 0.0), a1;
        for (int r = 0; r < 4; ++r) {
            Vec z = forward(r, a1);
            const double m = std::max(z[0], z[1]);
            const double s = std::exp(z[0] - m) + std::exp(z[1] - m);
            Vec dz1(H, 0.0);
            for (int k = 0; k < 2; ++k) {
                const double dz2 = (std::exp(z[k] - m) / s - (k == y[r] ? 1.0 : 0.0)) / 4;
                db2[k] += dz2;
                for (int j = 0; j < H; ++j) {
                    dW2[j][k] += a1[j] * dz2;
                    dz1[j] += dz2 * W2[j][k];
                }
            }
            for (int j = 0; j < H; ++j) {
                dz1[j] *= 1 - a1[j] * a1[j];
                db1[j] += dz1[j];
                for (int i = 0; i < 2; ++i) dW1[i][j] += X[r][i] * dz1[j];
            }
        }
        for (int i = 0; i < 2; ++i)
            for (int j = 0; j < H; ++j) W1[i][j] -= lr * dW1[i][j];
        for (int j = 0; j < H; ++j)
            for (int k = 0; k < 2; ++k) W2[j][k] -= lr * dW2[j][k];
        for (int j = 0; j < H; ++j) b1[j] -= lr * db1[j];
        for (int k = 0; k < 2; ++k) b2[k] -= lr * db2[k];
    }
    return loss();
}

int main() {
    int H, count, E;
    std::uint64_t s0;
    double lr;
    std::cin >> H >> s0 >> count >> lr >> E;
    int solved = 0;
    for (int c = 0; c < count; ++c) {
        const std::uint64_t seed = s0 + static_cast<std::uint64_t>(c);
        const double L = train_xor(H, seed, lr, E);
        const bool ok = L < 0.1;
        solved += ok;
        std::cout << "seed " << seed << ": loss " << std::format("{:.4f}", L) << (ok ? " solved" : " stuck") << '\n';
    }
    std::cout << "solved " << solved << " of " << count << '\n';
}
```

```hint
Write one function `train_xor(H, seed, lr, E)` that builds a fresh network from `Rng(seed)`, trains it and returns the final loss;
then loop over the seeds.
```

```hint
A stuck run typically sits at a loss near `0.35` to `0.48`: it classifies some patterns confidently and is unsure about the rest. A
solved run keeps decreasing toward 0. The `0.1` threshold separates the two clearly.
```

```stdin
2 1 8 0.5 3000
```

```expected
seed 1: loss 0.3473 stuck
seed 2: loss 0.0011 solved
seed 3: loss 0.0011 solved
seed 4: loss 0.3473 stuck
seed 5: loss 0.0011 solved
seed 6: loss 0.3473 stuck
seed 7: loss 0.0011 solved
seed 8: loss 0.0011 solved
solved 5 of 8
```

```stdin
4 1 8 0.5 3000
```

```expected
seed 1: loss 0.0008 solved
seed 2: loss 0.0008 solved
seed 3: loss 0.0009 solved
seed 4: loss 0.0009 solved
seed 5: loss 0.0008 solved
seed 6: loss 0.0005 solved
seed 7: loss 0.0008 solved
seed 8: loss 0.0008 solved
solved 8 of 8
```

```stdin
1 5 3 0.5 1000
```

```expected hidden
seed 5: loss 0.4806 stuck
seed 6: loss 0.4810 stuck
seed 7: loss 0.4798 stuck
solved 0 of 3
```

```stdin
3 100 6 1.0 2000
```

```expected hidden
seed 100: loss 0.0007 solved
seed 101: loss 0.0006 solved
seed 102: loss 0.0007 solved
seed 103: loss 0.0007 solved
seed 104: loss 0.3473 stuck
seed 105: loss 0.0006 solved
solved 5 of 6
```
:::
