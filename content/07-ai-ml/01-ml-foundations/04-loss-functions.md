---
title: Loss Functions
summary: Measuring how wrong a model is with one number - MSE, RMSE and MAE for regression and what each one rewards, binary and categorical cross-entropy for probabilities, why log(0) must be avoided, and the best constant predictions.
---

## One number for "how wrong"

Training needs a target to aim at: a single number that is small when the predictions are good and large
when they are bad. That number is the **loss**. For one example with label `y` and prediction `ŷ`
("y-hat"), a loss function `L(y, ŷ)` scores the mistake; the loss of a model on a dataset is the
**average** over the examples. Training is then a search for the parameters that make this average small.

The choice of loss is a statement about which mistakes matter. Two models can rank differently under
different losses, and the "best" model under one loss can be poor under another.

## Regression losses

**Mean squared error (MSE)** averages the squared differences:

```
MSE = (1/n) Σ (yi - ŷi)²
```

Squaring makes every error positive and punishes **big errors much more** than small ones: an error of 10
costs 100 times as much as an error of 1. MSE is smooth (it has a derivative everywhere, which gradient descent
needs) and has the nicest mathematics, so it is the default for regression. Its units are the label's units
squared (euros²), so we often report the **root mean squared error**, `RMSE = sqrt(MSE)`, which is back in euros.

**Mean absolute error (MAE)** averages the absolute differences:

```
MAE = (1/n) Σ |yi - ŷi|
```

Every euro of error costs the same, so a single wild outlier moves MAE far less than MSE. MAE is **robust**
to outliers, at the price of a kink at zero (the derivative of `|e|` jumps from -1 to +1), which makes it less
pleasant to optimize.

```cpp run
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    const std::vector<double> y{10, 12, 11, 13, 12};
    const std::vector<double> good{11, 12, 10, 13, 13};    // small errors everywhere
    const std::vector<double> spiky{10, 12, 11, 13, 20};   // perfect except one big miss
    for (const auto* pred : {&good, &spiky}) {
        double se = 0, ae = 0;
        for (std::size_t i = 0; i < y.size(); ++i) {
            se += (y[i] - (*pred)[i]) * (y[i] - (*pred)[i]);
            ae += std::abs(y[i] - (*pred)[i]);
        }
        const double n = static_cast<double>(y.size());
        std::cout << std::format("MSE {:5.2f}  RMSE {:4.2f}  MAE {:4.2f}\n", se / n, std::sqrt(se / n), ae / n);
    }
}
```

```output
MSE  0.60  RMSE 0.77  MAE 0.60
MSE 12.80  RMSE 3.58  MAE 1.60
```

Both losses prefer the `good` model, but by very different margins. Its total absolute error is 3 against
8, so MAE prefers it by a factor of about 2.7. MSE prefers it by a factor of over 20, because the spiky
model's single error of 8 is squared to 64. Which view is right depends on the application: if a forecast that is
off by 8 is a disaster (a power grid running out of capacity), MSE's view is the right one.

## The best constant prediction

A beautiful fact connects losses and statistics: if a model must predict the **same** number `c` for every
example, then

- the `c` that minimizes **MSE** is the **mean** of the labels;
- the `c` that minimizes **MAE** is the **median** (for an even count, any value between the two middle
  values works; we take their average).

Why the median for MAE? Move `c` a little to the right. Each label to the right of `c` gets a little
closer, each label to the left a little farther, all by the same amount. If more labels are on the right,
the total shrinks, so keep moving. The total stops improving exactly when half the labels are on each side.

This is why the **mean baseline** is the natural baseline for MSE, and why MAE is called robust: one huge
label drags the mean, but barely moves the median.

## Classification: losses for probabilities

A classifier usually outputs a **probability** for each class rather than a bare answer: "this email is
spam with probability 0.92". (The next modules build models that do this.) We could measure only whether
the most probable class is right, but that "0/1 loss" is a terrible training signal: changing the
parameters slightly almost never changes any answer, so it gives no hint about which direction is better.
A good loss should reward the model for being **confident when right** and punish it for being **confident
when wrong**.

**Binary cross-entropy** (also called log loss) does exactly that. With label `y ∈ {0, 1}` and predicted
probability `p` that the label is 1:

```
BCE(y, p) = -[ y log(p) + (1 - y) log(1 - p) ]
```

Only one of the two terms is active: for `y = 1` the loss is `-log(p)`, for `y = 0` it is `-log(1 - p)`. So
the loss is minus the log of the **probability the model gave to the correct answer**. (`log` is the natural
logarithm, `std::log`; the unit is called a "nat".) Some values:

| probability of the correct answer | 0.99 | 0.9 | 0.5 | 0.1 | 0.01 | 0 |
| --- | --- | --- | --- | --- | --- | --- |
| loss `-log(p)` | 0.010 | 0.105 | 0.693 | 2.303 | 4.605 | ∞ |

Being 90% sure and right costs almost nothing. Being 99% sure and **wrong** (giving the correct answer 0.01)
costs 4.6, and assigning the correct answer probability 0 costs infinity. The loss is smooth in `p` and
strongly pushes probabilities toward the truth.

**Categorical cross-entropy** is the same idea for `K` classes: the model outputs probabilities
`p1, ..., pK` that sum to 1, and the loss is `-log(p_true)`, minus the log of the probability assigned to the
true class. The binary version is the special case `K = 2`.

Why "cross-entropy"? It comes from information theory: `-log p` is the "surprise" of seeing an event you
gave probability `p`, and the average surprise of the true labels under the model's probabilities is the
cross-entropy between the two distributions. Minimizing it is the same as **maximum likelihood**: choosing
the parameters under which the observed labels were most probable.

A useful sanity check: a model that knows nothing and predicts the uniform `1/K` for every class has
cross-entropy `log K` (`log 2 ≈ 0.693` for two classes, `log 10 ≈ 2.303` for ten). An untrained classifier
should start near that number; training should push the loss below it.

## Never take log(0)

`std::log(0.0)` is `-inf`, and one infinite loss makes the average infinite (and its gradient `NaN`). A
model's probability can reach exactly 0 or 1 in floating point (a sigmoid of 40 is exactly `1.0` in
`double`). The standard defence is to **clip** probabilities to `[ε, 1 - ε]` before taking logs, with a tiny
`ε` such as `1e-15`:

```cpp
double bce(int y, double p) {
    const double eps = 1e-15;
    p = std::clamp(p, eps, 1.0 - eps);
    return y == 1 ? -std::log(p) : -std::log(1.0 - p);
}
```

The cleaner fix, used by every serious library, is to never compute the probability at all and work with
the model's raw scores ("logits") and a stable log-sum-exp formula. That is in the neural networks module.

:::quiz
A regression model's predictions are all off by exactly 2 (some too high, some too low). What are its MSE
and MAE?

- [ ] MSE 2, MAE 2
- [x] MSE 4, MAE 2
- [ ] MSE 4, MAE 4
- [ ] It depends on how many are too high.

Every squared error is `2² = 4` and every absolute error is `2`, so the averages are 4 and 2. The signs don't
matter to either loss.
:::

:::quiz
A binary classifier predicts `p = 0.8` for an example whose label is `0`. What is its binary cross-entropy
loss on that example?

- [ ] `-log(0.8) ≈ 0.223`
- [x] `-log(0.2) ≈ 1.609`
- [ ] `0.8`
- [ ] `0.64`

With `y = 0` only the second term is active: `-log(1 - p) = -log(0.2)`. The model gave the correct answer
("not class 1") probability 0.2.
:::

:::exercise Regression losses {easy}
Read labels and predictions and print the MSE, RMSE and MAE.

**Input:** `n` (`n >= 1`), then `n` lines `y ŷ`.
**Output:** three lines, `MSE x`, `RMSE x` and `MAE x`, each value with `std::format("{:.4f}")`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>

int main() {
    int n;
    std::cin >> n;
    double se = 0, ae = 0;
    for (int i = 0; i < n; ++i) {
        double y, yhat;
        std::cin >> y >> yhat;
        se += (y - yhat) * (y - yhat);
        ae += std::abs(y - yhat);
    }
    const double mse = se / n;
    std::cout << std::format("MSE {:.4f}\nRMSE {:.4f}\nMAE {:.4f}\n", mse, std::sqrt(mse), ae / n);
}
```

```hint
Accumulate the squared errors and the absolute errors in one loop, then divide both by `n`.
```

```stdin
5
10 11
12 12
11 10
13 13
12 13
```

```expected
MSE 0.6000
RMSE 0.7746
MAE 0.6000
```

```stdin
3
2.5 -1
0 0
-4 1.25
```

```expected hidden
MSE 13.2708
RMSE 3.6429
MAE 2.9167
```

```stdin
1
7 7
```

```expected hidden
MSE 0.0000
RMSE 0.0000
MAE 0.0000
```
:::

:::exercise Best constant predictions {medium}
Find the best **constant** predictions for a list of labels and the losses they achieve:

- `mean`: the mean of the labels, and the MSE when predicting it for every label;
- `median`: the median (the middle value after sorting, or the average of the two middle values for an
  even count), and the MAE when predicting it for every label.

**Input:** `n` (`n >= 1`), then `n` labels.
**Output:** two lines, `mean M mse E` and `median M mae E`, all numbers with `std::format("{:.4f}")`.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<double> y(n);
    for (double& v : y) std::cin >> v;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<double> y(n);
    for (double& v : y) std::cin >> v;

    double mean = 0;
    for (double v : y) mean += v;
    mean /= n;
    double mse = 0;
    for (double v : y) mse += (v - mean) * (v - mean);
    mse /= n;

    std::vector<double> s = y;
    std::sort(s.begin(), s.end());
    const double median = n % 2 ? s[n / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
    double mae = 0;
    for (double v : y) mae += std::abs(v - median);
    mae /= n;

    std::cout << std::format("mean {:.4f} mse {:.4f}\nmedian {:.4f} mae {:.4f}\n", mean, mse, median, mae);
}
```

```hint
Sort a copy of the labels. For odd `n` the median is `s[n / 2]`; for even `n` it is the average of
`s[n / 2 - 1]` and `s[n / 2]`.
```

```stdin
5
3 1 4 1 5
```

```expected
mean 2.8000 mse 2.5600
median 3.0000 mae 1.4000
```

```stdin
6
10 12 11 13 12 100
```

```expected
mean 26.3333 mse 1086.2222
median 12.0000 mae 15.3333
```

```stdin
2
-3 5
```

```expected hidden
mean 1.0000 mse 16.0000
median 1.0000 mae 4.0000
```

```stdin
1
42
```

```expected hidden
mean 42.0000 mse 0.0000
median 42.0000 mae 0.0000
```
:::

:::exercise Binary cross-entropy {medium}
Compute the average binary cross-entropy of a classifier's predicted probabilities, with clipping.

Clip each probability `p` to `[1e-15, 1 - 1e-15]` (with `std::clamp`), then the loss of an example is
`-log(p)` if its label is `1` and `-log(1 - p)` if its label is `0`.

Also count how many examples the classifier gets **right** when it predicts class `1` for `p >= 0.5` and
class `0` otherwise (use the original, unclipped `p`).

**Input:** `n` (`n >= 1`), then `n` lines `y p` with `y ∈ {0, 1}` and `0 <= p <= 1`.
**Output:** `loss L` with `std::format("{:.4f}")`, then `correct C/n`.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>

int main() {
    int n;
    std::cin >> n;
    const double eps = 1e-15;
    double total = 0;
    int correct = 0;
    for (int i = 0; i < n; ++i) {
        int y;
        double p;
        std::cin >> y >> p;
        correct += ((p >= 0.5 ? 1 : 0) == y);
        const double q = std::clamp(p, eps, 1.0 - eps);
        total += y == 1 ? -std::log(q) : -std::log(1.0 - q);
    }
    std::cout << std::format("loss {:.4f}\ncorrect {}/{}\n", total / n, correct, n);
}
```

```hint
`std::clamp(p, lo, hi)` (in `<algorithm>`) returns `p` limited to `[lo, hi]`. Without it, `p = 0` with label
1 gives `-log(0) = inf`.
```

```stdin
4
1 0.9
0 0.2
1 0.6
0 0.7
```

```expected
loss 0.5108
correct 3/4
```

```stdin
3
1 0
0 0
1 1
```

```expected hidden
loss 11.5129
correct 2/3
```

```stdin
2
0 0.5
1 0.5
```

```expected hidden
loss 0.6931
correct 1/2
```

```checks
must std::clamp :: Clip the probabilities with std::clamp before taking the log.
must std::log :: Use std::log (the natural logarithm).
```
:::

:::exercise Categorical cross-entropy {medium}
A classifier outputs `K` probabilities per example. Compute the average categorical cross-entropy
`-log(p_true)` (clip `p_true` to at least `1e-15`), and the accuracy of predicting the class with the
highest probability (the **smallest** class index among equal maxima).

Finally, print the loss of the know-nothing uniform model, `log(K)`, for comparison.

**Input:** `n K`, then `n` lines, each with `K` probabilities followed by the true class (`0` to `K - 1`).
**Output:**

```
loss L
accuracy C/n
uniform U
```

with `L` and `U` printed with `std::format("{:.4f}")`.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n, K;
    std::cin >> n >> K;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n, K;
    std::cin >> n >> K;
    double total = 0;
    int correct = 0;
    std::vector<double> p(K);
    for (int i = 0; i < n; ++i) {
        for (double& v : p) std::cin >> v;
        int label;
        std::cin >> label;
        total += -std::log(std::max(p[label], 1e-15));
        // max_element returns the FIRST maximum, i.e. the smallest index among ties
        const auto best = std::max_element(p.begin(), p.end()) - p.begin();
        correct += (best == label);
    }
    std::cout << std::format("loss {:.4f}\naccuracy {}/{}\nuniform {:.4f}\n", total / n, correct, n,
                             std::log(static_cast<double>(K)));
}
```

```hint
`std::max_element` returns an iterator to the **first** largest element, which is exactly the tie-breaking
rule asked for. Subtract `p.begin()` to get the index.
```

```stdin
3 3
0.7 0.2 0.1 0
0.1 0.3 0.6 1
0.25 0.25 0.5 2
```

```expected
loss 0.7513
accuracy 2/3
uniform 1.0986
```

```stdin
2 4
0.25 0.25 0.25 0.25 3
0 1 0 0 0
```

```expected hidden
loss 17.9625
accuracy 0/2
uniform 1.3863
```

```stdin
1 2
0.4 0.6 1
```

```expected hidden
loss 0.5108
accuracy 1/1
uniform 0.6931
```
:::
