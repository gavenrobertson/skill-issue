---
title: Linear Regression
summary: Fitting a line (or a plane) by least squares - the closed-form solution for one feature, the normal equations solved by Gaussian elimination for several, R², and the same model trained by gradient descent.
---

## The model

**Linear regression** predicts a number as a weighted sum of the features plus a constant:

```
ŷ = w1 x1 + w2 x2 + ... + wd xd + b = w · x + b
```

With one feature this is a line, `ŷ = w x + b`: `w` is the **slope** (how much the prediction rises per unit of
`x`) and `b` the **intercept** (the prediction at `x = 0`). With two features it is a plane, and in general a
"hyperplane". Fitting means choosing `w` and `b` to minimize the **mean squared error** on the training set:

```
L(w, b) = (1/n) Σ (w xi + b - yi)²
```

This is called **least squares**. Linear regression is old (Gauss and Legendre, around 1800), simple and still
everywhere: it is fast, it is interpretable (each weight says how much its feature matters), and it is the
building block of neural networks, whose layers are linear models followed by a nonlinearity.

## The closed-form solution for one feature

For a single feature there is an exact formula. Picture the loss as a function of `w` and `b`: because it is a
sum of squares of expressions that are linear in `w` and `b`, it is a smooth **bowl** (a paraboloid). The
lowest point of a bowl is where it is flat in every direction: where its slope with respect to `w` and with
respect to `b` are both zero. (Slopes of functions are **derivatives**; module 3 develops them properly. Here
we only need the result.) Solving those two "flat" conditions gives:

```
x̄ = mean of x,   ȳ = mean of y
w = Σ (xi - x̄)(yi - ȳ) / Σ (xi - x̄)²
b = ȳ - w x̄
```

In words: the slope is the **covariance** of `x` and `y` divided by the **variance** of `x`, and the best line
always passes through the point of means `(x̄, ȳ)`. If every `xi` is the same, the denominator is 0: no line is
better than another (any slope through `(x̄, ȳ)` fits equally well), and the problem has no unique solution.

## How good is the fit: R²

MSE is in squared label units, which makes it hard to judge on its own. The **coefficient of determination**
compares the model with the mean baseline:

```
SS_res = Σ (yi - ŷi)²      (the model's squared errors)
SS_tot = Σ (yi - ȳ)²       (the mean baseline's squared errors)
R² = 1 - SS_res / SS_tot
```

`R² = 1` is a perfect fit, `R² = 0` means "no better than always predicting the mean", and on test data it can
even be negative (worse than the mean). It is often read as "the fraction of the variance of `y` that the model
explains".

## Several features: the normal equations

Put the data in a matrix with an extra column of ones (for the bias) and collect the parameters in one vector:

```
     | 1  x11  x12 |          | b  |
A =  | 1  x21  x22 |    θ =   | w1 |      predictions = A θ
     | ...         |          | w2 |
```

Setting all the slopes of the loss to zero gives the **normal equations**, a square linear system:

```
(Aᵀ A) θ = Aᵀ y
```

`AᵀA` is a small `(d+1) × (d+1)` matrix (entry `(j, k)` is `Σ over examples of a_ij a_ik`) and `Aᵀy` a vector of
length `d + 1`, no matter how many examples there are. Solve the system and you have the least-squares
parameters. With one feature it reduces to the formulas above.

To solve a small system `M θ = v`, use **Gaussian elimination**: for each column, pick the row with the largest
absolute value in that column as the **pivot** (partial pivoting, for numerical stability), swap it up, and
subtract multiples of it from the rows below to create zeros. Then solve from the bottom up (**back
substitution**). If a pivot is (nearly) zero the matrix is **singular**: some feature is a combination of others
(for example, a temperature given in both °C and °F) and the solution is not unique.

```cpp run
#include <cmath>
#include <format>
#include <iostream>
#include <optional>
#include <utility>
#include <vector>

using Vec = std::vector<double>;
using Mat = std::vector<Vec>;

// Solves M x = v by Gaussian elimination with partial pivoting. Returns nullopt if M is singular.
std::optional<Vec> solve(Mat M, Vec v) {
    const std::size_t n = v.size();
    for (std::size_t col = 0; col < n; ++col) {
        std::size_t pivot = col;
        for (std::size_t r = col + 1; r < n; ++r)
            if (std::abs(M[r][col]) > std::abs(M[pivot][col])) pivot = r;
        if (std::abs(M[pivot][col]) < 1e-12) return std::nullopt;
        std::swap(M[pivot], M[col]);
        std::swap(v[pivot], v[col]);
        for (std::size_t r = col + 1; r < n; ++r) {
            const double f = M[r][col] / M[col][col];
            for (std::size_t c = col; c < n; ++c) M[r][c] -= f * M[col][c];
            v[r] -= f * v[col];
        }
    }
    Vec x(n);
    for (std::size_t i = n; i-- > 0;) {
        double s = v[i];
        for (std::size_t c = i + 1; c < n; ++c) s -= M[i][c] * x[c];
        x[i] = s / M[i][i];
    }
    return x;
}

int main() {
    // y = 3 + 2 x1 - x2, exactly
    const Mat X{{1, 0}, {2, 1}, {0, 3}, {4, 2}, {3, 3}};
    const Vec y{5, 6, 0, 9, 6};
    const std::size_t p = 3;   // bias + 2 weights
    Mat AtA(p, Vec(p, 0.0));
    Vec Aty(p, 0.0);
    for (std::size_t i = 0; i < X.size(); ++i) {
        const Vec a{1.0, X[i][0], X[i][1]};   // row of A, with the column of ones
        for (std::size_t j = 0; j < p; ++j) {
            for (std::size_t k = 0; k < p; ++k) AtA[j][k] += a[j] * a[k];
            Aty[j] += a[j] * y[i];
        }
    }
    if (const auto theta = solve(AtA, Aty))
        std::cout << std::format("b = {:.4f}, w1 = {:.4f}, w2 = {:.4f}\n", (*theta)[0], (*theta)[1], (*theta)[2]);
}
```

```output
b = 3.0000, w1 = 2.0000, w2 = -1.0000
```

> **Note:** For large or badly conditioned problems, forming `AᵀA` squares the condition number and loses
> accuracy; serious libraries solve least squares with a QR decomposition instead. For a few well-scaled
> features, the normal equations are fine and much simpler.

## Gradient descent

The closed form needs solving a `(d+1) × (d+1)` system, which is fine for 10 features and hopeless for a
million (or for models that are not linear, which have no closed form at all). The general-purpose alternative
is **gradient descent**: start with any parameters, and repeatedly take a small step **downhill** on the loss.

"Downhill" is given by the slopes of the loss with respect to each parameter, its **gradient**. For the MSE of a
line, they are (module 3 derives these):

```
∂L/∂w = (2/n) Σ (ŷi - yi) xi
∂L/∂b = (2/n) Σ (ŷi - yi)
```

They make intuitive sense. `ŷi - yi` is the error on example `i`. If the predictions are too high on average,
`∂L/∂b > 0` and we should lower `b`. If they are too high especially where `xi` is large, `∂L/∂w > 0` and we should
lower the slope. The update moves each parameter **against** its slope, scaled by a small **learning rate** `η`:

```
w ← w - η ∂L/∂w
b ← b - η ∂L/∂b
```

Compute **both** gradients from the current parameters before updating either one (a "simultaneous" update);
updating `w` first and then computing `b`'s gradient with the new `w` is a different (and not the standard)
algorithm.

```cpp run
#include <format>
#include <iostream>
#include <vector>

int main() {
    const std::vector<double> x{1, 2, 3, 4, 5}, y{3.1, 4.9, 7.2, 8.8, 11.1};
    const double n = static_cast<double>(x.size()), lr = 0.05;
    double w = 0, b = 0;
    for (int step = 0; step <= 400; ++step) {
        double gw = 0, gb = 0, mse = 0;
        for (std::size_t i = 0; i < x.size(); ++i) {
            const double err = w * x[i] + b - y[i];
            gw += 2 * err * x[i] / n;
            gb += 2 * err / n;
            mse += err * err / n;
        }
        if (step % 100 == 0) std::cout << std::format("step {:3}: w = {:.4f}, b = {:.4f}, mse = {:.4f}\n", step, w, b, mse);
        w -= lr * gw;
        b -= lr * gb;
    }
}
```

```output
step   0: w = 0.0000, b = 0.0000, mse = 57.2220
step 100: w = 2.0133, b = 0.9658, mse = 0.0227
step 200: w = 1.9942, b = 1.0347, mse = 0.0214
step 300: w = 1.9908, b = 1.0472, mse = 0.0214
step 400: w = 1.9901, b = 1.0495, mse = 0.0214
```

The exact least-squares answer for this data is `w = 1.99`, `b = 1.05`, and gradient descent gets there. The
learning rate matters a lot: too small and it crawls, too large and the steps overshoot the bottom of the bowl
and **diverge** (try `lr = 0.1` here: the loss explodes). Unscaled features make it worse, because a single
learning rate then has to suit weights whose good step sizes differ by orders of magnitude. Module 3 studies
all of this in depth.

:::quiz
A least-squares line is fitted to points with `x̄ = 4` and `ȳ = 10`, and its slope is `w = 1.5`. What is its
intercept `b`?

- [ ] `10`
- [x] `4`
- [ ] `-4`
- [ ] It can't be determined without the data.

The least-squares line always passes through `(x̄, ȳ)`, so `b = ȳ - w x̄ = 10 - 1.5 * 4 = 4`.
:::

:::quiz
A model has `R² = 0` on the test set. What does that mean?

- [ ] Its predictions are all exactly zero.
- [x] Its squared error equals that of always predicting the mean of the test labels.
- [ ] It fits the test data perfectly.
- [ ] R² cannot be 0 for a linear model.

`R² = 1 - SS_res / SS_tot = 0` means `SS_res = SS_tot`: the model explains none of the variance beyond the mean
baseline.
:::

:::exercise Least-squares line {easy}
Fit a line `y = w x + b` by least squares using the closed-form formulas, and report its quality.

**Input:** `n` (`n >= 1`), then `n` lines `x y`.
**Output:** `w W b B r2 R`, each number with `std::format("{:.4f}")`. If all `x` values are equal, print
`undefined` instead. If all `y` values are equal (but the `x` values are not), the fit is perfect: print `R`
as `1.0000`. Print `0.0000` instead of `-0.0000`.

```cpp starter
#include <cmath>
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
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

std::string fixed4(double x) {
    std::string s = std::format("{:.4f}", x);
    return s == "-0.0000" ? "0.0000" : s;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<double> x(n), y(n);
    for (int i = 0; i < n; ++i) std::cin >> x[i] >> y[i];

    double mx = 0, my = 0;
    for (int i = 0; i < n; ++i) {
        mx += x[i];
        my += y[i];
    }
    mx /= n;
    my /= n;
    double sxy = 0, sxx = 0, syy = 0;
    for (int i = 0; i < n; ++i) {
        sxy += (x[i] - mx) * (y[i] - my);
        sxx += (x[i] - mx) * (x[i] - mx);
        syy += (y[i] - my) * (y[i] - my);
    }
    if (sxx == 0) {
        std::cout << "undefined\n";
        return 0;
    }
    const double w = sxy / sxx, b = my - w * mx;
    double ss_res = 0;
    for (int i = 0; i < n; ++i) ss_res += (y[i] - (w * x[i] + b)) * (y[i] - (w * x[i] + b));
    const double r2 = syy == 0 ? 1.0 : 1.0 - ss_res / syy;
    std::cout << "w " << fixed4(w) << " b " << fixed4(b) << " r2 " << fixed4(r2) << '\n';
}
```

```hint
Compute the means first, then the sums `Σ(x - x̄)(y - ȳ)`, `Σ(x - x̄)²` and `Σ(y - ȳ)²` in a second pass. `sxx`
is exactly 0 when every `x` is equal (each `x - x̄` is then exactly 0).
```

```stdin
5
1 3.1
2 4.9
3 7.2
4 8.8
5 11.1
```

```expected
w 1.9900 b 1.0500 r2 0.9973
```

```stdin
3
2 5
2 7
2 9
```

```expected
undefined
```

```stdin
4
-1 4
0 4
1 4
3 4
```

```expected hidden
w 0.0000 b 4.0000 r2 1.0000
```

```stdin
6
0 1
1 0
2 3
3 1
4 6
5 2
```

```expected hidden
w 0.6000 b 0.6667 r2 0.2759
```
:::

:::exercise Two-feature least squares {medium}
Fit `y = b + w1 x1 + w2 x2` by solving the normal equations `(AᵀA) θ = Aᵀy`, where each row of `A` is
`(1, x1, x2)` and `θ = (b, w1, w2)`.

Solve the 3×3 system with Gaussian elimination with partial pivoting: in each column choose the row (at or
below the diagonal) with the largest absolute value as the pivot. If that value is below `1e-9`, the system is
singular.

**Input:** `n`, then `n` lines `x1 x2 y`.
**Output:** `b B w1 W1 w2 W2` with each number in `std::format("{:.4f}")` (`0.0000` instead of `-0.0000`), then
`mse M` with the training MSE in the same format. If the system is singular, print `singular` only.

```cpp starter
#include <cmath>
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
#include <cmath>
#include <format>
#include <iostream>
#include <optional>
#include <string>
#include <utility>
#include <vector>

using Vec = std::vector<double>;
using Mat = std::vector<Vec>;

std::string fixed4(double x) {
    std::string s = std::format("{:.4f}", x);
    return s == "-0.0000" ? "0.0000" : s;
}

std::optional<Vec> solve(Mat M, Vec v) {
    const std::size_t n = v.size();
    for (std::size_t col = 0; col < n; ++col) {
        std::size_t pivot = col;
        for (std::size_t r = col + 1; r < n; ++r)
            if (std::abs(M[r][col]) > std::abs(M[pivot][col])) pivot = r;
        if (std::abs(M[pivot][col]) < 1e-9) return std::nullopt;
        std::swap(M[pivot], M[col]);
        std::swap(v[pivot], v[col]);
        for (std::size_t r = col + 1; r < n; ++r) {
            const double f = M[r][col] / M[col][col];
            for (std::size_t c = col; c < n; ++c) M[r][c] -= f * M[col][c];
            v[r] -= f * v[col];
        }
    }
    Vec x(n);
    for (std::size_t i = n; i-- > 0;) {
        double s = v[i];
        for (std::size_t c = i + 1; c < n; ++c) s -= M[i][c] * x[c];
        x[i] = s / M[i][i];
    }
    return x;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<Vec> rows(n, Vec(3));
    Vec y(n);
    for (int i = 0; i < n; ++i) {
        rows[i] = {1.0, 0.0, 0.0};
        std::cin >> rows[i][1] >> rows[i][2] >> y[i];
    }
    Mat AtA(3, Vec(3, 0.0));
    Vec Aty(3, 0.0);
    for (int i = 0; i < n; ++i)
        for (int j = 0; j < 3; ++j) {
            for (int k = 0; k < 3; ++k) AtA[j][k] += rows[i][j] * rows[i][k];
            Aty[j] += rows[i][j] * y[i];
        }
    const auto theta = solve(AtA, Aty);
    if (!theta) {
        std::cout << "singular\n";
        return 0;
    }
    double se = 0;
    for (int i = 0; i < n; ++i) {
        double pred = 0;
        for (int j = 0; j < 3; ++j) pred += (*theta)[j] * rows[i][j];
        se += (pred - y[i]) * (pred - y[i]);
    }
    std::cout << "b " << fixed4((*theta)[0]) << " w1 " << fixed4((*theta)[1]) << " w2 " << fixed4((*theta)[2]) << '\n'
              << "mse " << fixed4(se / n) << '\n';
}
```

```hint
Entry `(j, k)` of `AᵀA` is the sum over examples of `a_j * a_k`, where `a = (1, x1, x2)` is the example's row;
entry `j` of `Aᵀy` is the sum of `a_j * y`.
```

```hint
In the elimination, after swapping the pivot row up, subtract `f = M[r][col] / M[col][col]` times the pivot row
from every row `r` below it (and the same multiple of `v[col]` from `v[r]`). Then back-substitute from the last
row up.
```

```stdin
5
1 0 5
2 1 6
0 3 0
4 2 9
3 3 6
```

```expected
b 3.0000 w1 2.0000 w2 -1.0000
mse 0.0000
```

```stdin
6
1 1 3.2
2 0 4.1
0 2 1.9
3 1 6.8
1 3 3.1
2 2 5.2
```

```expected
b 1.1000 w1 1.7208 w2 0.2458
mse 0.1051
```

```stdin
4
1 2 3
2 4 5
3 6 7
4 8 10
```

```expected hidden
singular
```

```stdin
3
0 0 1
1 0 3
0 1 -1
```

```expected hidden
b 1.0000 w1 2.0000 w2 -2.0000
mse 0.0000
```
:::

:::exercise Gradient descent for a line {medium}
Train `y = w x + b` with batch gradient descent on the MSE, starting from `w = b = 0`.

Each step computes both gradients from the current parameters,
`gw = (2/n) Σ (w xi + b - yi) xi` and `gb = (2/n) Σ (w xi + b - yi)`, then updates `w -= lr * gw` and `b -= lr * gb`.

**Input:** `n lr steps every`, then `n` lines `x y`.
**Output:** for every step number `t = 0, every, 2*every, ...` up to `steps` (inclusive), the parameters **after**
`t` updates and their MSE: `t: w=W b=B mse=M`, with the numbers in `std::format("{:.4f}")`. If the MSE ever
exceeds `1e12`, print `diverged at step t` (the first `t` whose parameters have such an MSE) and stop.

```cpp starter
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n, steps, every;
    double lr;
    std::cin >> n >> lr >> steps >> every;
}
```

```cpp solution
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n, steps, every;
    double lr;
    std::cin >> n >> lr >> steps >> every;
    std::vector<double> x(n), y(n);
    for (int i = 0; i < n; ++i) std::cin >> x[i] >> y[i];

    double w = 0, b = 0;
    for (int t = 0; t <= steps; ++t) {
        double gw = 0, gb = 0, mse = 0;
        for (int i = 0; i < n; ++i) {
            const double err = w * x[i] + b - y[i];
            gw += 2 * err * x[i] / n;
            gb += 2 * err / n;
            mse += err * err / n;
        }
        if (mse > 1e12) {
            std::cout << "diverged at step " << t << '\n';
            return 0;
        }
        if (t % every == 0) std::cout << std::format("{}: w={:.4f} b={:.4f} mse={:.4f}\n", t, w, b, mse);
        w -= lr * gw;
        b -= lr * gb;
    }
}
```

```hint
At each step, first compute the errors, both gradients **and** the MSE of the current parameters (one loop),
then print if needed, then update. The MSE you print belongs to the parameters you print.
```

```stdin
5 0.05 400 100
1 3.1
2 4.9
3 7.2
4 8.8
5 11.1
```

```expected
0: w=0.0000 b=0.0000 mse=57.2220
100: w=2.0133 b=0.9658 mse=0.0227
200: w=1.9942 b=1.0347 mse=0.0214
300: w=1.9908 b=1.0472 mse=0.0214
400: w=1.9901 b=1.0495 mse=0.0214
```

```stdin
5 0.1 400 100
1 3.1
2 4.9
3 7.2
4 8.8
5 11.1
```

```expected
0: w=0.0000 b=0.0000 mse=57.2220
diverged at step 38
```

```stdin
3 0.5 30 10
0 1
0.5 2
1 3
```

```expected hidden
0: w=0.0000 b=0.0000 mse=4.6667
10: w=1.7321 b=1.1539 mse=0.0124
20: w=1.9331 b=1.0385 mse=0.0008
30: w=1.9833 b=1.0096 mse=0.0000
```

```stdin
1 0.25 4 1
2 4
```

```expected hidden
0: w=0.0000 b=0.0000 mse=16.0000
1: w=4.0000 b=2.0000 mse=36.0000
2: w=-2.0000 b=-1.0000 mse=81.0000
3: w=7.0000 b=3.5000 mse=182.2500
4: w=-6.5000 b=-3.2500 mse=410.0625
```
:::
