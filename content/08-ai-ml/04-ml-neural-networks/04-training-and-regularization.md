---
title: Training Loops and Regularization
summary: Putting it together - epochs, deterministic mini-batches with the track's PRNG, the full training loop for an MLP, learning XOR, overfitting, L2 weight decay, and early stopping on a validation set.
---

## The training loop

Everything is in place: a forward pass, a loss, a backward pass, and an update rule. Training repeats them:

```
initialize the weights (Xavier or He, the track's rule)
for epoch = 1 .. E:
    shuffle the training examples
    for each mini-batch of B examples:
        forward pass on the batch           (keep the activations)
        loss and its gradient at the logits (P - Y) / B
        backward pass                       (dW, db for every layer)
        update every parameter: θ ← θ - η dθ    (or momentum, Adam, ...)
    evaluate on the training and validation sets, log, maybe stop early
```

An **epoch** is one pass over the training data. With `n` examples and batch size `B`, it takes `ceil(n / B)` **steps** (updates).
Small batches give more, noisier updates per epoch; large batches give fewer, more accurate ones and use the hardware better.
Typical sizes are 32 to 512.

## Deterministic mini-batches

Shuffling every epoch matters: a fixed order would give every epoch the same batches, and with sorted data (all of class 0 first)
the model would be pulled back and forth instead of learning. To keep everything reproducible, the track fixes the procedure:

1. **One** `Rng`, seeded once. It first draws the initial weights (the rule from lesson 2) and then, continuing, the shuffles.
2. At the start of **every** epoch, the order is reset to `0, 1, ..., n-1` and shuffled with the module 1 Fisher-Yates `shuffle`.
3. The batches are consecutive slices of that order: `order[0..B)`, `order[B..2B)`, ...; the last one may be smaller.
4. Each batch's gradient is the **mean** over its examples (so `dZ = (P - Y) / size of this batch`).

## Learning XOR

The smallest interesting network: XOR with 2 inputs, a hidden layer of tanh units, and a 2-class softmax output, trained on all four
examples at once (`B = 4`, so no shuffling is needed). Here is a complete implementation of a one-hidden-layer MLP and its training
loop; the challenges and exercises of this module reuse this structure.

```cpp run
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

using Mat = std::vector<std::vector<double>>;

struct MLP {   // n_in -> H (tanh) -> K (softmax)
    Mat W1, W2;
    std::vector<double> b1, b2;

    MLP(int n_in, int H, int K, Rng& rng) : W1(n_in, std::vector<double>(H)), W2(H, std::vector<double>(K)), b1(H, 0.0), b2(K, 0.0) {
        for (Mat* W : {&W1, &W2}) {   // Xavier uniform, layer by layer, row-major
            const double limit = std::sqrt(6.0 / static_cast<double>(W->size() + (*W)[0].size()));
            for (auto& row : *W)
                for (double& v : row) v = rng.uniform(-limit, limit);
        }
    }

    // forward pass for one example: hidden activations a1 and probabilities p
    void forward(const std::vector<double>& x, std::vector<double>& a1, std::vector<double>& p) const {
        a1 = b1;
        for (std::size_t i = 0; i < x.size(); ++i)
            for (std::size_t j = 0; j < a1.size(); ++j) a1[j] += x[i] * W1[i][j];
        for (double& v : a1) v = std::tanh(v);
        p = b2;
        for (std::size_t j = 0; j < a1.size(); ++j)
            for (std::size_t k = 0; k < p.size(); ++k) p[k] += a1[j] * W2[j][k];
        const double m = *std::max_element(p.begin(), p.end());
        double s = 0;
        for (double& v : p) s += v = std::exp(v - m);
        for (double& v : p) v /= s;
    }

    // one gradient descent step on a batch (indices into X, y)
    void step(const Mat& X, const std::vector<int>& y, const std::vector<std::size_t>& batch, double lr) {
        Mat dW1(W1.size(), std::vector<double>(b1.size(), 0.0)), dW2(W2.size(), std::vector<double>(b2.size(), 0.0));
        std::vector<double> db1(b1.size(), 0.0), db2(b2.size(), 0.0), a1, p;
        const double inv = 1.0 / static_cast<double>(batch.size());
        for (std::size_t r : batch) {   // accumulate the batch gradient example by example
            forward(X[r], a1, p);
            p[y[r]] -= 1;   // dZ2 for this example (times 1/B below)
            std::vector<double> dz1(a1.size(), 0.0);
            for (std::size_t k = 0; k < p.size(); ++k) {
                const double dz2 = p[k] * inv;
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
        std::vector<double> a1, p;
        for (std::size_t r = 0; r < X.size(); ++r) {
            forward(X[r], a1, p);
            L -= std::log(std::max(p[y[r]], 1e-300)) / static_cast<double>(X.size());
        }
        return L;
    }
};

int main() {
    const Mat X{{0, 0}, {0, 1}, {1, 0}, {1, 1}};
    const std::vector<int> y{0, 1, 1, 0};
    Rng rng(3);
    MLP net(2, 4, 2, rng);
    const std::vector<std::size_t> all{0, 1, 2, 3};
    for (int epoch = 0; epoch <= 2000; ++epoch) {
        if (epoch % 500 == 0) std::cout << std::format("epoch {:4}: loss {:.4f}\n", epoch, net.loss(X, y));
        net.step(X, y, all, 0.5);
    }
    std::vector<double> a1, p;
    for (std::size_t r = 0; r < X.size(); ++r) {
        net.forward(X[r], a1, p);
        std::cout << std::format("{} xor {} -> P(1) = {:.4f}\n", X[r][0], X[r][1], p[1]);
    }
}
```

```output
epoch    0: loss 0.7476
epoch  500: loss 0.0066
epoch 1000: loss 0.0029
epoch 1500: loss 0.0018
epoch 2000: loss 0.0013
0 xor 0 -> P(1) = 0.0002
0 xor 1 -> P(1) = 0.9984
1 xor 0 -> P(1) = 0.9984
1 xor 1 -> P(1) = 0.0020
```

The loss starts at about `log 2 ≈ 0.69` (the untrained network is unsure) and falls toward 0 as the network discovers the hidden
features XOR needs. (In `loss`, the probability is computed with the stable softmax, so it can't overflow; the `max(..., 1e-300)`
only guards against a probability that underflows to exactly 0. The fully robust version computes `LSE - z_y` from the logits, as in
the previous lesson.) Not every seed succeeds: with only 2 hidden units, XOR training sometimes gets stuck in a local minimum where
one input pattern is misclassified, a classic demonstration that neural network losses are not convex. The challenges explore this.

## Overfitting and regularization

A network with enough parameters can memorize its training set, noise included. The training loss keeps falling while the
**validation** loss (on examples it doesn't train on) bottoms out and starts rising: from there on, every epoch makes the model
worse at its real job. Two standard defences:

### L2 regularization (weight decay)

Add a penalty for large weights to the loss:

```
L_total = L_data + (λ / 2) Σ over all weights w²
```

Its gradient with respect to each weight is simply `λ w`, so the update becomes

```
w ← w - η (dw + λ w) = (1 - η λ) w - η dw
```

Every step shrinks ("decays") each weight by the factor `1 - ηλ` before applying the data gradient, which is why this is called
**weight decay**. Large weights are what let a network carve sharp, wiggly decision boundaries around individual training points;
keeping them small favours smoother functions that generalize better. Biases are usually **not** penalized (they only shift
functions; they don't make them wiggly). `λ` is a hyperparameter, typically `1e-5` to `1e-2`, chosen on validation data.

(With Adam, adding `λ w` to the gradient interacts badly with the per-parameter scaling; **AdamW** instead applies the decay
`w ← (1 - ηλ) w` as a separate step. With plain SGD the two are identical.)

### Early stopping

Evaluate the validation loss after every epoch, remember the **best** weights seen so far, and stop when the validation loss hasn't
improved for `patience` epochs in a row; then restore the best weights. It is cheap, needs no change to the loss, and is used almost
universally. The rules used in this track:

- epoch `e`'s validation loss **improves** if it is strictly lower than the best so far (equal is not an improvement);
- after each epoch without improvement a counter increases, and an improvement resets it to 0;
- training stops at the end of the epoch where the counter reaches `patience` (or after the maximum number of epochs);
- the result is the model from the best epoch.

Libraries usually add a `min_delta`: an epoch only counts as an improvement if it beats the best loss by more than that margin. It
ignores improvements too small to matter, and it also keeps the decision from hinging on rounding noise when the validation loss is
flat (the challenges use it).

:::quiz
A training set has 1000 examples and the batch size is 64. How many parameter updates happen in 5 epochs?

- [ ] `5`
- [ ] `78`
- [x] `80`
- [ ] `5000`

Each epoch has `ceil(1000 / 64) = 16` batches (15 full ones and a last one of 40 examples), so 5 epochs make `80` updates.
:::

:::quiz
With plain SGD, learning rate `η = 0.1` and L2 strength `λ = 0.01`, what happens to a weight whose data gradient is exactly 0?

- [ ] It stays the same.
- [x] It is multiplied by `0.999` every step.
- [ ] It is multiplied by `0.99` every step.
- [ ] It becomes 0 after one step.

The update is `w ← w - η (0 + λ w) = (1 - ηλ) w = (1 - 0.001) w`. Unused weights slowly decay toward 0.
:::

:::exercise Mini-batch schedule {easy}
Print the mini-batches of a training run, following the track's procedure exactly: one `Rng` seeded with `s`; at the start of every
epoch, reset the order to `0, 1, ..., n-1` and shuffle it with the module 1 Fisher-Yates `shuffle`; then cut it into consecutive
batches of `B` (the last one may be smaller).

**Input:** `n B E s` (examples, batch size, epochs, seed).
**Output:** one line per epoch: `epoch e:` followed by the batches, each written as its indices separated by commas inside square
brackets, separated by spaces, e.g. `epoch 1: [3,0,2] [1,4]`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <vector>

int main() {
    std::size_t n, B;
    int E;
    std::uint64_t seed;
    std::cin >> n >> B >> E >> seed;
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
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
    std::uint64_t below(std::uint64_t n) { return next() % n; }
};

template <typename T>
void shuffle(std::vector<T>& v, Rng& rng) {
    for (std::size_t i = v.size(); i > 1; --i) {
        const std::size_t j = rng.below(i);
        std::swap(v[i - 1], v[j]);
    }
}

int main() {
    std::size_t n, B;
    int E;
    std::uint64_t seed;
    std::cin >> n >> B >> E >> seed;
    Rng rng(seed);
    std::vector<std::size_t> order(n);
    for (int e = 1; e <= E; ++e) {
        for (std::size_t i = 0; i < n; ++i) order[i] = i;
        shuffle(order, rng);
        std::cout << "epoch " << e << ':';
        for (std::size_t start = 0; start < n; start += B) {
            std::cout << " [";
            for (std::size_t i = start; i < std::min(start + B, n); ++i) std::cout << (i > start ? "," : "") << order[i];
            std::cout << ']';
        }
        std::cout << '\n';
    }
}
```

```hint
Batches are `order[start .. min(start + B, n))` for `start = 0, B, 2B, ...` while `start < n`.
```

```stdin
5 2 2 7
```

```expected
epoch 1: [4,1] [3,0] [2]
epoch 2: [2,0] [3,1] [4]
```

```stdin
6 3 3 42
```

```expected
epoch 1: [4,3,0] [2,5,1]
epoch 2: [2,3,1] [4,5,0]
epoch 3: [3,0,4] [2,1,5]
```

```stdin
4 10 1 1
```

```expected hidden
epoch 1: [2,0,3,1]
```

```stdin
1 1 2 5
```

```expected hidden
epoch 1: [0]
epoch 2: [0]
```

```checks
mustnot std::shuffle :: Use the track's Fisher-Yates shuffle with Rng, not std::shuffle.
```
:::

:::exercise Train XOR with weight decay {medium}
Train the lesson's network on XOR (2 inputs, `H` tanh hidden units, 2-class softmax output), full batch (all 4 examples each step,
in the order `00, 01, 10, 11`), with L2 weight decay on the weights (not the biases).

Initialize with one `Rng` seeded with `s`: `W1` (2 × H) then `W2` (H × 2), each Xavier uniform in row-major order, biases 0. Each epoch
is one step: compute the mean gradients of the cross-entropy over the 4 examples, add `λ w` to each weight's gradient, and update
`θ -= lr * dθ`.

**Input:** `H s lr lambda E every`.
**Output:** for `epoch = 0, every, 2·every, ...` up to `E`: `epoch e: loss L` where `L` is the mean cross-entropy **plus**
`(λ/2) Σ w²` over all weights, for the parameters **before** that epoch's update (so `epoch 0` is the initial loss; `epoch E` is after
`E` updates). Then one line per example: `x1 x2 -> P` with the probability of class 1. Numbers with `std::format("{:.4f}")`.

```cpp starter
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int H, E, every;
    std::uint64_t seed;
    double lr, lambda;
    std::cin >> H >> seed >> lr >> lambda >> E >> every;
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

using Mat = std::vector<std::vector<double>>;

int main() {
    int H, E, every;
    std::uint64_t seed;
    double lr, lambda;
    std::cin >> H >> seed >> lr >> lambda >> E >> every;
    const Mat X{{0, 0}, {0, 1}, {1, 0}, {1, 1}};
    const int y[4] = {0, 1, 1, 0};

    Rng rng(seed);
    Mat W1(2, std::vector<double>(H)), W2(H, std::vector<double>(2));
    const double l1 = std::sqrt(6.0 / (2 + H)), l2 = std::sqrt(6.0 / (H + 2));
    for (auto& row : W1)
        for (double& v : row) v = rng.uniform(-l1, l1);
    for (auto& row : W2)
        for (double& v : row) v = rng.uniform(-l2, l2);
    std::vector<double> b1(H, 0.0), b2(2, 0.0);

    auto forward = [&](const std::vector<double>& x, std::vector<double>& a1, std::vector<double>& p) {
        a1 = b1;
        for (int i = 0; i < 2; ++i)
            for (int j = 0; j < H; ++j) a1[j] += x[i] * W1[i][j];
        for (double& v : a1) v = std::tanh(v);
        p = b2;
        for (int j = 0; j < H; ++j)
            for (int k = 0; k < 2; ++k) p[k] += a1[j] * W2[j][k];
        const double m = std::max(p[0], p[1]);
        const double lse = m + std::log(std::exp(p[0] - m) + std::exp(p[1] - m));
        std::vector<double> logits = p;
        for (int k = 0; k < 2; ++k) p[k] = std::exp(logits[k] - lse);
        return logits;
    };
    auto total_loss = [&] {
        double L = 0;
        std::vector<double> a1, p;
        for (int r = 0; r < 4; ++r) {
            const auto z = forward(X[r], a1, p);
            const double m = std::max(z[0], z[1]);
            L += (m + std::log(std::exp(z[0] - m) + std::exp(z[1] - m)) - z[y[r]]) / 4;
        }
        double sq = 0;
        for (const auto& row : W1)
            for (double v : row) sq += v * v;
        for (const auto& row : W2)
            for (double v : row) sq += v * v;
        return L + lambda / 2 * sq;
    };

    for (int epoch = 0; epoch <= E; ++epoch) {
        if (epoch % every == 0) std::cout << std::format("epoch {}: loss {:.4f}\n", epoch, total_loss());
        if (epoch == E) break;
        Mat dW1(2, std::vector<double>(H, 0.0)), dW2(H, std::vector<double>(2, 0.0));
        std::vector<double> db1(H, 0.0), db2(2, 0.0), a1, p;
        for (int r = 0; r < 4; ++r) {
            forward(X[r], a1, p);
            p[y[r]] -= 1;
            std::vector<double> dz1(H, 0.0);
            for (int k = 0; k < 2; ++k) {
                const double dz2 = p[k] / 4;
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
            for (int j = 0; j < H; ++j) W1[i][j] -= lr * (dW1[i][j] + lambda * W1[i][j]);
        for (int j = 0; j < H; ++j)
            for (int k = 0; k < 2; ++k) W2[j][k] -= lr * (dW2[j][k] + lambda * W2[j][k]);
        for (int j = 0; j < H; ++j) b1[j] -= lr * db1[j];
        for (int k = 0; k < 2; ++k) b2[k] -= lr * db2[k];
    }
    std::vector<double> a1, p;
    for (int r = 0; r < 4; ++r) {
        forward(X[r], a1, p);
        std::cout << std::format("{} {} -> {:.4f}\n", X[r][0], X[r][1], p[1]);
    }
}
```

```hint
Compute all gradients from the current parameters first (looping over the 4 examples), then update everything. Add `λ * w` to the
gradient of each weight at update time, and add `(λ/2) Σ w²` to the reported loss.
```

```hint
The loss at epoch 0 is close to `log 2 = 0.6931` plus a small penalty: Xavier weights are smallish, so the initial outputs are
nearly 50/50.
```

```stdin
4 5 0.5 0 2000 500
```

```expected
epoch 0: loss 0.7097
epoch 500: loss 0.0057
epoch 1000: loss 0.0026
epoch 1500: loss 0.0017
epoch 2000: loss 0.0012
0 0 -> 0.0004
0 1 -> 0.9986
1 0 -> 0.9986
1 1 -> 0.0018
```

```stdin
4 3 0.5 0.01 2000 500
```

```expected
epoch 0: loss 0.7710
epoch 500: loss 0.2352
epoch 1000: loss 0.2313
epoch 1500: loss 0.2291
epoch 2000: loss 0.2270
0 0 -> 0.0627
0 1 -> 0.9352
1 0 -> 0.9352
1 1 -> 0.0641
```

```stdin
8 11 0.3 0.001 1500 300
```

```expected hidden
epoch 0: loss 0.7372
epoch 300: loss 0.0520
epoch 600: loss 0.0442
epoch 900: loss 0.0428
epoch 1200: loss 0.0422
epoch 1500: loss 0.0418
0 0 -> 0.0043
0 1 -> 0.9908
1 0 -> 0.9907
1 1 -> 0.0111
```

```checks
must tanh :: The hidden layer uses tanh.
must lambda\s*\* :: Apply the weight decay term lambda * w.
```
:::

:::exercise Early stopping {medium}
Implement the early-stopping rule of this lesson, given the validation loss after each epoch.

Epoch `e`'s loss improves if it is **strictly** lower than the best so far (the first epoch always improves). A counter of epochs
without improvement is reset to 0 by an improvement and increased otherwise; training stops at the end of the epoch where it
reaches `patience`. If that never happens, training ends after the last given epoch.

**Input:** `patience n`, then the `n` validation losses of epochs `1 .. n`.
**Output:** `stopped after epoch S`, then `best epoch B loss L` (`L` exactly as computed, printed with `std::format("{:.4f}")`),
then `wasted W` (the number of epochs trained after the best one).

```cpp starter
#include <format>
#include <iostream>

int main() {
    int patience, n;
    std::cin >> patience >> n;
}
```

```cpp solution
#include <format>
#include <iostream>

int main() {
    int patience, n;
    std::cin >> patience >> n;
    double best = 0;
    int best_epoch = 0, bad = 0, stopped = 0;
    for (int e = 1; e <= n; ++e) {
        double loss;
        std::cin >> loss;
        stopped = e;
        if (e == 1 || loss < best) {
            best = loss;
            best_epoch = e;
            bad = 0;
        } else if (++bad == patience) {
            break;
        }
    }
    std::cout << "stopped after epoch " << stopped << '\n'
              << std::format("best epoch {} loss {:.4f}\n", best_epoch, best) << "wasted " << stopped - best_epoch << '\n';
}
```

```hint
Stop reading once training stops: the remaining losses belong to epochs that never ran.
```

```stdin
3 10
0.9 0.7 0.6 0.62 0.58 0.59 0.6 0.61 0.5 0.4
```

```expected
stopped after epoch 8
best epoch 5 loss 0.5800
wasted 3
```

```stdin
2 6
1.0 0.8 0.8 0.8 0.7 0.6
```

```expected
stopped after epoch 4
best epoch 2 loss 0.8000
wasted 2
```

```stdin
5 4
0.5 0.6 0.7 0.8
```

```expected hidden
stopped after epoch 4
best epoch 1 loss 0.5000
wasted 3
```

```stdin
1 3
0.3 0.2 0.1
```

```expected hidden
stopped after epoch 3
best epoch 3 loss 0.1000
wasted 0
```
:::
