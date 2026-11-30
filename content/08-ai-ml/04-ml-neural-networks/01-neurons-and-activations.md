---
title: Neurons and Activation Functions
summary: The unit that neural networks are made of - weighted sums, the perceptron and its learning rule, why a single neuron can't learn XOR, and the activation functions (sigmoid, tanh, ReLU and its variants, softmax) with their derivatives and numerical pitfalls.
---

## A neuron is a linear model with a twist

An artificial **neuron** takes inputs `x1, ..., xd`, computes a weighted sum plus a bias, and passes the result through a
fixed nonlinear function `φ`, its **activation function**:

```
z = w1 x1 + ... + wd xd + b = w · x + b      (the pre-activation)
a = φ(z)                                      (the activation, the neuron's output)
```

With `φ` = the sigmoid, this is exactly logistic regression from module 2. The name comes from a loose analogy with
biological neurons (inputs arrive on dendrites, the cell "fires" if their weighted sum is large enough), but the analogy
stops there. A **neural network** is many such units wired together in layers, each layer's outputs becoming the next layer's
inputs. This module builds one from scratch: forward pass, backpropagation, training loop, regularization.

## The perceptron

The oldest neuron (Rosenblatt, 1958) uses a hard threshold: output `1` if `z >= 0`, else `0`. Its **learning rule** is simple:
for each training example, predict; if the prediction is wrong, nudge the weights toward the right answer:

```
ŷ = (w · x + b >= 0) ? 1 : 0
w ← w + η (y - ŷ) x
b ← b + η (y - ŷ)
```

When the prediction is right, `y - ŷ = 0` and nothing changes. When a positive example is missed (`y = 1, ŷ = 0`), `x` is added
to `w`, which raises `w · x` for that example next time; a false alarm subtracts it. If the classes are **linearly separable**
(some line, or plane, separates them), the perceptron convergence theorem guarantees this finds a separating line after
finitely many mistakes.

```cpp run
#include <iostream>
#include <vector>

int main() {
    // logical OR on {0,1}^2: linearly separable
    const std::vector<std::vector<int>> X{{0, 0}, {0, 1}, {1, 0}, {1, 1}};
    const std::vector<int> y{0, 1, 1, 1};
    int w1 = 0, w2 = 0, b = 0;   // integer weights and eta = 1: everything is exact
    for (int epoch = 1; epoch <= 10; ++epoch) {
        int mistakes = 0;
        for (std::size_t i = 0; i < X.size(); ++i) {
            const int pred = w1 * X[i][0] + w2 * X[i][1] + b >= 0 ? 1 : 0;
            const int err = y[i] - pred;
            if (err != 0) {
                ++mistakes;
                w1 += err * X[i][0];
                w2 += err * X[i][1];
                b += err;
            }
        }
        std::cout << "epoch " << epoch << ": " << mistakes << " mistakes, w = (" << w1 << ", " << w2 << "), b = " << b << '\n';
        if (mistakes == 0) break;
    }
}
```

```output
epoch 1: 2 mistakes, w = (0, 1), b = 0
epoch 2: 2 mistakes, w = (1, 1), b = 0
epoch 3: 1 mistakes, w = (1, 1), b = -1
epoch 4: 0 mistakes, w = (1, 1), b = -1
```

## XOR: what one neuron cannot do

Now try **XOR**: output 1 when exactly one input is 1. The four points `(0,0) → 0`, `(0,1) → 1`, `(1,0) → 1`, `(1,1) → 0` sit at
the corners of a square with the two classes on opposite diagonals. **No straight line separates them**, so no single neuron with
a monotonic activation can compute XOR, and the perceptron rule cycles forever. (Minsky and Papert's 1969 book made this
famous, and it helped freeze neural network research for a decade.)

The fix is a **hidden layer**. Two neurons can compute "x1 OR x2" and "x1 AND x2", and a third neuron combines them as
"OR and not AND", which is XOR. Each hidden neuron draws one line; the output neuron combines the regions. In general, a hidden
layer **transforms the inputs into new features** in which the problem becomes linearly separable, and training learns that
transformation. That's the core idea of deep learning.

But this only works because of the nonlinearity. If `φ` were the identity, a layer would be a linear function, and a linear
function of a linear function is linear: any stack of linear layers collapses into a single linear layer, and XOR stays out of
reach. **Activation functions are what give depth its power.**

## Activation functions

Gradient-based training needs activations with useful derivatives (the perceptron's step has derivative 0 everywhere, which tells
gradient descent nothing). The standard choices:

| Name | `φ(z)` | `φ'(z)` | Range |
| --- | --- | --- | --- |
| sigmoid | `1 / (1 + e^(-z))` | `φ(z) (1 - φ(z))` | `(0, 1)` |
| tanh | `(e^z - e^(-z)) / (e^z + e^(-z))` | `1 - φ(z)²` | `(-1, 1)` |
| ReLU | `max(0, z)` | `1` if `z > 0`, else `0` | `[0, ∞)` |
| leaky ReLU | `z` if `z > 0`, else `α z` (`α ≈ 0.01`) | `1` if `z > 0`, else `α` | `(-∞, ∞)` |

Notice that the derivatives of sigmoid and tanh are written in terms of the **output** `φ(z)`. Backpropagation stores the
activations during the forward pass anyway, so these derivatives cost one multiplication.

- **Sigmoid** squashes to `(0, 1)`, perfect for a probability in the **output** layer of a binary classifier. In hidden layers it
  has two problems: its outputs are always positive (not centred on 0), and its derivative is at most `0.25` and nearly 0 for
  large `|z|` (**saturation**). Multiplying many such small derivatives through many layers makes the gradients of early layers
  vanish.
- **tanh** is a rescaled sigmoid (`tanh(z) = 2σ(2z) - 1`), centred on 0 with derivative up to 1. Better for hidden layers, but it
  saturates too.
- **ReLU** (rectified linear unit) is the modern default for hidden layers: trivially cheap, no saturation for positive inputs
  (derivative exactly 1), and it produces exact zeros (sparse activations). Its weakness: a neuron whose pre-activation is
  negative for every input gets gradient 0 forever (a "dead ReLU"). **Leaky ReLU** keeps a small slope for negative inputs to
  avoid that. (ReLU has no derivative at exactly `z = 0`; by convention we use 0 there.)
- Transformers use smooth relatives of ReLU such as **GELU** and **SiLU**; they come up in the transformers module.

## Softmax: many classes at once

For a `K`-class classifier, the output layer produces `K` scores `z1, ..., zK` (the **logits**), and **softmax** turns them into
probabilities:

```
softmax(z)_k = e^(z_k) / Σ_j e^(z_j)
```

Every output is positive, they sum to 1, larger logits get larger probabilities, and adding the same constant to every logit
changes nothing (`e^(z+c) = e^c e^z`, and the `e^c` cancels). That last property is the key to computing it safely.

### Computing softmax without overflow

`e^z` overflows a `double` for `z > 709`, and logits of a few hundred are not unusual. Since shifting all logits by a constant
leaves softmax unchanged, subtract the **maximum** logit first:

```
m = max_k z_k
softmax(z)_k = e^(z_k - m) / Σ_j e^(z_j - m)
```

Now every exponent is `<= 0`, so every `e^(...)` is in `(0, 1]`, the largest is exactly 1, and the sum is between 1 and `K`: no
overflow, and no division by zero. Every real implementation does this.

```cpp run
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

std::vector<double> softmax_naive(const std::vector<double>& z) {
    std::vector<double> p(z.size());
    double sum = 0;
    for (std::size_t k = 0; k < z.size(); ++k) sum += p[k] = std::exp(z[k]);
    for (double& v : p) v /= sum;
    return p;
}

std::vector<double> softmax(const std::vector<double>& z) {
    const double m = *std::max_element(z.begin(), z.end());
    std::vector<double> p(z.size());
    double sum = 0;
    for (std::size_t k = 0; k < z.size(); ++k) sum += p[k] = std::exp(z[k] - m);
    for (double& v : p) v /= sum;
    return p;
}

int main() {
    for (const std::vector<double>& z : {std::vector<double>{1, 2, 3}, std::vector<double>{1000, 1001, 1002}}) {
        const auto a = softmax_naive(z), b = softmax(z);
        std::cout << std::format("naive  {:.4f} {:.4f} {:.4f}\n", a[0], a[1], a[2]);
        std::cout << std::format("stable {:.4f} {:.4f} {:.4f}\n", b[0], b[1], b[2]);
    }
}
```

```output
naive  0.0900 0.2447 0.6652
stable 0.0900 0.2447 0.6652
naive  -nan -nan -nan
stable 0.0900 0.2447 0.6652
```

For logits `1000, 1001, 1002` the naive version computes `inf / inf`, which is NaN (printed as `-nan`: the NaN that x86
hardware produces has its sign bit set); the stable one gives the same answer as for `1, 2, 3`,
which is correct (only the differences between logits matter).

:::quiz
Why can't a network with any number of layers but **no** activation functions (identity activations) learn XOR?

- [ ] Because it has too few parameters.
- [x] Because a composition of linear functions is linear, so the whole network is a single linear model.
- [ ] Because gradient descent can't train it.
- [ ] Because XOR needs a sigmoid output.

`W2 (W1 x + b1) + b2 = (W2 W1) x + (W2 b1 + b2)`: one linear layer. Linear models can't separate XOR's diagonal classes.
:::

:::quiz
What is `softmax(2, 2, 2, 2)`?

- [ ] `(0.5, 0.5, 0.5, 0.5)`
- [x] `(0.25, 0.25, 0.25, 0.25)`
- [ ] `(e², e², e², e²)`
- [ ] It's undefined because the logits are equal.

Equal logits give equal probabilities, and softmax's outputs always sum to 1: each is `e² / (4 e²) = 0.25`.
:::

:::exercise Activation table {easy}
Print the value and the derivative of the four activation functions of this lesson at several points.

Use: sigmoid (with the numerically safe form from module 2), tanh (`std::tanh`), ReLU (derivative `0` at `z = 0`) and leaky ReLU with
`α = 0.01` (derivative `α` at `z <= 0`).

**Input:** `q`, then `q` values of `z`.
**Output:** for each `z`, one line:

```
z=Z sigmoid S/DS tanh T/DT relu R/DR leaky L/DL
```

with every number in `std::format("{:.4f}")` (`0.0000` instead of `-0.0000`).

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>

int main() {
    int q;
    std::cin >> q;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <string>

std::string f4(double x) {
    std::string s = std::format("{:.4f}", x);
    return s == "-0.0000" ? "0.0000" : s;
}

double sigmoid(double z) {
    if (z >= 0) return 1.0 / (1.0 + std::exp(-z));
    const double e = std::exp(z);
    return e / (1.0 + e);
}

int main() {
    int q;
    std::cin >> q;
    for (int i = 0; i < q; ++i) {
        double z;
        std::cin >> z;
        const double s = sigmoid(z), t = std::tanh(z);
        const double r = z > 0 ? z : 0.0, dr = z > 0 ? 1.0 : 0.0;
        const double l = z > 0 ? z : 0.01 * z, dl = z > 0 ? 1.0 : 0.01;
        std::cout << "z=" << f4(z) << " sigmoid " << f4(s) << '/' << f4(s * (1 - s)) << " tanh " << f4(t) << '/'
                  << f4(1 - t * t) << " relu " << f4(r) << '/' << f4(dr) << " leaky " << f4(l) << '/' << f4(dl) << '\n';
    }
}
```

```hint
Compute the sigmoid and tanh outputs first; their derivatives are `s(1 - s)` and `1 - t²`.
```

```stdin
3
0
2
-1.5
```

```expected
z=0.0000 sigmoid 0.5000/0.2500 tanh 0.0000/1.0000 relu 0.0000/0.0000 leaky 0.0000/0.0100
z=2.0000 sigmoid 0.8808/0.1050 tanh 0.9640/0.0707 relu 2.0000/1.0000 leaky 2.0000/1.0000
z=-1.5000 sigmoid 0.1824/0.1491 tanh -0.9051/0.1807 relu 0.0000/0.0000 leaky -0.0150/0.0100
```

```stdin
2
40
-40
```

```expected hidden
z=40.0000 sigmoid 1.0000/0.0000 tanh 1.0000/0.0000 relu 40.0000/1.0000 leaky 40.0000/1.0000
z=-40.0000 sigmoid 0.0000/0.0000 tanh -1.0000/0.0000 relu 0.0000/0.0000 leaky -0.4000/0.0100
```

```stdin
1
0.3
```

```expected hidden
z=0.3000 sigmoid 0.5744/0.2445 tanh 0.2913/0.9151 relu 0.3000/1.0000 leaky 0.3000/1.0000
```
:::

:::exercise Perceptron learning rule {medium}
Train a perceptron with integer inputs and the learning rule from the lesson (`η = 1`, weights and bias start at 0, predict `1`
when `w · x + b >= 0`).

Go through the examples in input order, updating after each mistake. One pass over all examples is an epoch. Stop after the first
epoch with no mistakes, or after `max_epochs` epochs.

**Input:** `n d max_epochs`, then `n` lines of `d` integer features followed by a label `0` or `1`.
**Output:** one line per epoch, `epoch E: M mistakes`, then either `converged: w = W1 W2 ... b = B` or
`not converged: w = W1 W2 ... b = B` (with the final weights).

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n, d, max_epochs;
    std::cin >> n >> d >> max_epochs;
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    int n, d, max_epochs;
    std::cin >> n >> d >> max_epochs;
    std::vector<std::vector<long long>> X(n, std::vector<long long>(d));
    std::vector<int> y(n);
    for (int i = 0; i < n; ++i) {
        for (auto& v : X[i]) std::cin >> v;
        std::cin >> y[i];
    }
    std::vector<long long> w(d, 0);
    long long b = 0;
    bool converged = false;
    for (int epoch = 1; epoch <= max_epochs && !converged; ++epoch) {
        int mistakes = 0;
        for (int i = 0; i < n; ++i) {
            long long z = b;
            for (int j = 0; j < d; ++j) z += w[j] * X[i][j];
            const int err = y[i] - (z >= 0 ? 1 : 0);
            if (err != 0) {
                ++mistakes;
                for (int j = 0; j < d; ++j) w[j] += err * X[i][j];
                b += err;
            }
        }
        std::cout << "epoch " << epoch << ": " << mistakes << " mistakes\n";
        converged = mistakes == 0;
    }
    std::cout << (converged ? "converged: w =" : "not converged: w =");
    for (long long v : w) std::cout << ' ' << v;
    std::cout << " b = " << b << '\n';
}
```

```hint
With integer inputs and `η = 1`, keep the weights as integers too: every computation is exact, so there is no doubt about
`z >= 0` at the boundary.
```

```stdin
4 2 10
0 0 0
0 1 0
1 0 0
1 1 1
```

```expected
epoch 1: 2 mistakes
epoch 2: 3 mistakes
epoch 3: 3 mistakes
epoch 4: 2 mistakes
epoch 5: 1 mistakes
epoch 6: 0 mistakes
converged: w = 2 1 b = -3
```

```stdin
4 2 6
0 0 0
0 1 1
1 0 1
1 1 0
```

```expected
epoch 1: 3 mistakes
epoch 2: 3 mistakes
epoch 3: 4 mistakes
epoch 4: 4 mistakes
epoch 5: 4 mistakes
epoch 6: 4 mistakes
not converged: w = -1 0 b = 0
```

```stdin
5 3 20
2 1 0 1
-1 -1 2 0
3 0 1 1
0 -2 1 0
1 2 -1 1
```

```expected hidden
epoch 1: 1 mistakes
epoch 2: 0 mistakes
converged: w = 1 1 -2 b = -1
```
:::

:::exercise Stable softmax {medium}
Compute softmax probabilities safely for logits of any size, and report the most likely class.

Subtract the maximum logit before exponentiating. The predicted class is the index of the largest logit (the **smallest** index
among equal maxima).

**Input:** `q`, then `q` lines, each with `K` followed by `K` logits.
**Output:** per line, `class C: P1 P2 ... PK` with the probabilities in `std::format("{:.4f}")`.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int q;
    std::cin >> q;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int q;
    std::cin >> q;
    for (int t = 0; t < q; ++t) {
        int K;
        std::cin >> K;
        std::vector<double> z(K);
        for (double& v : z) std::cin >> v;
        const auto it = std::max_element(z.begin(), z.end());   // first maximum
        const double m = *it;
        std::vector<double> p(K);
        double sum = 0;
        for (int k = 0; k < K; ++k) sum += p[k] = std::exp(z[k] - m);
        std::cout << "class " << (it - z.begin()) << ':';
        for (double v : p) std::cout << std::format(" {:.4f}", v / sum);
        std::cout << '\n';
    }
}
```

```hint
`std::max_element` gives both the maximum (for the shift) and the first index where it occurs (the prediction).
```

```stdin
3
3 1 2 3
3 1000 1001 1002
4 -5 -5 -5 -5
```

```expected
class 2: 0.0900 0.2447 0.6652
class 2: 0.0900 0.2447 0.6652
class 0: 0.2500 0.2500 0.2500 0.2500
```

```stdin
2
2 -800 -801
5 0.5 3 -1 3 2
```

```expected hidden
class 0: 0.7311 0.2689
class 1: 0.0333 0.4051 0.0074 0.4051 0.1490
```

```stdin
1
1 42
```

```expected hidden
class 0: 1.0000
```

```checks
must max_element|std::max :: Subtract the maximum logit before calling exp.
```
:::
