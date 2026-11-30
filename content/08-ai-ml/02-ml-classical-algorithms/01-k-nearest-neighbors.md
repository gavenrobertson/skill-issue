---
title: k-Nearest Neighbors
summary: The simplest learner - predict from the most similar training examples. Distance metrics, why squared distances, exact tie-breaking rules, classification and regression, choosing k, and finding the k nearest efficiently with partial sorting.
---

## Learning by looking things up

The **k-nearest neighbors** algorithm (kNN) is built on one assumption: *similar inputs have similar
outputs*. To predict the label of a new example (a **query**):

1. compute its distance to every training example;
2. take the `k` closest ones, its **neighbors**;
3. for classification, predict the most common label among them (a **majority vote**); for regression,
   predict the average of their labels.

There is no training step at all: the "model" is the training set itself. That makes kNN a **lazy** learner:
fitting is free, prediction is expensive (it looks at every training example). It is still a strong baseline,
the core idea behind recommendation ("customers similar to you bought..."), and the way modern vector
databases search embeddings, which you will meet later in the track.

## Distance metrics

"Closest" needs a distance. For feature vectors `a` and `b` of length `d`:

| Metric | Formula | Notes |
| --- | --- | --- |
| Euclidean (L2) | `sqrt(Σ (ai - bi)²)` | the default; straight-line distance |
| Manhattan (L1) | `Σ |ai - bi|` | less dominated by one large coordinate difference |
| Chebyshev (L∞) | `max |ai - bi|` | only the largest difference counts |
| cosine distance | `1 - (a · b) / (‖a‖ ‖b‖)` | compares directions, ignores lengths: for text and embeddings |

Two practical points matter more than the choice of metric:

- **Scale your features.** Distances add up coordinate differences, so a feature measured in thousands
  drowns out one measured in units. Standardize (module 1) before using kNN, fitting the statistics on
  the training data.
- **Compare squared distances.** `sqrt` is increasing, so the neighbors by Euclidean distance are exactly the
  neighbors by **squared** Euclidean distance. Skipping the square root saves time, and for integer features
  the squared distance is an exact integer: no rounding can ever make two equal distances compare unequal.

## Tie-breaking, stated exactly

Two kinds of ties occur all the time with small or integer data, and a program's answer depends on how it
resolves them. This track uses these rules, and every kNN exercise states them again:

1. **Distance ties.** Order the training examples by `(distance, index)`: among examples at equal distance,
   the one that comes **first in the training data** is nearer. So "the `k` nearest" is always a well-defined
   set.
2. **Vote ties.** If several labels have the same (highest) number of votes among the `k` neighbors, predict
   the **smallest** label.

Other libraries use other rules (some pick the label of the closest neighbor among the tied labels, some pick
at random). None is "right"; what matters is that the rule is fixed, so results are reproducible.

## Finding the k nearest efficiently

Sorting all `n` distances costs `O(n log n)` per query, but we only need the `k` smallest. The standard
library has two tools for exactly this:

- `std::partial_sort(first, middle, last, cmp)` puts the `k = middle - first` smallest elements, **sorted**, at
  the front: `O(n log k)`;
- `std::nth_element(first, nth, last, cmp)` only guarantees that the element at `nth` is the one that would be
  there after sorting, with smaller ones before it in no particular order: `O(n)` on average.

Because our comparison is on `(distance, index)` pairs, which are all distinct, both give exactly the same
neighbor set.

```cpp run
#include <algorithm>
#include <format>
#include <iostream>
#include <map>
#include <utility>
#include <vector>

struct Example {
    std::vector<long long> x;   // integer features: squared distances are exact
    int label;
};

long long squared_distance(const std::vector<long long>& a, const std::vector<long long>& b) {
    long long s = 0;
    for (std::size_t i = 0; i < a.size(); ++i) s += (a[i] - b[i]) * (a[i] - b[i]);
    return s;
}

int knn_classify(const std::vector<Example>& train, const std::vector<long long>& q, std::size_t k) {
    std::vector<std::pair<long long, std::size_t>> d;   // (squared distance, index)
    for (std::size_t i = 0; i < train.size(); ++i) d.push_back({squared_distance(train[i].x, q), i});
    k = std::min(k, d.size());
    std::partial_sort(d.begin(), d.begin() + static_cast<std::ptrdiff_t>(k), d.end());   // pairs compare lexicographically

    std::map<int, int> votes;   // ordered by label
    for (std::size_t i = 0; i < k; ++i) ++votes[train[d[i].second].label];
    int best = votes.begin()->first;
    for (const auto& [label, count] : votes)
        if (count > votes[best]) best = label;   // strictly greater: smallest label wins ties
    return best;
}

int main() {
    // (sweetness, crunchiness) -> 0 = vegetable, 1 = fruit, 2 = protein
    const std::vector<Example> train{{{10, 9}, 1}, {{1, 4}, 0}, {{10, 1}, 2}, {{7, 10}, 1}, {{3, 10}, 0},
                                     {{1, 1}, 2}, {{3, 8}, 0}, {{8, 6}, 1}, {{2, 3}, 2}};
    const std::vector<std::vector<long long>> queries{{6, 4}, {6, 8}, {3, 3}};
    for (const auto& q : queries)
        for (std::size_t k : {1, 3, 5})
            std::cout << std::format("query ({}, {}) k={}: class {}\n", q[0], q[1], k, knn_classify(train, q, k));
}
```

```output
query (6, 4) k=1: class 1
query (6, 4) k=3: class 0
query (6, 4) k=5: class 0
query (6, 8) k=1: class 1
query (6, 8) k=3: class 1
query (6, 8) k=5: class 1
query (3, 3) k=1: class 2
query (3, 3) k=3: class 2
query (3, 3) k=5: class 0
```

`std::pair` compares lexicographically (first by distance, then by index), so sorting the pairs implements
the distance tie rule for free. The `std::map` iterates labels in increasing order, and replacing the current
best only on a **strictly** greater count implements the vote tie rule.

## Choosing k

`k` is a hyperparameter, and it controls the classic trade-off:

- **`k = 1`** follows every quirk of the training data: one mislabeled example creates a small island of wrong
  predictions around it. Training accuracy is perfect (each training point is its own nearest neighbor), which
  tells you nothing. This is overfitting.
- **Large `k`** averages over a big neighborhood and smooths the decision boundary; at `k = n` every query gets
  the majority class. This is underfitting.

Choose `k` on validation data (or by cross-validation): try several values and keep the best. For two
classes, odd `k` avoids vote ties. The challenges of this module do this with **leave-one-out**
cross-validation, where every training example is classified by all the others.

## kNN regression

For a numeric label, predict the mean of the `k` neighbors' labels. A common refinement is **distance
weighting**: each neighbor's vote (or value) counts with weight `1 / distance`, so nearer neighbors matter
more (with special handling when a distance is 0).

## The curse of dimensionality

kNN works well with a handful of features and breaks down with hundreds. In high dimensions, distances become
almost **all equal**: for random points in a 1000-dimensional cube, the nearest and the farthest neighbor are
nearly the same distance away, so "nearest" carries little information. Real high-dimensional data (images,
text) is not uniformly random, which is why kNN on **learned** low-dimensional embeddings works, but on raw
pixels it is poor.

:::quiz
A kNN classifier uses squared Euclidean distance instead of Euclidean distance. What changes?

- [ ] The neighbors found can differ, because squaring changes distances' order.
- [x] Nothing about the predictions; only the work (no square roots) changes.
- [ ] It becomes the Manhattan distance.
- [ ] Ties become impossible.

Squaring is strictly increasing for non-negative numbers, so it preserves the order of distances (and which
ones are equal). The `k` nearest neighbors are the same set.
:::

:::quiz
With the rules in this lesson (`k = 3`), a query's neighbors, from nearest to farthest, have labels `2`, `0`,
`1`. What is the prediction?

- [x] `0`
- [ ] `2`, the label of the nearest neighbor
- [ ] `1`
- [ ] It is undefined.

Each label has one vote, so all three are tied, and the rule picks the **smallest** label, `0`. (A "nearest
neighbor wins" rule would have picked `2`: tie rules really change answers.)
:::

:::exercise Distance metrics {easy}
Read two points and print their distance under several metrics, each on its own line, in this order:
squared Euclidean, Euclidean, Manhattan, Chebyshev, cosine distance (`1 -` cosine similarity). Print every
value with `std::format("{:.4f}")`.

**Input:** `d`, then the `d` coordinates of `a`, then the `d` coordinates of `b`. Neither point is the origin.
**Output:** five lines `sqeuclidean X`, `euclidean X`, `manhattan X`, `chebyshev X`, `cosine X`. Print
`0.0000` instead of `-0.0000`.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t d;
    std::cin >> d;
    std::vector<double> a(d), b(d);
    for (double& v : a) std::cin >> v;
    for (double& v : b) std::cin >> v;
}
```

```cpp solution
#include <algorithm>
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
    std::size_t d;
    std::cin >> d;
    std::vector<double> a(d), b(d);
    for (double& v : a) std::cin >> v;
    for (double& v : b) std::cin >> v;

    double sq = 0, l1 = 0, linf = 0, ab = 0, aa = 0, bb = 0;
    for (std::size_t i = 0; i < d; ++i) {
        const double diff = a[i] - b[i];
        sq += diff * diff;
        l1 += std::abs(diff);
        linf = std::max(linf, std::abs(diff));
        ab += a[i] * b[i];
        aa += a[i] * a[i];
        bb += b[i] * b[i];
    }
    std::cout << "sqeuclidean " << fixed4(sq) << "\neuclidean " << fixed4(std::sqrt(sq)) << "\nmanhattan "
              << fixed4(l1) << "\nchebyshev " << fixed4(linf) << "\ncosine "
              << fixed4(1.0 - ab / (std::sqrt(aa) * std::sqrt(bb))) << '\n';
}
```

```hint
One loop can accumulate everything: the squared differences, the absolute differences, the largest absolute
difference, and the three dot products `a·b`, `a·a`, `b·b` for the cosine.
```

```stdin
2
1 2
4 6
```

```expected
sqeuclidean 25.0000
euclidean 5.0000
manhattan 7.0000
chebyshev 4.0000
cosine 0.0077
```

```stdin
3
1 0 0
0 0 5
```

```expected hidden
sqeuclidean 26.0000
euclidean 5.0990
manhattan 6.0000
chebyshev 5.0000
cosine 1.0000
```

```stdin
2
2 4
1 2
```

```expected hidden
sqeuclidean 5.0000
euclidean 2.2361
manhattan 3.0000
chebyshev 2.0000
cosine 0.0000
```
:::

:::exercise k-nearest neighbor classifier {medium}
Implement the kNN classifier with this lesson's exact rules:

- distance = squared Euclidean distance (features are integers, so compute it exactly in `long long`);
- among training examples at equal distance, the one with the **smaller index** is nearer;
- if several labels tie for the most votes among the `k` nearest, predict the **smallest** label;
- if `k` exceeds the number of training examples, use all of them.

**Input:** `n d k`, then `n` training lines with `d` integer features followed by an integer label; then `q`,
then `q` query lines of `d` integer features.
**Output:** one predicted label per query, one per line.

```cpp starter
#include <algorithm>
#include <iostream>
#include <map>
#include <utility>
#include <vector>

int main() {
    std::size_t n, d, k;
    std::cin >> n >> d >> k;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <utility>
#include <vector>

int main() {
    std::size_t n, d, k;
    std::cin >> n >> d >> k;
    std::vector<std::vector<long long>> X(n, std::vector<long long>(d));
    std::vector<int> y(n);
    for (std::size_t i = 0; i < n; ++i) {
        for (auto& v : X[i]) std::cin >> v;
        std::cin >> y[i];
    }
    k = std::min(k, n);

    std::size_t q;
    std::cin >> q;
    std::vector<long long> query(d);
    for (std::size_t t = 0; t < q; ++t) {
        for (auto& v : query) std::cin >> v;
        std::vector<std::pair<long long, std::size_t>> dist(n);   // (squared distance, index)
        for (std::size_t i = 0; i < n; ++i) {
            long long s = 0;
            for (std::size_t j = 0; j < d; ++j) s += (X[i][j] - query[j]) * (X[i][j] - query[j]);
            dist[i] = {s, i};
        }
        std::partial_sort(dist.begin(), dist.begin() + static_cast<std::ptrdiff_t>(k), dist.end());

        std::map<int, int> votes;
        for (std::size_t i = 0; i < k; ++i) ++votes[y[dist[i].second]];
        int best = votes.begin()->first;
        for (const auto& [label, count] : votes)
            if (count > votes[best]) best = label;
        std::cout << best << '\n';
    }
}
```

```hint
Store `(squared distance, index)` pairs: `std::pair`'s `<` compares distances first and indices second, which
is exactly the distance tie rule. `std::partial_sort` then brings the `k` nearest to the front.
```

```hint
Count votes in a `std::map<int, int>` (labels in increasing order) and only replace the best label on a
strictly greater count.
```

```stdin
9 2 3
10 9 1
1 4 0
10 1 2
7 10 1
3 10 0
1 1 2
3 8 0
8 6 1
2 3 2
3
6 4
6 8
3 3
```

```expected
0
1
2
```

```stdin
4 1 2
0 5
2 3
4 5
6 3
3
3
1
5
```

```expected
3
3
3
```

```stdin
3 2 10
0 0 7
5 5 4
9 9 4
2
0 0
100 100
```

```expected hidden
4
4
```

```stdin
5 3 1
1 2 3 0
-1 -2 -3 1
1 2 3 2
0 0 0 3
2 2 2 4
3
1 2 3
0 0 1
-1 -1 -1
```

```expected hidden
0
3
3
```

```checks
must (partial_sort|nth_element|sort)\s*\( :: Select the k nearest neighbors by sorting (std::partial_sort, std::nth_element or std::sort).
```
:::

:::exercise k-nearest neighbor regression {medium}
Use kNN for **regression**: predict the mean label of the `k` nearest training examples, then evaluate the
predictions on a test set.

Use squared Euclidean distance on integer features, with ties broken by the smaller training index (as in
the previous exercise), and use all training examples if `k > n`.

**Input:** `n d k`, then `n` training lines (`d` integer features, then a numeric label); then `m`, then `m` test
lines in the same format.
**Output:** one line per test example with the prediction, then `mse X`; all numbers with
`std::format("{:.3f}")`.

```cpp starter
#include <algorithm>
#include <format>
#include <iostream>
#include <utility>
#include <vector>

int main() {
    std::size_t n, d, k;
    std::cin >> n >> d >> k;
}
```

```cpp solution
#include <algorithm>
#include <format>
#include <iostream>
#include <utility>
#include <vector>

std::vector<long long> read_features(std::size_t d) {
    std::vector<long long> x(d);
    for (auto& v : x) std::cin >> v;
    return x;
}

int main() {
    std::size_t n, d, k;
    std::cin >> n >> d >> k;
    std::vector<std::vector<long long>> X(n);
    std::vector<double> y(n);
    for (std::size_t i = 0; i < n; ++i) {
        X[i] = read_features(d);
        std::cin >> y[i];
    }
    k = std::min(k, n);

    std::size_t m;
    std::cin >> m;
    double se = 0;
    for (std::size_t t = 0; t < m; ++t) {
        const auto q = read_features(d);
        double label;
        std::cin >> label;
        std::vector<std::pair<long long, std::size_t>> dist(n);
        for (std::size_t i = 0; i < n; ++i) {
            long long s = 0;
            for (std::size_t j = 0; j < d; ++j) s += (X[i][j] - q[j]) * (X[i][j] - q[j]);
            dist[i] = {s, i};
        }
        std::partial_sort(dist.begin(), dist.begin() + static_cast<std::ptrdiff_t>(k), dist.end());
        double sum = 0;
        for (std::size_t i = 0; i < k; ++i) sum += y[dist[i].second];
        const double pred = sum / static_cast<double>(k);
        se += (pred - label) * (pred - label);
        std::cout << std::format("{:.3f}\n", pred);
    }
    std::cout << std::format("mse {:.3f}\n", se / static_cast<double>(m));
}
```

```hint
The neighbor search is the same as for classification; only the last step changes from a vote to an average.
```

```stdin
6 1 2
1 10
2 12
3 15
10 40
11 41
12 45
3
2 11
11 40
6 20
```

```expected
11.000
40.500
13.500
mse 14.167
```

```stdin
4 2 3
0 0 1
0 1 2
1 0 3
5 5 10
2
0 0 2
4 4 9
```

```expected hidden
2.000
5.000
mse 8.000
```

```stdin
2 1 5
0 1.5
4 -2.5
1
1 0
```

```expected hidden
-0.500
mse 0.250
```
:::
