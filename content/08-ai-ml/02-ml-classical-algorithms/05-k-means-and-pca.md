---
title: k-Means Clustering and PCA
summary: Two unsupervised workhorses - k-means (Lloyd's algorithm, exact tie rules, empty clusters, k-means++ seeding with the track's PRNG) and principal component analysis (variance, covariance matrices, eigenvectors, and power iteration).
---

## Learning without labels

In unsupervised learning there is no `y`: only the feature vectors. The goal is to discover **structure**. Two
kinds of structure matter most:

- **groups** of similar examples: **clustering** (customer segments, topics, colours in an image);
- **directions** along which the data varies most: **dimensionality reduction** (compressing 100 correlated
  features into 3 that keep most of the information, or projecting data to 2D to look at it).

k-means and PCA are the classic method for each, and both are small enough to implement in an afternoon.

## k-means

k-means splits the data into `k` clusters, each represented by its **centroid** (the mean of its points). It looks
for centroids that make the **inertia** small, the total squared distance from each point to the centroid of its
cluster:

```
inertia = Σ over points i of ‖xi - c(cluster of i)‖²
```

Finding the best clustering exactly is computationally hard, but **Lloyd's algorithm** finds a good one by
alternating two easy steps:

1. **Assignment.** Put each point in the cluster of its **nearest** centroid.
2. **Update.** Move each centroid to the **mean** of the points assigned to it.

Each step can only lower the inertia (or leave it unchanged): assignment picks the closest centroid for each point,
and the mean is the point that minimizes the sum of squared distances (the same fact as "the mean is the best
constant prediction under MSE" from module 1). The inertia can't decrease forever with finitely many possible
assignments, so the algorithm **converges**: eventually an assignment step changes nothing. It converges to a
**local** minimum, though, which depends on the starting centroids.

### The exact rules used in this track

- Distances are **squared** Euclidean distances.
- A point equidistant from several centroids goes to the one with the **lowest index**.
- A cluster that receives no points (an **empty cluster**) keeps its old centroid.
- One **iteration** is an assignment step followed by an update step. The algorithm stops after the first
  iteration whose assignment step changes **no** point's cluster (the very first assignment always counts as a
  change), or after a maximum number of iterations. The reported iteration count includes that final, unchanged
  iteration.

### Seeding: k-means++

Bad starting centroids (say, two of them inside the same natural group) lead to bad local minima. **k-means++**
chooses starting centroids that are spread out, at random but with a bias toward points far from the centroids
already chosen. With the track's `Rng` (module 1, lesson 3), exactly:

1. The first centroid is the point with index `rng.below(n)`.
2. For each next centroid: compute `D(i)`, the squared distance from point `i` to the **nearest** centroid chosen
   so far, and `total = Σ D(i)`. Draw `r = rng.uniform() * total`, and choose the **smallest** index `i` whose
   running sum `D(0) + D(1) + ... + D(i)` is **greater than** `r`.

Step 2 picks each point with probability proportional to `D(i)`: a point already chosen has `D = 0` and is never
picked again, and far-away points are likely. With integer coordinates every `D(i)` is an exact integer, so the
running sums are exact and the choice is perfectly reproducible.

Here is k-means++ seeding followed by Lloyd's algorithm with the stopping rule above:

```cpp run
#include <algorithm>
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
    std::uint64_t below(std::uint64_t n) { return next() % n; }
};

using Point = std::vector<double>;

double sqdist(const Point& a, const Point& b) {
    double s = 0;
    for (std::size_t j = 0; j < a.size(); ++j) s += (a[j] - b[j]) * (a[j] - b[j]);
    return s;
}

std::vector<Point> kmeans_pp(const std::vector<Point>& X, std::size_t k, Rng& rng) {
    std::vector<Point> centroids{X[rng.below(X.size())]};
    while (centroids.size() < k) {
        std::vector<double> D(X.size());
        double total = 0;
        for (std::size_t i = 0; i < X.size(); ++i) {
            D[i] = sqdist(X[i], centroids[0]);
            for (const auto& c : centroids) D[i] = std::min(D[i], sqdist(X[i], c));
            total += D[i];
        }
        const double r = rng.uniform() * total;
        double running = 0;
        std::size_t pick = 0;
        for (std::size_t i = 0; i < X.size(); ++i) {
            running += D[i];
            if (running > r) {
                pick = i;
                break;
            }
        }
        centroids.push_back(X[pick]);
    }
    return centroids;
}

int main() {
    const std::vector<Point> X{{1, 1}, {2, 1}, {1, 2}, {8, 8}, {9, 8}, {8, 9}, {1, 9}, {2, 8}, {9, 1}};
    Rng rng(5);
    std::vector<Point> c = kmeans_pp(X, 3, rng);
    for (const auto& p : c) std::cout << std::format("start ({}, {})\n", p[0], p[1]);

    std::vector<std::size_t> assign(X.size(), SIZE_MAX);   // SIZE_MAX: "not assigned yet"
    for (int iter = 1; iter <= 100; ++iter) {
        bool changed = false;
        for (std::size_t i = 0; i < X.size(); ++i) {
            std::size_t best = 0;
            for (std::size_t j = 1; j < c.size(); ++j)
                if (sqdist(X[i], c[j]) < sqdist(X[i], c[best])) best = j;
            changed |= best != assign[i];
            assign[i] = best;
        }
        for (std::size_t j = 0; j < c.size(); ++j) {
            Point sum(2, 0.0);
            int count = 0;
            for (std::size_t i = 0; i < X.size(); ++i)
                if (assign[i] == j) {
                    sum[0] += X[i][0];
                    sum[1] += X[i][1];
                    ++count;
                }
            if (count) c[j] = {sum[0] / count, sum[1] / count};   // empty cluster: keep the centroid
        }
        if (!changed) {
            std::cout << "converged after " << iter << " iterations\n";
            break;
        }
    }
    for (const auto& p : c) std::cout << std::format("centroid ({:.3f}, {:.3f})\n", p[0], p[1]);
}
```

```output
start (9, 1)
start (1, 9)
start (2, 1)
converged after 3 iterations
centroid (8.500, 6.500)
centroid (1.500, 8.500)
centroid (1.333, 1.333)
```

> **Note:** k-means only finds round, similarly sized blobs, because it measures squared Euclidean distance to a
> single center. It needs scaled features, a choice of `k` (plot the inertia against `k` and look for an
> "elbow" where adding clusters stops helping much) and, in practice, several runs from different seeds, keeping
> the one with the lowest inertia.

## Principal component analysis

Suppose every example has `d` features that are strongly correlated: height in cm and height in inches, or 30
pixel intensities from one smooth patch of an image. Much of the data's variation then happens along a few
directions. **PCA** finds those directions, the **principal components**, in order of how much the data varies along
each one.

### Variance along a direction

**Center** the data first: subtract each feature's mean, so the data cloud sits around the origin. For a unit vector
`v` (length 1), the **projection** `xi · v` is the coordinate of point `i` along the direction `v`, and the variance of
these coordinates measures how spread out the data is along `v`. The first principal component is the direction
`v` that **maximizes** this variance.

### The covariance matrix

The variance along every direction is captured by one `d × d` matrix, the **covariance matrix** of the centered data
`Xc` (`n × d`):

```
C = (1/n) Xcᵀ Xc          C[j][k] = (1/n) Σ over i of xc_ij · xc_ik
```

The diagonal holds each feature's variance, and `C[j][k]` is the **covariance** of features `j` and `k`: positive when
they tend to be above their means together, negative when one tends to be high when the other is low. The variance
along a unit vector `v` is `vᵀ C v`. (We divide by `n`, as for standardization; statistics texts often use `n - 1`,
which scales every variance by the same factor and doesn't change the directions.)

### Eigenvectors

A vector `v` is an **eigenvector** of `C` with **eigenvalue** `λ` if multiplying by `C` only stretches it, without
turning it:

```
C v = λ v
```

The fact PCA rests on: the direction of maximum variance is the eigenvector of `C` with the **largest** eigenvalue,
and that eigenvalue **is** the variance along it. The second principal component is the eigenvector with the second
largest eigenvalue (it is perpendicular to the first), and so on. The eigenvalues add up to the total variance (the
sum of the diagonal of `C`, its **trace**), so `λ1 / trace(C)` is the **fraction of the variance explained** by the
first component.

### Power iteration

How do we find the top eigenvector without a linear algebra library? Start with almost any vector and keep
multiplying it by `C`, rescaling to length 1 each time:

```
v ← C v / ‖C v‖
```

Why does this work? Write the starting vector as a mix of eigenvectors. Each multiplication by `C` scales the part
along eigenvector `k` by `λk`, so after `t` steps that part is scaled by `λk^t`. The part along the top eigenvector
grows fastest and soon dominates; the others shrink relative to it like `(λ2 / λ1)^t`. Convergence is fast when `λ1` is
clearly larger than `λ2`, and slow when they are close. (It fails only if the starting vector has no part at all
along the top eigenvector, which practically never happens; this track starts from `(1, 1, ..., 1) / sqrt(d)`.)

When `v` has converged, the eigenvalue is the variance along it: `λ = vᵀ C v`. An eigenvector's **sign** is arbitrary
(`-v` is just as good), so to get reproducible output we flip `v` if needed so that its component with the largest
absolute value is positive.

For the second component, remove the first one from the matrix (**deflation**: `C ← C - λ1 v1 v1ᵀ`) and run power
iteration again. The challenges do exactly that.

:::quiz
k-means with `k = 2` is at a state where an assignment step changes no point's cluster. What happens if you keep
iterating?

- [ ] The centroids keep drifting slowly toward the global optimum.
- [x] Nothing changes: the update step recomputes the same means, and the assignment stays the same forever.
- [ ] The inertia increases.
- [ ] One cluster eventually becomes empty.

If no assignment changes, the update step recomputes the means of the same groups, which are the current
centroids. The algorithm has reached a fixed point (a local minimum).
:::

:::quiz
Power iteration is run on a covariance matrix with eigenvalues `10` and `9.9`. What do you expect?

- [ ] It converges very quickly because both eigenvalues are large.
- [x] It converges slowly, because the ratio `9.9 / 10` is close to 1.
- [ ] It never converges.
- [ ] It converges to the second eigenvector.

The unwanted part shrinks like `(λ2 / λ1)^t = 0.99^t`: after 100 steps it is still about 37% of its relative size.
With eigenvalues `10` and `1` it would be `0.1^t`, negligible after a handful of steps.
:::

:::exercise Nearest centroid {easy}
Perform one k-means assignment step: put every point in the cluster of its nearest centroid by squared Euclidean
distance, with ties going to the **lowest** centroid index. Points and centroids have integer coordinates.

**Input:** `n k d`, then `n` points and `k` centroids, each as `d` integers.
**Output:** a line with the `n` cluster indices separated by spaces, then `sizes ...` with the number of points in
each cluster, then `inertia I` (the total squared distance of the points to their assigned centroids, an integer).

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n, k, d;
    std::cin >> n >> k >> d;
}
```

```cpp solution
#include <iostream>
#include <vector>

using Point = std::vector<long long>;

long long sqdist(const Point& a, const Point& b) {
    long long s = 0;
    for (std::size_t j = 0; j < a.size(); ++j) s += (a[j] - b[j]) * (a[j] - b[j]);
    return s;
}

int main() {
    int n, k, d;
    std::cin >> n >> k >> d;
    std::vector<Point> X(n, Point(d)), C(k, Point(d));
    for (auto& p : X)
        for (auto& v : p) std::cin >> v;
    for (auto& c : C)
        for (auto& v : c) std::cin >> v;

    std::vector<int> sizes(k, 0);
    long long inertia = 0;
    for (int i = 0; i < n; ++i) {
        int best = 0;
        for (int j = 1; j < k; ++j)
            if (sqdist(X[i], C[j]) < sqdist(X[i], C[best])) best = j;
        ++sizes[best];
        inertia += sqdist(X[i], C[best]);
        std::cout << (i ? " " : "") << best;
    }
    std::cout << "\nsizes";
    for (int s : sizes) std::cout << ' ' << s;
    std::cout << "\ninertia " << inertia << '\n';
}
```

```hint
Start with `best = 0` and replace it only when a centroid is **strictly** closer: that keeps the lowest index on
ties.
```

```stdin
5 2 2
0 0
1 1
9 9
10 8
5 5
0 1
9 8
```

```expected
0 0 1 1 1
sizes 2 3
inertia 29
```

```stdin
3 3 1
0
5
10
5
5
0
```

```expected
2 0 0
sizes 2 0 1
inertia 25
```

```stdin
4 2 3
1 2 3
-1 -2 -3
0 0 0
2 2 2
1 1 1
-1 -1 -1
```

```expected hidden
0 1 0 0
sizes 3 1
inertia 16
```
:::

:::exercise Lloyd's algorithm {medium}
Run k-means to convergence, using the **first `k` points** as the initial centroids.

Follow the lesson's rules exactly: squared Euclidean distances; ties go to the lowest centroid index; an empty
cluster keeps its centroid; stop after the first iteration (assignment + update) whose assignment changes no point's
cluster, counting that iteration; never run more than 100 iterations.

**Input:** `n k d` (`k <= n`), then `n` points of `d` numbers.
**Output:** `iterations T`, then one line per cluster: `cluster j: size S centroid c1 c2 ...` with the centroid
coordinates in `std::format("{:.3f}")`, then `inertia I` with `std::format("{:.3f}")` (computed from the final
centroids and assignment).

```cpp starter
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n, k, d;
    std::cin >> n >> k >> d;
}
```

```cpp solution
#include <cstdint>
#include <format>
#include <iostream>
#include <vector>

using Point = std::vector<double>;

double sqdist(const Point& a, const Point& b) {
    double s = 0;
    for (std::size_t j = 0; j < a.size(); ++j) s += (a[j] - b[j]) * (a[j] - b[j]);
    return s;
}

int main() {
    int n, k, d;
    std::cin >> n >> k >> d;
    std::vector<Point> X(n, Point(d));
    for (auto& p : X)
        for (double& v : p) std::cin >> v;
    std::vector<Point> C(X.begin(), X.begin() + k);

    std::vector<int> assign(n, -1), sizes(k, 0);
    int iterations = 0;
    for (int iter = 1; iter <= 100; ++iter) {
        iterations = iter;
        bool changed = false;
        for (int i = 0; i < n; ++i) {
            int best = 0;
            for (int j = 1; j < k; ++j)
                if (sqdist(X[i], C[j]) < sqdist(X[i], C[best])) best = j;
            if (best != assign[i]) changed = true;
            assign[i] = best;
        }
        std::vector<Point> sum(k, Point(d, 0.0));
        sizes.assign(k, 0);
        for (int i = 0; i < n; ++i) {
            for (int t = 0; t < d; ++t) sum[assign[i]][t] += X[i][t];
            ++sizes[assign[i]];
        }
        for (int j = 0; j < k; ++j)
            if (sizes[j])
                for (int t = 0; t < d; ++t) C[j][t] = sum[j][t] / sizes[j];
        if (!changed) break;
    }

    std::cout << "iterations " << iterations << '\n';
    double inertia = 0;
    for (int i = 0; i < n; ++i) inertia += sqdist(X[i], C[assign[i]]);
    for (int j = 0; j < k; ++j) {
        std::cout << "cluster " << j << ": size " << sizes[j] << " centroid";
        for (double v : C[j]) std::cout << std::format(" {:.3f}", v);
        std::cout << '\n';
    }
    std::cout << std::format("inertia {:.3f}\n", inertia);
}
```

```hint
Keep the previous assignment in a vector initialized to `-1`, so the first assignment always counts as a change.
After each assignment step, recompute every centroid as the mean of its points (skipping empty clusters).
```

```hint
When nothing changed, the update step recomputes the same centroids, so the final centroids and the final
assignment belong together.
```

```stdin
8 2 2
1 1
9 8
2 1
1 2
8 8
9 9
8 9
2 2
```

```expected
iterations 2
cluster 0: size 4 centroid 1.500 1.500
cluster 1: size 4 centroid 8.500 8.500
inertia 4.000
```

```stdin
6 3 1
0
1
2
10
11
30
```

```expected
iterations 3
cluster 0: size 1 centroid 0.000
cluster 1: size 2 centroid 1.500
cluster 2: size 3 centroid 17.000
inertia 254.500
```

```stdin
7 2 2
0 0
0 1
10 0
10 1
5 9
0 2
10 2
```

```expected hidden
iterations 4
cluster 0: size 6 centroid 5.000 1.000
cluster 1: size 1 centroid 5.000 9.000
inertia 154.000
```

```stdin
4 2 1
3
3
7
8
```

```expected hidden
iterations 3
cluster 0: size 2 centroid 7.500
cluster 1: size 2 centroid 3.000
inertia 0.500
```
:::

:::exercise Top principal component {medium}
Find the first principal component of a dataset with power iteration.

1. Center the data: subtract each feature's mean.
2. Compute the covariance matrix `C[j][k] = (1/n) Σ_i xc_ij xc_ik`.
3. Start from `v = (1, 1, ..., 1) / sqrt(d)` and repeat `iters` times: `w = C v`, `v = w / ‖w‖`.
4. Compute `λ = vᵀ C v`. Flip the sign of `v` if needed so that its component with the largest absolute value is
   positive (the first such component, if several tie).

**Input:** `n d iters`, then `n` rows of `d` numbers. The data is never constant (`C` is not all zeros).
**Output:** `lambda L`, `explained R` (`λ / trace(C)`), `v v1 v2 ...`, then the projection `(xi - mean) · v` of each
example, one per line. Every number with `std::format("{:.4f}")`; print `0.0000` instead of `-0.0000`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n, d, iters;
    std::cin >> n >> d >> iters;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

using Vec = std::vector<double>;

std::string fixed4(double x) {
    std::string s = std::format("{:.4f}", x);
    return s == "-0.0000" ? "0.0000" : s;
}

Vec matvec(const std::vector<Vec>& M, const Vec& v) {
    Vec out(v.size(), 0.0);
    for (std::size_t j = 0; j < v.size(); ++j)
        for (std::size_t k = 0; k < v.size(); ++k) out[j] += M[j][k] * v[k];
    return out;
}

int main() {
    int n, d, iters;
    std::cin >> n >> d >> iters;
    std::vector<Vec> X(n, Vec(d));
    for (auto& row : X)
        for (double& v : row) std::cin >> v;

    Vec mean(d, 0.0);
    for (const auto& row : X)
        for (int j = 0; j < d; ++j) mean[j] += row[j] / n;
    for (auto& row : X)
        for (int j = 0; j < d; ++j) row[j] -= mean[j];
    std::vector<Vec> C(d, Vec(d, 0.0));
    for (const auto& row : X)
        for (int j = 0; j < d; ++j)
            for (int k = 0; k < d; ++k) C[j][k] += row[j] * row[k] / n;

    Vec v(d, 1.0 / std::sqrt(static_cast<double>(d)));
    for (int t = 0; t < iters; ++t) {
        Vec w = matvec(C, v);
        double norm = 0;
        for (double x : w) norm += x * x;
        norm = std::sqrt(norm);
        for (int j = 0; j < d; ++j) v[j] = w[j] / norm;
    }
    const Vec Cv = matvec(C, v);
    double lambda = 0, trace = 0;
    for (int j = 0; j < d; ++j) {
        lambda += v[j] * Cv[j];
        trace += C[j][j];
    }
    int big = 0;
    for (int j = 1; j < d; ++j)
        if (std::abs(v[j]) > std::abs(v[big])) big = j;
    if (v[big] < 0)
        for (double& x : v) x = -x;

    std::cout << "lambda " << fixed4(lambda) << "\nexplained " << fixed4(lambda / trace) << "\nv";
    for (double x : v) std::cout << ' ' << fixed4(x);
    std::cout << '\n';
    for (const auto& row : X) {
        double z = 0;
        for (int j = 0; j < d; ++j) z += row[j] * v[j];
        std::cout << fixed4(z) << '\n';
    }
}
```

```hint
Write a `matvec(C, v)` helper; the power iteration loop is then three lines: multiply, compute the norm, divide.
```

```hint
Compute the eigenvalue as `vᵀ C v` **after** the iterations, and flip the sign of `v` before printing both `v` and
the projections (flipping doesn't change `λ`).
```

```stdin
5 2 100
2 1
4 3
6 4
8 7
10 8
```

```expected
lambda 14.5520
explained 0.9940
v 0.7396 0.6730
-5.3814
-2.5561
-0.4038
3.0945
5.2468
```

```stdin
4 3 200
1 0 5
-1 0 5
3 1 5
-3 -1 5
```

```expected
lambda 5.4542
explained 0.9917
v 0.9571 0.2898 0.0000
0.9571
-0.9571
3.1611
-3.1611
```

```stdin
3 2 100
0 5
0 1
0 3
```

```expected hidden
lambda 2.6667
explained 1.0000
v 0.0000 1.0000
2.0000
-2.0000
0.0000
```

```stdin
6 2 300
1 -1
2 -2.5
3 -2.5
4 -4.5
5 -5
6 -6.5
```

```expected hidden
lambda 6.2451
explained 0.9904
v -0.6796 0.7336
3.6552
1.8752
1.1957
-0.9511
-1.9975
-3.7775
```
:::
