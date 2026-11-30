---
title: Decision Trees
summary: Classifying with a sequence of yes/no questions - impurity measures (Gini, entropy), information gain, searching for the best split, exact and reproducible tie-breaking, recursive tree building with a depth limit, and why trees overfit.
---

## Twenty questions

A **decision tree** classifies an example by asking a sequence of simple questions about its features:

```
                 petal length <= 2.45 ?
                 /                    \
               yes                     no
          [setosa]            petal width <= 1.75 ?
                               /                 \
                             yes                  no
                        [versicolor]          [virginica]
```

Each **internal node** tests one feature against a **threshold** (`x_j <= t`); each **leaf** holds a prediction.
To classify, start at the root and follow the answers down to a leaf. Trees are easy to read, need no feature
scaling (a threshold doesn't care about units), handle mixed kinds of features, and are the building block of
**random forests** and **gradient-boosted trees**, which still win most competitions on tabular data.

Learning a tree means choosing the questions. The standard algorithm (CART, for "classification and regression
trees") is **greedy**: at each node, pick the single question that best separates the classes, split the examples
into the two children, and repeat in each child.

## Measuring impurity

A node is **pure** if all its examples have the same class. To compare questions we need a number that measures
how mixed a node is. With `p_k` the fraction of the node's examples in class `k`:

**Gini impurity**:

```
G = 1 - Σ p_k²
```

It is the probability that two examples drawn at random (with replacement) from the node have **different**
classes. A pure node has `G = 0`; two classes in equal proportions give `G = 0.5`.

**Entropy** (in bits):

```
H = -Σ p_k log2(p_k)       (terms with p_k = 0 count as 0)
```

It is the average number of yes/no questions needed to identify an example's class: 0 for a pure node, 1 bit for
a 50/50 split of two classes, `log2(K)` for `K` equally common classes.

| class counts | Gini | entropy (bits) |
| --- | --- | --- |
| 10, 0 | 0 | 0 |
| 9, 1 | 0.18 | 0.469 |
| 5, 5 | 0.5 | 1 |
| 4, 4, 4 | 0.667 | 1.585 |

The two usually choose the same splits; Gini is slightly cheaper (no logarithms) and is scikit-learn's default.

## Scoring a split

A split sends `nL` of the node's `n` examples left and `nR` right. Its quality is the **weighted average impurity
of the children**, weighted by how many examples each receives:

```
score = (nL / n) · I(left) + (nR / n) · I(right)
```

Lower is better. The decrease from the parent's impurity, `I(parent) - score`, is the **information gain** (the
name comes from entropy, but it's used for Gini too). The weighting matters: splitting off a single example into
a pure leaf makes one child perfectly pure but barely helps the other.

## Searching for the best split

For each feature, only the **order** of the values matters: thresholds between the same two consecutive values
all produce the same split. So the candidate thresholds for feature `j` are the **midpoints between consecutive
distinct values** of `x_j` in the node: with values `{1, 3, 4}`, try `t = 2` and `t = 3.5`. A feature with a single
distinct value offers no split.

Done naively (for every threshold, recount both children) this costs `O(n²)` per feature. Sorting the node's
examples by the feature first and sweeping the threshold from left to right, moving one example (or a group of
equal values) from the right counts to the left counts at each step, costs `O(n log n)`. With small data the
naive version is fine and much easier to get right; the code below uses the sweep.

## Tie-breaking, stated exactly

Splits often tie, especially on small datasets, and then the tree you get depends on how you resolve them. This
track's rules, used by every tree exercise:

1. Try features in **increasing index** order and, within a feature, thresholds in **increasing** order.
2. A candidate replaces the current best only if its score is **lower by more than `1e-12`**. So among
   (numerically) equal scores, the **smallest feature index** wins, then the **smallest threshold**.
3. A node is split only if the best score is lower than the node's own impurity by more than `1e-12` (the split
   must actually help).
4. A leaf predicts the most common class among its examples; on a tie, the **smallest** label.

Why the `1e-12`? Two splits with mathematically equal scores can produce doubles that differ in the last bit,
because their fractions are computed with different numbers. Comparing with `<` would then pick a winner by
rounding noise, and two correct programs could build different trees. With a tolerance far larger than rounding
error (about `1e-16` here) and far smaller than any real difference between scores of small datasets, the
comparison is reliable.

```cpp run
#include <algorithm>
#include <format>
#include <iostream>
#include <map>
#include <utility>
#include <vector>

double gini(const std::map<int, int>& counts, int n) {
    double g = 1.0;
    for (const auto& [label, c] : counts) g -= (static_cast<double>(c) / n) * (static_cast<double>(c) / n);
    return g;
}

int main() {
    // one feature, labels: find the best threshold by sweeping sorted values
    std::vector<std::pair<double, int>> data{{2.0, 0}, {7.5, 1}, {3.0, 0}, {6.0, 1}, {4.5, 1}, {1.0, 0}, {5.0, 0}, {8.0, 1}};
    std::sort(data.begin(), data.end());
    const int n = static_cast<int>(data.size());

    std::map<int, int> left, right;
    for (const auto& [x, y] : data) ++right[y];
    const double parent = gini(right, n);
    std::cout << std::format("parent gini {:.4f}\n", parent);

    double best_score = 2.0, best_t = 0;
    for (int i = 0; i + 1 < n; ++i) {
        ++left[data[i].second];   // move example i to the left side
        if (--right[data[i].second] == 0) right.erase(data[i].second);
        if (data[i].first == data[i + 1].first) continue;   // not a boundary between distinct values
        const int nl = i + 1, nr = n - nl;
        const double t = (data[i].first + data[i + 1].first) / 2;
        const double score = nl * gini(left, nl) / n + nr * gini(right, nr) / n;
        std::cout << std::format("t = {:.2f}: left {} right {}, score {:.4f}\n", t, nl, nr, score);
        if (score < best_score - 1e-12) {
            best_score = score;
            best_t = t;
        }
    }
    std::cout << std::format("best threshold {:.2f}, gain {:.4f}\n", best_t, parent - best_score);
}
```

```output
parent gini 0.5000
t = 1.50: left 1 right 7, score 0.4286
t = 2.50: left 2 right 6, score 0.3333
t = 3.75: left 3 right 5, score 0.2000
t = 4.75: left 4 right 4, score 0.3750
t = 5.50: left 5 right 3, score 0.2000
t = 6.75: left 6 right 2, score 0.3333
t = 7.75: left 7 right 1, score 0.4286
best threshold 3.75, gain 0.3000
```

The values are `1, 2, 3, 4.5, 5, 6, 7.5, 8` with labels `0 0 0 1 0 1 1 1`. Threshold `3.75` sends three class-0
examples left (a pure child) and leaves a 1-0-1-1-1 mix on the right; `5.5` gives a mostly-class-0 left side and a
pure right side. Both score `0.2`, and the tie rule keeps the **smaller** threshold.

## Growing the tree

Building is a recursion over nodes:

```
build(examples, depth):
    if depth == max_depth, or the node is pure, or no split improves the impurity:
        return a leaf predicting the majority class
    find the best (feature, threshold)
    left  = examples with x[feature] <= threshold
    right = the rest
    return node(feature, threshold, build(left, depth + 1), build(right, depth + 1))
```

The root has depth 0, so `max_depth = 1` gives a single split with two leaves (a **decision stump**), and
`max_depth = 0` gives a single leaf (the majority-class baseline). In C++ a tree is naturally a recursive structure
with `std::unique_ptr` children, or, more cache-friendly, a `std::vector<Node>` where each node stores the
**indices** of its children; the challenges use the second form.

## Trees overfit

Grown without limits, a tree keeps splitting until every leaf is pure: perfect training accuracy, often by giving
single noisy examples their own leaves. That is textbook overfitting. The usual brakes are **hyperparameters**
chosen on validation data:

- `max_depth`: the maximum number of questions on any path;
- `min_samples_split`: don't split nodes with fewer examples than this;
- `min_samples_leaf`: don't allow splits that create tiny leaves;
- **pruning**: grow a full tree, then cut back branches that don't help on validation data.

**Random forests** go further: train many trees on random subsets of the data and features, and let them vote.
The individual trees overfit in different ways, and their errors largely cancel.

:::quiz
A node has 8 examples: 6 of class A and 2 of class B. What is its Gini impurity?

- [ ] `0.25`
- [x] `0.375`
- [ ] `0.5`
- [ ] `0.75`

`1 - (6/8)² - (2/8)² = 1 - 0.5625 - 0.0625 = 0.375`.
:::

:::quiz
A feature takes the values `5, 1, 3, 3, 9` in a node. Which thresholds are tried for it?

- [ ] `1, 3, 5, 9`
- [x] `2, 4, 7`
- [ ] `2, 3, 4, 7`
- [ ] `3`

The distinct sorted values are `1, 3, 5, 9`, and the candidates are the midpoints between neighbors: `2`, `4` and
`7`. Duplicates don't create extra candidates (a threshold can't separate equal values).
:::

:::exercise Gini and entropy {easy}
Compute the Gini impurity and the entropy (in bits) of a node from its class counts.

**Input:** `K`, then `K` non-negative counts (at least one is positive).
**Output:** `gini G entropy H`, both with `std::format("{:.4f}")`. Classes with count 0 contribute nothing to
the entropy. Print `0.0000` instead of `-0.0000`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int K;
    std::cin >> K;
    std::vector<long long> counts(K);
    for (auto& c : counts) std::cin >> c;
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
    int K;
    std::cin >> K;
    std::vector<long long> counts(K);
    for (auto& c : counts) std::cin >> c;
    long long n = 0;
    for (auto c : counts) n += c;

    double gini = 1.0, entropy = 0.0;
    for (auto c : counts) {
        if (c == 0) continue;
        const double p = static_cast<double>(c) / static_cast<double>(n);
        gini -= p * p;
        entropy -= p * std::log2(p);
    }
    std::cout << "gini " << fixed4(gini) << " entropy " << fixed4(entropy) << '\n';
}
```

```hint
Skip zero counts before computing `p * log2(p)`: `0 * log2(0)` is `0 * -inf = NaN` in floating point, while
mathematically the term is 0.
```

```stdin
2
9 1
```

```expected
gini 0.1800 entropy 0.4690
```

```stdin
3
4 4 4
```

```expected
gini 0.6667 entropy 1.5850
```

```stdin
3
0 7 0
```

```expected hidden
gini 0.0000 entropy 0.0000
```

```stdin
4
1 2 3 10
```

```expected hidden
gini 0.5547 entropy 1.5016
```
:::

:::exercise Best split on one feature {medium}
Find the best Gini split of a node on a single integer feature, following this lesson's rules exactly.

Candidate thresholds are the midpoints between consecutive **distinct** values; examples with `x <= t` go left.
A split's score is `(nL/n) G(left) + (nR/n) G(right)`. Try thresholds in increasing order, and replace the best
only if the new score is lower by more than `1e-12`.

**Input:** `n`, then `n` lines `x label` (integers).
**Output:** `threshold T score S left L right R` where `T` is printed with `std::format("{:.1f}")`, `S` with
`std::format("{:.4f}")`, and `L`, `R` are the numbers of examples on each side. If the feature has only one
distinct value, print `no split`. (This exercise always reports the best threshold, even if it doesn't reduce
the impurity.)

```cpp starter
#include <algorithm>
#include <format>
#include <iostream>
#include <map>
#include <utility>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <algorithm>
#include <format>
#include <iostream>
#include <map>
#include <utility>
#include <vector>

double gini(const std::map<int, int>& counts, int n) {
    double g = 1.0;
    for (const auto& [label, c] : counts) g -= (static_cast<double>(c) / n) * (static_cast<double>(c) / n);
    return g;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<std::pair<long long, int>> data(n);
    for (auto& [x, y] : data) std::cin >> x >> y;
    std::sort(data.begin(), data.end());

    std::map<int, int> left, right;
    for (const auto& [x, y] : data) ++right[y];
    bool found = false;
    double best_score = 0, best_t = 0;
    int best_left = 0;
    for (int i = 0; i + 1 < n; ++i) {
        ++left[data[i].second];
        if (--right[data[i].second] == 0) right.erase(data[i].second);
        if (data[i].first == data[i + 1].first) continue;
        const int nl = i + 1, nr = n - nl;
        const double score = static_cast<double>(nl) / n * gini(left, nl) + static_cast<double>(nr) / n * gini(right, nr);
        if (!found || score < best_score - 1e-12) {
            found = true;
            best_score = score;
            best_t = (static_cast<double>(data[i].first) + static_cast<double>(data[i + 1].first)) / 2;
            best_left = nl;
        }
    }
    if (!found) std::cout << "no split\n";
    else std::cout << std::format("threshold {:.1f} score {:.4f} left {} right {}\n", best_t, best_score, best_left, n - best_left);
}
```

```hint
Sort the `(x, label)` pairs by `x`. Walking through them, after moving example `i` to the left, the boundary between
`i` and `i + 1` is a candidate only if their `x` values differ.
```

```hint
Midpoints of integers end in `.0` or `.5`, so `{:.1f}` prints them exactly.
```

```stdin
8
2 0
8 1
3 0
6 1
5 1
1 0
5 0
8 1
```

```expected
threshold 4.0 score 0.2000 left 3 right 5
```

```stdin
3
4 0
4 1
4 0
```

```expected
no split
```

```stdin
6
1 0
2 1
3 0
4 1
5 0
6 1
```

```expected hidden
threshold 1.5 score 0.4000 left 1 right 5
```

```stdin
5
-3 2
10 2
0 2
7 1
-1 1
```

```expected hidden
threshold -2.0 score 0.4000 left 1 right 4
```
:::

:::exercise Decision stump {medium}
A **decision stump** is a tree of depth 1: one split, two leaves. Train one on several features and use it to
classify queries.

Search every feature (in increasing index order) and every candidate threshold (midpoints of consecutive
distinct values, in increasing order) for the lowest weighted Gini score; replace the best only if the new
score is lower by more than `1e-12`. Each leaf predicts its majority class (smallest label on ties). If no
feature has two distinct values, the stump is a single leaf predicting the overall majority class.

**Input:** `n d`, then `n` lines of `d` integer features and an integer label; then `q`, then `q` query lines of
`d` integer features.
**Output:** `split feature J threshold T` (`T` with `std::format("{:.1f}")`) or `no split`; then the prediction for
each query, one per line.

```cpp starter
#include <algorithm>
#include <format>
#include <iostream>
#include <map>
#include <vector>

int main() {
    int n, d;
    std::cin >> n >> d;
}
```

```cpp solution
#include <algorithm>
#include <format>
#include <iostream>
#include <map>
#include <utility>
#include <vector>

double gini(const std::map<int, int>& counts, int n) {
    double g = 1.0;
    for (const auto& [label, c] : counts) g -= (static_cast<double>(c) / n) * (static_cast<double>(c) / n);
    return g;
}

int majority(const std::map<int, int>& counts) {
    int best = counts.begin()->first, best_count = 0;
    for (const auto& [label, c] : counts)
        if (c > best_count) {
            best = label;
            best_count = c;
        }
    return best;
}

int main() {
    int n, d;
    std::cin >> n >> d;
    std::vector<std::vector<long long>> X(n, std::vector<long long>(d));
    std::vector<int> y(n);
    for (int i = 0; i < n; ++i) {
        for (auto& v : X[i]) std::cin >> v;
        std::cin >> y[i];
    }

    bool found = false;
    int best_j = 0;
    double best_t = 0, best_score = 0;
    for (int j = 0; j < d; ++j) {
        std::vector<std::pair<long long, int>> col(n);
        for (int i = 0; i < n; ++i) col[i] = {X[i][j], y[i]};
        std::sort(col.begin(), col.end());
        std::map<int, int> left, right;
        for (const auto& [x, label] : col) ++right[label];
        for (int i = 0; i + 1 < n; ++i) {
            ++left[col[i].second];
            if (--right[col[i].second] == 0) right.erase(col[i].second);
            if (col[i].first == col[i + 1].first) continue;
            const int nl = i + 1, nr = n - nl;
            const double score = static_cast<double>(nl) / n * gini(left, nl) + static_cast<double>(nr) / n * gini(right, nr);
            if (!found || score < best_score - 1e-12) {
                found = true;
                best_score = score;
                best_j = j;
                best_t = (static_cast<double>(col[i].first) + static_cast<double>(col[i + 1].first)) / 2;
            }
        }
    }

    std::map<int, int> all, lc, rc;
    for (int i = 0; i < n; ++i) {
        ++all[y[i]];
        if (found) ++(static_cast<double>(X[i][best_j]) <= best_t ? lc : rc)[y[i]];
    }
    if (found) std::cout << std::format("split feature {} threshold {:.1f}\n", best_j, best_t);
    else std::cout << "no split\n";

    int q;
    std::cin >> q;
    for (int t = 0; t < q; ++t) {
        std::vector<long long> x(d);
        for (auto& v : x) std::cin >> v;
        if (!found) std::cout << majority(all) << '\n';
        else std::cout << majority(static_cast<double>(x[best_j]) <= best_t ? lc : rc) << '\n';
    }
}
```

```hint
Reuse the one-feature sweep for each feature in turn; keep one global best `(score, feature, threshold)` that is
only replaced on a score lower by more than `1e-12`.
```

```hint
Both leaves are non-empty by construction (the threshold lies strictly between two existing values), so their
class-count maps are never empty.
```

```stdin
8 2
1 7 0
2 3 0
3 8 0
4 1 1
5 9 0
6 2 1
7 6 1
8 4 1
3
0 0
5 5
9 9
```

```expected
split feature 0 threshold 3.5
0
1
1
```

```stdin
4 2
1 5 0
1 5 1
1 5 1
1 5 0
1
2 2
```

```expected
no split
0
```

```stdin
6 3
0 1 5 2
0 2 5 2
1 3 5 0
1 1 6 0
0 2 6 2
1 3 6 0
2
0 9 9
1 0 0
```

```expected hidden
split feature 0 threshold 0.5
2
0
```

```stdin
5 2
3 1 4
3 2 4
3 3 9
3 4 9
3 5 9
2
3 2
3 3
```

```expected hidden
split feature 1 threshold 2.5
4
9
```
:::
