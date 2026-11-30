---
title: Backpropagation by Hand
summary: Deriving and implementing the backward pass of an MLP in matrix form - numerically stable cross-entropy with log-sum-exp, the famous softmax gradient p - y, the three gradient formulas of a dense layer, activations, and checking it all numerically.
---

## The plan

Training needs the gradient of the loss with respect to **every** weight and bias. Module 3 built a general autodiff engine that
could do it one scalar at a time, but a network with thousands of weights would create millions of tiny nodes. Instead, we apply
the same reverse-mode idea to **whole matrices**: one backward formula per layer. This is **backpropagation**, and after this
lesson you will have derived and implemented it.

The network, for a batch of `B` examples with `K` classes:

```
Z1 = X W1 + b1           (B × H)      hidden pre-activations
A1 = tanh(Z1)            (B × H)      hidden activations
Z2 = A1 W2 + b2          (B × K)      logits
P  = softmax(Z2)         (B × K)      probabilities, row by row
L  = -(1/B) Σ_r log P[r][y_r]         mean cross-entropy (y_r = the class of example r)
```

The backward pass computes, from the end to the start, `dZ2 = ∂L/∂Z2`, then `dW2`, `db2`, `dA1`, `dZ1`, `dW1`, `db1`. The notation
`dM` means "the matrix of partial derivatives of `L` with respect to each element of `M`", and it always has the **same shape** as `M`.

## Stable cross-entropy: log-sum-exp

First, the loss itself. Computing `P = softmax(Z2)` and then `log P[r][y]` is a trap: a probability can underflow to exactly 0 (for
a logit 800 below the maximum, `e^-800 = 0` in double precision), and `log 0 = -inf`. Take the log analytically instead:

```
log softmax(z)_k = z_k - log Σ_j e^(z_j)
```

The second term is the **log-sum-exp** of the logits, `LSE(z)`. It is computed stably with the same shift as softmax:

```
LSE(z) = m + log Σ_j e^(z_j - m),     m = max_j z_j
```

Every exponent is `<= 0` and the sum is between 1 and `K`, so the logarithm is safe. The cross-entropy of one example is then simply

```
loss = LSE(z) - z_y
```

which never takes the log of a tiny number and never overflows, whatever the logits. (This is what PyTorch's `cross_entropy` does: it
takes **logits**, not probabilities, precisely so that it can use this formula.)

## The softmax cross-entropy gradient

Differentiate `loss = LSE(z) - z_y` with respect to the logit `z_k`. The derivative of `LSE` is

```
∂LSE/∂z_k = e^(z_k) / Σ_j e^(z_j) = softmax(z)_k = p_k
```

(the chain rule on `log(Σ e^(z_j))`: one over the sum, times the derivative of the sum, which is `e^(z_k)`). The derivative of `z_y` is
1 if `k = y` and 0 otherwise. So

```
∂loss/∂z_k = p_k - [k == y]
```

The gradient is the predicted probabilities **minus the one-hot label**: if the model gives the true class 0.7, its logit gets
gradient `-0.3` (push it up), and each wrong class gets its own probability (push it down). It is the same "prediction minus truth"
as linear and logistic regression. For the batch mean, divide by `B`:

```
dZ2 = (P - Y) / B          (Y = the one-hot labels, B × K)
```

## Backward through a dense layer

Take one dense layer `Z = A W + b`, with `A` (`B × n_in`), `W` (`n_in × n_out`), `b` (`n_out`), and suppose we already know `dZ`. One
element is `Z[r][j] = Σ_i A[r][i] W[i][j] + b[j]`. Apply "multiply along paths, add over paths":

- `W[i][j]` affects `Z[r][j]` for **every** example `r`, with local derivative `A[r][i]`. So
  `dW[i][j] = Σ_r A[r][i] dZ[r][j]`, which is the matrix product **`dW = Aᵀ dZ`** (`(n_in × B)(B × n_out) → n_in × n_out` ✓).
- `b[j]` affects `Z[r][j]` for every `r`, with local derivative 1: **`db[j] = Σ_r dZ[r][j]`**, the column sums of `dZ`.
- `A[r][i]` affects `Z[r][j]` for every output `j`, with local derivative `W[i][j]`. So `dA[r][i] = Σ_j dZ[r][j] W[i][j]`, which is
  **`dA = dZ Wᵀ`** (`(B × n_out)(n_out × n_in) → B × n_in` ✓).

Three formulas, and the shapes check themselves: if a product doesn't fit, a transpose is missing. The sums over `r` are where the
batch's contributions **add up** (the parameters are shared by all examples), exactly like fan-out in the autodiff engine.

## Backward through an activation

`A1 = tanh(Z1)` acts elementwise, so each `Z1[r][j]` affects only `A1[r][j]`, with local derivative `1 - A1[r][j]²`:

```
dZ1 = dA1 ⊙ (1 - A1²)          (⊙ = elementwise product)
```

For ReLU it is `dZ1 = dA1 ⊙ [Z1 > 0]`, and for the sigmoid `dA1 ⊙ A1 (1 - A1)`. The forward pass must **keep** `A1` (or `Z1`) for the
backward pass: that memory for stored activations is why training needs much more memory than inference.

## The whole backward pass

```
dZ2 = (P - Y) / B
dW2 = A1ᵀ dZ2            db2 = column sums of dZ2
dA1 = dZ2 W2ᵀ
dZ1 = dA1 ⊙ (1 - A1²)
dW1 = Xᵀ dZ1             db1 = column sums of dZ1
```

(There's no need for `dX`: the inputs aren't parameters.) Deeper networks repeat the middle three lines for each layer. And, as module 3
taught, we check the result against central differences before trusting it:

```cpp run
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

using Mat = std::vector<std::vector<double>>;

Mat matmul(const Mat& a, const Mat& b) {
    Mat c(a.size(), std::vector<double>(b[0].size(), 0.0));
    for (std::size_t i = 0; i < a.size(); ++i)
        for (std::size_t t = 0; t < b.size(); ++t)
            for (std::size_t j = 0; j < b[0].size(); ++j) c[i][j] += a[i][t] * b[t][j];
    return c;
}
Mat transpose(const Mat& a) {
    Mat t(a[0].size(), std::vector<double>(a.size()));
    for (std::size_t i = 0; i < a.size(); ++i)
        for (std::size_t j = 0; j < a[0].size(); ++j) t[j][i] = a[i][j];
    return t;
}
Mat add_bias(Mat z, const std::vector<double>& b) {
    for (auto& row : z)
        for (std::size_t j = 0; j < b.size(); ++j) row[j] += b[j];
    return z;
}

struct Net {
    Mat W1, W2;
    std::vector<double> b1, b2;
};

// mean cross-entropy, using log-sum-exp
double loss(const Net& n, const Mat& X, const std::vector<int>& y) {
    Mat A1 = add_bias(matmul(X, n.W1), n.b1);
    for (auto& row : A1)
        for (double& v : row) v = std::tanh(v);
    const Mat Z2 = add_bias(matmul(A1, n.W2), n.b2);
    double L = 0;
    for (std::size_t r = 0; r < Z2.size(); ++r) {
        const double m = *std::max_element(Z2[r].begin(), Z2[r].end());
        double s = 0;
        for (double z : Z2[r]) s += std::exp(z - m);
        L += (m + std::log(s) - Z2[r][y[r]]) / static_cast<double>(X.size());
    }
    return L;
}

int main() {
    const Mat X{{0.5, -1.0}, {1.5, 0.2}, {-0.3, 0.8}};
    const std::vector<int> y{0, 2, 1};
    Net net{{{0.1, -0.4, 0.3}, {0.7, 0.2, -0.5}}, {{0.6, -0.1, 0.2}, {-0.3, 0.5, 0.1}, {0.2, 0.3, -0.6}}, {0.0, 0.1, -0.1}, {0.05, 0.0, -0.05}};
    const double B = static_cast<double>(X.size());

    // forward, keeping what the backward pass needs
    Mat A1 = add_bias(matmul(X, net.W1), net.b1);
    for (auto& row : A1)
        for (double& v : row) v = std::tanh(v);
    Mat dZ2 = add_bias(matmul(A1, net.W2), net.b2);   // logits, turned into (P - Y) / B in place
    for (std::size_t r = 0; r < dZ2.size(); ++r) {
        const double m = *std::max_element(dZ2[r].begin(), dZ2[r].end());
        double s = 0;
        for (double& z : dZ2[r]) s += z = std::exp(z - m);
        for (double& z : dZ2[r]) z /= s;
        dZ2[r][y[r]] -= 1;
        for (double& z : dZ2[r]) z /= B;
    }
    // backward
    const Mat dW2 = matmul(transpose(A1), dZ2);
    Mat dZ1 = matmul(dZ2, transpose(net.W2));   // dA1, then times tanh'
    for (std::size_t r = 0; r < dZ1.size(); ++r)
        for (std::size_t j = 0; j < dZ1[r].size(); ++j) dZ1[r][j] *= 1 - A1[r][j] * A1[r][j];
    const Mat dW1 = matmul(transpose(X), dZ1);

    // numeric check of every element of W1 and W2
    const double h = 1e-5;
    double worst = 0;
    for (Mat Net::*W : {&Net::W1, &Net::W2}) {
        const Mat& analytic = W == &Net::W1 ? dW1 : dW2;
        for (std::size_t i = 0; i < (net.*W).size(); ++i)
            for (std::size_t j = 0; j < (net.*W)[i].size(); ++j) {
                Net p = net, m = net;
                (p.*W)[i][j] += h;
                (m.*W)[i][j] -= h;
                const double numeric = (loss(p, X, y) - loss(m, X, y)) / (2 * h);
                worst = std::max(worst, std::abs(numeric - analytic[i][j]) / std::max({std::abs(numeric), std::abs(analytic[i][j]), 1.0}));
            }
    }
    std::cout << std::format("loss {:.4f}\ndW2[0] = {:.4f} {:.4f} {:.4f}\n", loss(net, X, y), dW2[0][0], dW2[0][1], dW2[0][2]);
    std::cout << "gradient check: " << (worst < 1e-7 ? "ok" : "MISMATCH") << '\n';
}
```

```output
loss 1.2314
dW2[0] = 0.2191 -0.1717 -0.0474
gradient check: ok
```

> **Pitfall:** The most common backprop bugs are a missing `1/B` (gradients `B` times too large: training still "works" but needs a
> much smaller learning rate), a transpose on the wrong side, and using `Z1` where the formula wants `A1` in the activation
> derivative (`1 - Z1²` instead of `1 - A1²`). A gradient check finds all three in seconds.

:::quiz
A 3-class model outputs probabilities `(0.2, 0.7, 0.1)` for an example whose true class is `1`. What is the gradient of its
cross-entropy loss with respect to the three logits?

- [ ] `(0.2, 0.7, 0.1)`
- [x] `(0.2, -0.3, 0.1)`
- [ ] `(-0.2, 0.3, -0.1)`
- [ ] `(0, -0.3, 0)`

`p - onehot(y) = (0.2, 0.7, 0.1) - (0, 1, 0)`. Gradient descent then lowers the wrong classes' logits and raises the true one's.
:::

:::quiz
In a dense layer `Z = A W + b` with `A` of shape `32 × 10` and `W` of shape `10 × 4`, what are the shapes of `dW` and `dA`, and how
are they computed?

- [ ] `dW = dZ Aᵀ` (4 × 32), `dA = Wᵀ dZ` (4 × 32)
- [x] `dW = Aᵀ dZ` (10 × 4), `dA = dZ Wᵀ` (32 × 10)
- [ ] `dW = A dZ` (32 × 4), `dA = dZ W` (32 × 4)
- [ ] `dW = Aᵀ dZ` (10 × 4), `dA = Wᵀ dZ` (4 × 32)

A gradient has the shape of what it differentiates: `dW` is `10 × 4` like `W`, and `dA` is `32 × 10` like `A`. With `dZ` of shape
`32 × 4`, only `Aᵀ dZ` and `dZ Wᵀ` produce those shapes.
:::

:::exercise Cross-entropy from logits {easy}
Compute the mean cross-entropy of a batch directly from logits, with the stable formula `loss = LSE(z) - z_y`,
`LSE(z) = m + log Σ_j exp(z_j - m)` where `m` is the row's maximum.

**Input:** `B K`, then `B` lines, each with `K` logits followed by the true class (`0..K-1`).
**Output:** one line per example with its loss, then `mean M`; all with `std::format("{:.4f}")`.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int B, K;
    std::cin >> B >> K;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

double logsumexp(const std::vector<double>& z) {
    const double m = *std::max_element(z.begin(), z.end());
    double s = 0;
    for (double v : z) s += std::exp(v - m);
    return m + std::log(s);
}

int main() {
    int B, K;
    std::cin >> B >> K;
    double total = 0;
    std::vector<double> z(K);
    for (int r = 0; r < B; ++r) {
        for (double& v : z) std::cin >> v;
        int y;
        std::cin >> y;
        const double loss = logsumexp(z) - z[y];
        total += loss;
        std::cout << std::format("{:.4f}\n", loss);
    }
    std::cout << std::format("mean {:.4f}\n", total / B);
}
```

```hint
The loss of an example is never negative: `LSE(z) >= max(z) >= z_y`. If you get a negative number, a sign is flipped.
```

```stdin
3 3
2 1 0.1 0
0.5 2.5 -1 2
0 0 0 1
```

```expected
0.4170
3.6532
1.0986
mean 1.7229
```

```stdin
2 2
1000 -1000 1
-800 800 1
```

```expected hidden
2000.0000
0.0000
mean 1000.0000
```

```stdin
1 4
3 3 3 4 3
```

```expected hidden
0.7437
mean 0.7437
```

```checks
must std::log :: Compute log-sum-exp with std::log.
must max_element|std::max :: Shift by the maximum logit before exponentiating.
```
:::

:::exercise Softmax cross-entropy gradient {medium}
Compute the gradient of the **mean** cross-entropy of a batch with respect to its logits: `dZ = (P - Y) / B`, where `P` is the
row-wise softmax and `Y` the one-hot labels. Also verify one entry numerically.

**Input:** `B K`, then `B` lines of `K` logits and the true class; then `r c`, the row and column of the entry to verify.
**Output:** the `B` rows of `dZ` (values in `std::format("{:.4f}")`, `0.0000` instead of `-0.0000`), then
`check r c: analytic A numeric N` where `N` is the central difference `(L(Z + h E) - L(Z - h E)) / (2h)` of the mean loss with
`h = 1e-5` and `E` the matrix with a single 1 at `(r, c)`; print `A` and `N` with `std::format("{:.6f}")`.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int B, K;
    std::cin >> B >> K;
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

std::string fix(std::string s) {
    if (s.find_first_not_of("-0.") == std::string::npos && s[0] == '-') s.erase(0, 1);
    return s;
}

double mean_loss(const Mat& Z, const std::vector<int>& y) {
    double total = 0;
    for (std::size_t r = 0; r < Z.size(); ++r) {
        const double m = *std::max_element(Z[r].begin(), Z[r].end());
        double s = 0;
        for (double v : Z[r]) s += std::exp(v - m);
        total += m + std::log(s) - Z[r][y[r]];
    }
    return total / static_cast<double>(Z.size());
}

int main() {
    int B, K;
    std::cin >> B >> K;
    Mat Z(B, std::vector<double>(K));
    std::vector<int> y(B);
    for (int r = 0; r < B; ++r) {
        for (double& v : Z[r]) std::cin >> v;
        std::cin >> y[r];
    }
    int cr, cc;
    std::cin >> cr >> cc;

    Mat dZ = Z;
    for (int r = 0; r < B; ++r) {
        const double m = *std::max_element(Z[r].begin(), Z[r].end());
        double s = 0;
        for (double& v : dZ[r]) s += v = std::exp(v - m);
        for (int k = 0; k < K; ++k) dZ[r][k] = (dZ[r][k] / s - (k == y[r] ? 1.0 : 0.0)) / B;
    }
    for (const auto& row : dZ) {
        for (int k = 0; k < K; ++k) std::cout << (k ? " " : "") << fix(std::format("{:.4f}", row[k]));
        std::cout << '\n';
    }
    const double h = 1e-5;
    Mat zp = Z, zm = Z;
    zp[cr][cc] += h;
    zm[cr][cc] -= h;
    const double numeric = (mean_loss(zp, y) - mean_loss(zm, y)) / (2 * h);
    std::cout << "check " << cr << ' ' << cc << ": analytic " << fix(std::format("{:.6f}", dZ[cr][cc])) << " numeric "
              << fix(std::format("{:.6f}", numeric)) << '\n';
}
```

```hint
For each row: the stable softmax, then subtract 1 at the true class, then divide every entry by `B` (the loss is a mean over the
batch).
```

```stdin
2 3
2 1 0.1 0
0.5 2.5 -1 2
1 2
```

```expected
-0.1705 0.1212 0.0493
0.0581 0.4290 -0.4870
check 1 2: analytic -0.487046 numeric -0.487046
```

```stdin
3 2
0 0 0
3 -3 1
-1 1 1
1 0
```

```expected hidden
-0.1667 0.1667
0.3325 -0.3325
0.0397 -0.0397
check 1 0: analytic 0.332509 numeric 0.332509
```

```stdin
1 4
1 2 3 4 3
0 3
```

```expected hidden
0.0321 0.0871 0.2369 -0.3561
check 0 3: analytic -0.356086 numeric -0.356086
```
:::

:::exercise Backward pass of a two-layer network {medium}
Implement the full forward and backward pass of the lesson's network (`tanh` hidden layer, softmax cross-entropy output) for one
batch, and print every gradient.

**Input:** `n_in H K`, then `W1` (`n_in` rows of `H`), `b1` (`H`), `W2` (`H` rows of `K`), `b2` (`K`); then `B`, and `B` lines of
`n_in` inputs followed by the class.
**Output:**

```
loss L
dW1        (then n_in rows)
db1 ...
dW2        (then H rows)
db2 ...
```

Values in `std::format("{:.4f}")` separated by single spaces, `0.0000` instead of `-0.0000`. (`dW1` and `dW2` are header lines,
followed by the matrix rows; `db1` and `db2` are followed by the values on the same line.)

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n_in, H, K;
    std::cin >> n_in >> H >> K;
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
Mat matmul(const Mat& a, const Mat& b) {
    Mat c(a.size(), std::vector<double>(b[0].size(), 0.0));
    for (std::size_t i = 0; i < a.size(); ++i)
        for (std::size_t t = 0; t < b.size(); ++t)
            for (std::size_t j = 0; j < b[0].size(); ++j) c[i][j] += a[i][t] * b[t][j];
    return c;
}
Mat transpose(const Mat& a) {
    Mat t(a[0].size(), std::vector<double>(a.size()));
    for (std::size_t i = 0; i < a.size(); ++i)
        for (std::size_t j = 0; j < a[0].size(); ++j) t[j][i] = a[i][j];
    return t;
}
std::vector<double> col_sums(const Mat& a) {
    std::vector<double> s(a[0].size(), 0.0);
    for (const auto& row : a)
        for (std::size_t j = 0; j < row.size(); ++j) s[j] += row[j];
    return s;
}
void print_row(const std::vector<double>& v, const char* label = nullptr) {
    if (label) std::cout << label << ' ';
    for (std::size_t j = 0; j < v.size(); ++j) std::cout << (j ? " " : "") << f4(v[j]);
    std::cout << '\n';
}

int main() {
    int n_in, H, K;
    std::cin >> n_in >> H >> K;
    const Mat W1 = read(n_in, H), b1 = read(1, H), W2 = read(H, K), b2 = read(1, K);
    int B;
    std::cin >> B;
    Mat X(B, std::vector<double>(n_in));
    std::vector<int> y(B);
    for (int r = 0; r < B; ++r) {
        for (double& v : X[r]) std::cin >> v;
        std::cin >> y[r];
    }

    // forward
    Mat A1 = matmul(X, W1);
    for (auto& row : A1)
        for (int j = 0; j < H; ++j) row[j] = std::tanh(row[j] + b1[0][j]);
    Mat dZ2 = matmul(A1, W2);
    double loss = 0;
    for (int r = 0; r < B; ++r) {
        for (int k = 0; k < K; ++k) dZ2[r][k] += b2[0][k];
        const double m = *std::max_element(dZ2[r].begin(), dZ2[r].end());
        double s = 0;
        for (double v : dZ2[r]) s += std::exp(v - m);
        loss += (m + std::log(s) - dZ2[r][y[r]]) / B;
        for (int k = 0; k < K; ++k) dZ2[r][k] = (std::exp(dZ2[r][k] - m) / s - (k == y[r] ? 1.0 : 0.0)) / B;
    }

    // backward
    const Mat dW2 = matmul(transpose(A1), dZ2);
    const std::vector<double> db2 = col_sums(dZ2);
    Mat dZ1 = matmul(dZ2, transpose(W2));
    for (int r = 0; r < B; ++r)
        for (int j = 0; j < H; ++j) dZ1[r][j] *= 1 - A1[r][j] * A1[r][j];
    const Mat dW1 = matmul(transpose(X), dZ1);
    const std::vector<double> db1 = col_sums(dZ1);

    std::cout << "loss " << f4(loss) << "\ndW1\n";
    for (const auto& row : dW1) print_row(row);
    print_row(db1, "db1");
    std::cout << "dW2\n";
    for (const auto& row : dW2) print_row(row);
    print_row(db2, "db2");
}
```

```hint
Keep `A1` from the forward pass: it is needed twice in the backward pass (for `dW2 = A1ᵀ dZ2` and for tanh's derivative `1 - A1²`).
```

```hint
Check the shapes as you go: `dW2` is `H × K`, `dZ1` is `B × H`, `dW1` is `n_in × H`. If a product doesn't fit, you have a transpose on the
wrong side.
```

```stdin
2 3 3
0.1 -0.4 0.3
0.7 0.2 -0.5
0 0.1 -0.1
0.6 -0.1 0.2
-0.3 0.5 0.1
0.2 0.3 -0.6
0.05 0 -0.05
3
0.5 -1 0
1.5 0.2 2
-0.3 0.8 1
```

```expected
loss 1.2314
dW1
-0.0197 0.0680 0.3002
0.1631 -0.2310 -0.0019
db1 0.0348 -0.0133 0.0590
dW2
0.2191 -0.1717 -0.0474
0.0338 -0.1666 0.1328
-0.1258 0.2196 -0.0938
db2 0.0449 -0.0165 -0.0284
```

```stdin
1 2 2
1 -1
0 0
1 0
0 1
0 0
2
1 0
-1 1
```

```expected hidden
loss 0.1972
dW1
-0.0752 0.0752
db1 0.0000 0.0000
dW2
-0.1363 0.1363
0.1363 -0.1363
db2 0.0000 0.0000
```

```stdin
3 1 2
0.5
-0.5
0.25
0.1
2
-2
0 0
1
1 2 3 1
```

```expected hidden
loss 1.5769
dW1
2.8145
5.6290
8.4435
db1 2.8145
dW2
0.2669 -0.2669
db2 0.7934 -0.7934
```

```checks
must transpose|\[t\]\[i\]|\[j\]\[i\] :: The backward pass multiplies by transposed matrices (A1ᵀ dZ2, dZ2 W2ᵀ, Xᵀ dZ1).
```
:::
