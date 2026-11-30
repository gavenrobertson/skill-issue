---
title: "Classical Machine Learning Algorithms: Challenges"
summary: Hard problems that implement complete classical learners with exact, reproducible rules - a decision tree trainer and predictor, k-means++ to convergence, kNN with k chosen by leave-one-out, ridge regression, Gaussian naive Bayes, and two-component PCA.
---

Each problem here is a complete learning algorithm: training, prediction and a report. They are specified the way
a library's documentation should be (every tie and every edge case has a rule), because that is what makes a result
reproducible. Read the rules twice; most wrong answers come from a tie broken the other way, an off-by-one in an
iteration count or a division by zero.

All the building blocks are in this module's lessons and in module 1 (the `Rng`, metrics, scaling). The starters
are bare: design the data structures yourself.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
std::map<int, int> votes{{2, 3}, {0, 3}, {1, 1}};
int best = votes.begin()->first;
for (const auto& [label, count] : votes)
    if (count >= votes[best]) best = label;
std::cout << best;
```

- [ ] `0`
- [x] `2`
- [ ] `1`
- [ ] It doesn't compile: `votes[best]` inside the loop modifies the map.

The map iterates labels `0, 1, 2`. With `>=`, a later label with an **equal** count replaces the current best, so the
tie between `0` and `2` (3 votes each) goes to the **largest** label. Using `>` gives the smallest. (`votes[best]` is
fine here: `best` is always a key that exists, so nothing is inserted.)
:::

:::quiz
Power iteration is run on `C = [[2, 0], [0, 1]]` starting from `v = (0, 1)`. What does it converge to?

- [ ] `(1, 0)` with `λ = 2`, the top eigenvector.
- [x] It stays at `(0, 1)`, giving `λ = 1`.
- [ ] It oscillates between `(1, 0)` and `(0, 1)`.
- [ ] It diverges.

`C (0, 1) = (0, 1)`: the start vector has no component along the top eigenvector `(1, 0)`, and multiplying by `C`
can never create one. This is why the starting vector must not be special (and why, in floating point, rounding noise
usually rescues such starts on real data, slowly).
:::

## Problems

:::exercise Decision tree classifier {hard}
Train a decision tree classifier with Gini impurity and print it, then classify queries.

**Training rules** (the lesson's, plus a depth limit):

- A node becomes a **leaf** if its depth equals `max_depth` (the root has depth 0), if it is pure, if it has fewer than
  2 examples, or if no split lowers the weighted Gini impurity below the node's own impurity by more than `1e-12`.
- Candidate splits: for each feature `j` in increasing order, the midpoints between consecutive distinct values of
  `x_j` among the node's examples, in increasing order; `x_j <= t` goes left. The score is
  `(nL/n) G(left) + (nR/n) G(right)`; a candidate replaces the current best only if its score is lower by more than
  `1e-12`.
- A leaf predicts the most common class among its training examples (the smallest label on a tie).

**Input:** `n d max_depth`, then `n` lines of `d` integer features and an integer label; then `q`, then `q` query lines
of `d` integer features.
**Output:** the tree in **preorder** (node, then its left subtree, then its right subtree), one node per line, indented
by two spaces per depth level: an internal node prints `x[j] <= T` (`T` with `std::format("{:.1f}")`), a leaf prints
`leaf L (C)`, where `C` is its number of training examples. Then `train accuracy K/n`, then one prediction per query.

```cpp starter
#include <algorithm>
#include <format>
#include <iostream>
#include <map>
#include <vector>

int main() {
    int n, d, max_depth;
    std::cin >> n >> d >> max_depth;
}
```

```cpp solution
#include <algorithm>
#include <format>
#include <iostream>
#include <map>
#include <string>
#include <utility>
#include <vector>

struct Node {
    bool leaf = true;
    int label = 0, count = 0;
    int feature = -1;
    double threshold = 0;
    int left = -1, right = -1;   // indices into the node vector
};

struct Tree {
    const std::vector<std::vector<long long>>& X;
    const std::vector<int>& y;
    int max_depth;
    std::vector<Node> nodes;

    static double gini(const std::map<int, int>& counts, int n) {
        double g = 1.0;
        for (const auto& [label, c] : counts) g -= (static_cast<double>(c) / n) * (static_cast<double>(c) / n);
        return g;
    }

    int build(const std::vector<int>& idx, int depth) {
        std::map<int, int> counts;
        for (int i : idx) ++counts[y[i]];
        Node node;
        node.count = static_cast<int>(idx.size());
        int best_count = 0;
        for (const auto& [label, c] : counts)
            if (c > best_count) {
                node.label = label;
                best_count = c;
            }
        const int n = node.count;
        const double parent = gini(counts, n);

        bool found = false;
        double best_score = 0;
        if (depth < max_depth && counts.size() > 1 && n >= 2) {
            const int d = static_cast<int>(X[0].size());
            for (int j = 0; j < d; ++j) {
                std::vector<std::pair<long long, int>> col;
                for (int i : idx) col.push_back({X[i][j], y[i]});
                std::sort(col.begin(), col.end());
                std::map<int, int> left, right = counts;
                for (int i = 0; i + 1 < n; ++i) {
                    ++left[col[i].second];
                    if (--right[col[i].second] == 0) right.erase(col[i].second);
                    if (col[i].first == col[i + 1].first) continue;
                    const int nl = i + 1, nr = n - nl;
                    const double score =
                        static_cast<double>(nl) / n * gini(left, nl) + static_cast<double>(nr) / n * gini(right, nr);
                    if (!found || score < best_score - 1e-12) {
                        found = true;
                        best_score = score;
                        node.feature = j;
                        node.threshold = (static_cast<double>(col[i].first) + static_cast<double>(col[i + 1].first)) / 2;
                    }
                }
            }
        }
        const int id = static_cast<int>(nodes.size());
        nodes.push_back(node);
        if (!found || best_score >= parent - 1e-12) return id;   // stays a leaf

        std::vector<int> li, ri;
        for (int i : idx) (static_cast<double>(X[i][node.feature]) <= node.threshold ? li : ri).push_back(i);
        nodes[id].leaf = false;
        const int l = build(li, depth + 1);   // build may reallocate `nodes`: assign through the index
        const int r = build(ri, depth + 1);
        nodes[id].left = l;
        nodes[id].right = r;
        return id;
    }

    void print(int id, int depth) const {
        const Node& nd = nodes[id];
        const std::string indent(2 * depth, ' ');
        if (nd.leaf) {
            std::cout << indent << "leaf " << nd.label << " (" << nd.count << ")\n";
            return;
        }
        std::cout << indent << std::format("x[{}] <= {:.1f}\n", nd.feature, nd.threshold);
        print(nd.left, depth + 1);
        print(nd.right, depth + 1);
    }

    int predict(const std::vector<long long>& x) const {
        int id = 0;
        while (!nodes[id].leaf) id = static_cast<double>(x[nodes[id].feature]) <= nodes[id].threshold ? nodes[id].left : nodes[id].right;
        return nodes[id].label;
    }
};

int main() {
    int n, d, max_depth;
    std::cin >> n >> d >> max_depth;
    std::vector<std::vector<long long>> X(n, std::vector<long long>(d));
    std::vector<int> y(n);
    for (int i = 0; i < n; ++i) {
        for (auto& v : X[i]) std::cin >> v;
        std::cin >> y[i];
    }
    Tree tree{X, y, max_depth, {}};
    std::vector<int> all(n);
    for (int i = 0; i < n; ++i) all[i] = i;
    tree.build(all, 0);
    tree.print(0, 0);

    int correct = 0;
    for (int i = 0; i < n; ++i) correct += tree.predict(X[i]) == y[i];
    std::cout << "train accuracy " << correct << '/' << n << '\n';

    int q;
    std::cin >> q;
    for (int t = 0; t < q; ++t) {
        std::vector<long long> x(d);
        for (auto& v : x) std::cin >> v;
        std::cout << tree.predict(x) << '\n';
    }
}
```

```hint
Store nodes in a `std::vector<Node>` with child **indices** instead of pointers. Careful: `push_back` can reallocate the
vector, so never keep a reference to a node across a recursive `build` call; write through `nodes[id]` afterwards.
```

```hint
The split search is the decision stump from the lesson, run on the node's subset of examples. Pass the subset as a
vector of example indices.
```

```hint
Check the stopping conditions in this order of thought: compute the leaf label first (every node has one), then decide
whether to search for a split at all, and only split if the best score beats the parent's impurity by more than `1e-12`.
```

```stdin
10 2 3
1 7 0
2 3 0
3 8 0
4 1 1
5 9 0
6 2 1
7 6 1
8 4 1
2 2 1
6 8 0
4
0 0
5 5
9 9
2 1
```

```expected
x[1] <= 6.5
  x[0] <= 3.0
    x[1] <= 2.5
      leaf 1 (1)
      leaf 0 (1)
    leaf 1 (4)
  leaf 0 (4)
train accuracy 10/10
1
1
0
1
```

```stdin
6 2 1
1 1 0
2 2 0
3 3 1
4 4 1
5 5 1
6 6 0
2
1 1
6 6
```

```expected
x[0] <= 2.5
  leaf 0 (2)
  leaf 1 (4)
train accuracy 5/6
0
1
```

```stdin
5 1 0
1 0
2 1
3 1
4 0
5 1
1
3
```

```expected hidden
leaf 1 (5)
train accuracy 3/5
1
```

```stdin
6 1 5
1 0
1 1
2 0
2 1
3 0
3 1
2
1
3
```

```expected hidden
leaf 0 (6)
train accuracy 3/6
0
0
```

```stdin
8 3 4
0 0 0 0
0 0 1 1
0 1 0 1
0 1 1 0
1 0 0 1
1 0 1 0
1 1 0 0
1 1 1 1
2
0 1 1
1 1 0
```

```expected hidden
leaf 0 (8)
train accuracy 4/8
0
0
```
:::

:::exercise k-means++ to convergence {hard}
Cluster integer points with k-means, seeded by k-means++ with the track's `Rng`, and report the result.

**Seeding** (exactly as in the lesson): one `Rng` seeded with `s`. The first centroid is point `rng.below(n)`. Each
next centroid: compute `D(i)` = the squared distance from point `i` to its nearest chosen centroid,
`total = Σ D(i)`, `r = rng.uniform() * total`, and choose the smallest index whose running sum `D(0) + ... + D(i)` is
greater than `r`.

**Lloyd's algorithm** (exactly as in the lesson): squared Euclidean distances, ties to the lowest centroid index, an
empty cluster keeps its centroid, stop after the first iteration whose assignment changes no point (counting it), at
most 100 iterations.

**Input:** `n k d s` (`1 <= k <= n`, and the points contain at least `k` distinct points), then `n` points of `d`
integers.
**Output:**

```
seeds i1 i2 ... ik
iterations T
cluster j: size S centroid c1 c2 ...     (one line per cluster, j = 0 .. k-1)
inertia I
```

`seeds` lists the indices of the points chosen as initial centroids, in order. Centroid coordinates and the inertia
are printed with `std::format("{:.3f}")`.

```cpp starter
#include <cstdint>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n, k, d;
    std::uint64_t seed;
    std::cin >> n >> k >> d >> seed;
}
```

```cpp solution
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

int main() {
    int n, k, d;
    std::uint64_t seed;
    std::cin >> n >> k >> d >> seed;
    std::vector<Point> X(n, Point(d));
    for (auto& p : X)
        for (double& v : p) std::cin >> v;

    // k-means++ seeding
    Rng rng(seed);
    std::vector<int> seeds{static_cast<int>(rng.below(static_cast<std::uint64_t>(n)))};
    while (static_cast<int>(seeds.size()) < k) {
        std::vector<double> D(n);
        double total = 0;
        for (int i = 0; i < n; ++i) {
            D[i] = sqdist(X[i], X[seeds[0]]);
            for (int s : seeds) D[i] = std::min(D[i], sqdist(X[i], X[s]));
            total += D[i];
        }
        const double r = rng.uniform() * total;
        double running = 0;
        int pick = n - 1;
        for (int i = 0; i < n; ++i) {
            running += D[i];
            if (running > r) {
                pick = i;
                break;
            }
        }
        seeds.push_back(pick);
    }
    std::vector<Point> C;
    for (int s : seeds) C.push_back(X[s]);

    // Lloyd's algorithm
    std::vector<int> assign(n, -1), sizes(k, 0);
    int iterations = 0;
    for (int iter = 1; iter <= 100; ++iter) {
        iterations = iter;
        bool changed = false;
        for (int i = 0; i < n; ++i) {
            int best = 0;
            for (int j = 1; j < k; ++j)
                if (sqdist(X[i], C[j]) < sqdist(X[i], C[best])) best = j;
            changed |= best != assign[i];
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

    std::cout << "seeds";
    for (int s : seeds) std::cout << ' ' << s;
    std::cout << "\niterations " << iterations << '\n';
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
With integer coordinates, every `D(i)` during seeding is an exact integer and so is every running sum: compare
`running > r` directly, there is no rounding to worry about.
```

```hint
Draw exactly one `below` for the first centroid and exactly one `uniform` per additional centroid, in that order. Any
extra draw shifts every later random number.
```

```stdin
12 3 2 7
1 1
2 1
1 2
2 2
8 8
9 8
8 9
9 9
1 9
2 9
1 8
5 5
```

```expected
seeds 3 4 11
iterations 2
cluster 0: size 4 centroid 1.500 1.500
cluster 1: size 4 centroid 8.500 8.500
cluster 2: size 4 centroid 2.250 7.750
inertia 25.500
```

```stdin
5 1 1 3
4
8
15
16
23
```

```expected
seeds 3
iterations 2
cluster 0: size 5 centroid 13.200
inertia 218.800
```

```stdin
10 4 2 2024
0 0
0 1
1 0
10 10
10 11
11 10
0 10
1 10
10 0
5 5
```

```expected hidden
seeds 1 3 7 8
iterations 2
cluster 0: size 4 centroid 1.500 1.500
cluster 1: size 3 centroid 10.333 10.333
cluster 2: size 2 centroid 0.500 10.000
cluster 3: size 1 centroid 10.000 0.000
inertia 35.833
```

```stdin
6 2 3 99
1 0 0
1 0 0
1 0 0
0 0 5
0 1 5
9 9 9
```

```expected hidden
seeds 5 0
iterations 2
cluster 0: size 1 centroid 9.000 9.000 9.000
cluster 1: size 5 centroid 0.600 0.200 2.000
inertia 32.000
```

```checks
must 0x9e3779b97f4a7c15 :: Seed with the track's splitmix64 Rng.
must uniform\s*\( :: Draw the k-means++ choices with Rng::uniform.
```
:::

:::exercise Choosing k by leave-one-out {hard}
Choose `k` for a kNN classifier by **leave-one-out cross-validation** (LOOCV), then use it.

For each `k` from `1` to `K`, classify every training example `i` using **all the other** `n - 1` training examples as
the training set, and count how many are classified correctly. Pick the `k` with the most correct; on a tie, the
**smallest** `k`. Then classify the queries with that `k`, using all `n` training examples.

kNN rules (as in this module): squared Euclidean distance on integer features; among equal distances the smaller
training index is nearer; vote ties go to the smallest label; if `k` exceeds the number of available examples, use them
all.

**Input:** `n d K` (`n >= 2`, `K >= 1`), then `n` lines of `d` integer features and an integer label; then `q`, then `q`
query lines.
**Output:** `k=1: C/n` up to `k=K: C/n` (one line each), then `best k B`, then one prediction per query.

```cpp starter
#include <algorithm>
#include <iostream>
#include <map>
#include <utility>
#include <vector>

int main() {
    int n, d, K;
    std::cin >> n >> d >> K;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <utility>
#include <vector>

using Point = std::vector<long long>;

long long sqdist(const Point& a, const Point& b) {
    long long s = 0;
    for (std::size_t j = 0; j < a.size(); ++j) s += (a[j] - b[j]) * (a[j] - b[j]);
    return s;
}

// training indices sorted by (distance to q, index), skipping `skip`
std::vector<int> neighbors(const std::vector<Point>& X, const Point& q, int skip) {
    std::vector<std::pair<long long, int>> d;
    for (int i = 0; i < static_cast<int>(X.size()); ++i)
        if (i != skip) d.push_back({sqdist(X[i], q), i});
    std::sort(d.begin(), d.end());
    std::vector<int> order;
    for (const auto& p : d) order.push_back(p.second);
    return order;
}

int vote(const std::vector<int>& order, const std::vector<int>& y, int k) {
    std::map<int, int> votes;
    const int m = std::min<int>(k, static_cast<int>(order.size()));
    for (int i = 0; i < m; ++i) ++votes[y[order[i]]];
    int best = votes.begin()->first;
    for (const auto& [label, c] : votes)
        if (c > votes[best]) best = label;
    return best;
}

int main() {
    int n, d, K;
    std::cin >> n >> d >> K;
    std::vector<Point> X(n, Point(d));
    std::vector<int> y(n);
    for (int i = 0; i < n; ++i) {
        for (auto& v : X[i]) std::cin >> v;
        std::cin >> y[i];
    }

    std::vector<std::vector<int>> loo(n);
    for (int i = 0; i < n; ++i) loo[i] = neighbors(X, X[i], i);   // sort once per example, reuse for every k
    int best_k = 1, best_correct = -1;
    for (int k = 1; k <= K; ++k) {
        int correct = 0;
        for (int i = 0; i < n; ++i) correct += vote(loo[i], y, k) == y[i];
        std::cout << "k=" << k << ": " << correct << '/' << n << '\n';
        if (correct > best_correct) {
            best_correct = correct;
            best_k = k;
        }
    }
    std::cout << "best k " << best_k << '\n';

    int q;
    std::cin >> q;
    for (int t = 0; t < q; ++t) {
        Point p(d);
        for (auto& v : p) std::cin >> v;
        std::cout << vote(neighbors(X, p, -1), y, best_k) << '\n';
    }
}
```

```hint
The neighbor order of example `i` among the others doesn't depend on `k`: sort it once, then every `k` just looks at a
longer prefix.
```

```hint
"Leave one out" means example `i` is not its own neighbor, but an identical **copy** of it (another example with the
same features) is a perfectly valid neighbor at distance 0.
```

```stdin
10 2 5
1 1 0
2 1 0
1 2 0
5 5 1
6 5 1
5 6 1
2 2 1
6 6 0
3 3 0
4 4 1
2
0 0
6 7
```

```expected
k=1: 7/10
k=2: 4/10
k=3: 7/10
k=4: 8/10
k=5: 8/10
best k 4
0
1
```

```stdin
4 1 3
0 0
1 1
2 0
3 1
1
2
```

```expected
k=1: 0/4
k=2: 1/4
k=3: 0/4
best k 2
0
```

```stdin
6 1 6
0 5
0 5
1 7
5 5
6 7
6 7
3
0
6
3
```

```expected hidden
k=1: 4/6
k=2: 2/6
k=3: 4/6
k=4: 2/6
k=5: 0/6
k=6: 0/6
best k 1
5
7
7
```

```stdin
2 2 2
0 0 1
3 4 2
1
2 2
```

```expected hidden
k=1: 0/2
k=2: 0/2
best k 1
2
```
:::

:::exercise Ridge regression {hard}
Fit a linear model with `d` features by least squares with an **L2 penalty** (ridge regression), which shrinks the
weights and keeps the problem solvable even when features are redundant.

Minimize `Σ (yi - b - w · xi)² + λ Σ wj²` (the bias `b` is **not** penalized). With `A` the training matrix with a
leading column of ones and `θ = (b, w1, ..., wd)`, the minimum solves

```
(AᵀA + λ D) θ = Aᵀ y,     D = diag(0, 1, 1, ..., 1)
```

Solve it with Gaussian elimination with partial pivoting (pivot = the largest absolute value at or below the diagonal;
if it is below `1e-9`, the system is singular).

**Input:** `n m d λ`, then `n` training rows and `m` test rows, each with `d` features followed by `y`. The training
labels are not all equal.
**Output:** `b B`, `w W1 W2 ...`, `train r2 R`, `test mse M` (`0.0000` if `m = 0`), all numbers with `std::format("{:.4f}")` and `0.0000`
instead of `-0.0000`. If the system is singular, print only `singular`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n, m, d;
    double lambda;
    std::cin >> n >> m >> d >> lambda;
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

void read_rows(int count, int d, Mat& A, Vec& y) {
    A.assign(count, Vec(d + 1, 1.0));
    y.assign(count, 0.0);
    for (int i = 0; i < count; ++i) {
        for (int j = 1; j <= d; ++j) std::cin >> A[i][j];
        std::cin >> y[i];
    }
}

double predict(const Vec& theta, const Vec& a) {
    double s = 0;
    for (std::size_t j = 0; j < a.size(); ++j) s += theta[j] * a[j];
    return s;
}

int main() {
    int n, m, d;
    double lambda;
    std::cin >> n >> m >> d >> lambda;
    Mat A, T;
    Vec y, yt;
    read_rows(n, d, A, y);
    read_rows(m, d, T, yt);

    const int p = d + 1;
    Mat M(p, Vec(p, 0.0));
    Vec v(p, 0.0);
    for (int i = 0; i < n; ++i)
        for (int j = 0; j < p; ++j) {
            for (int k = 0; k < p; ++k) M[j][k] += A[i][j] * A[i][k];
            v[j] += A[i][j] * y[i];
        }
    for (int j = 1; j < p; ++j) M[j][j] += lambda;   // the bias (j = 0) is not penalized
    const auto theta = solve(M, v);
    if (!theta) {
        std::cout << "singular\n";
        return 0;
    }

    double mean = 0;
    for (double t : y) mean += t / n;
    double ss_res = 0, ss_tot = 0;
    for (int i = 0; i < n; ++i) {
        const double e = y[i] - predict(*theta, A[i]);
        ss_res += e * e;
        ss_tot += (y[i] - mean) * (y[i] - mean);
    }
    double se = 0;
    for (int i = 0; i < m; ++i) se += (yt[i] - predict(*theta, T[i])) * (yt[i] - predict(*theta, T[i]));

    std::cout << "b " << fixed4((*theta)[0]) << "\nw";
    for (int j = 1; j < p; ++j) std::cout << ' ' << fixed4((*theta)[j]);
    std::cout << "\ntrain r2 " << fixed4(1 - ss_res / ss_tot) << "\ntest mse " << fixed4(m ? se / m : 0.0) << '\n';
}
```

```hint
Build `AᵀA` and `Aᵀy` exactly as in the lesson (with a leading 1 in every row), then add `λ` to the diagonal entries
`1..d`, but not to entry `0`, which belongs to the bias.
```

```hint
With `λ > 0` the matrix is always invertible: that is one of ridge regression's selling points. Two identical
features, singular for plain least squares, simply share the weight.
```

```stdin
6 2 2 0
1 1 3.2
2 0 4.1
0 2 1.9
3 1 6.8
1 3 3.1
2 2 5.2
4 1 8.0
0 0 1.0
```

```expected
b 1.1000
w 1.7208 0.2458
train r2 0.9583
test mse 0.0313
```

```stdin
6 2 2 10
1 1 3.2
2 0 4.1
0 2 1.9
3 1 6.8
1 3 3.1
2 2 5.2
4 1 8.0
0 0 1.0
```

```expected
b 3.3692
w 0.5547 -0.1009
train r2 0.5540
test mse 5.9638
```

```stdin
4 1 2 0
1 1 2
2 2 4
3 3 7
4 4 8
5 5 10
```

```expected hidden
singular
```

```stdin
4 1 2 1
1 1 2
2 2 4
3 3 7
4 4 8
5 5 10
```

```expected hidden
b 0.4773
w 0.9545 0.9545
train r2 0.9612
test mse 0.0005
```

```stdin
5 0 1 2.5
-2 1
-1 0
0 2
1 3
2 5
```

```expected hidden
b 2.2000
w 0.8800
train r2 0.7849
test mse 0.0000
```
:::

:::exercise Gaussian naive Bayes {hard}
Implement a Gaussian naive Bayes classifier and report calibrated class probabilities.

**Training:** for each class `c` (in increasing label order): the prior `P(c) = n_c / n`, and for each feature `j` the
mean `μ_cj` and the **population** variance `σ²_cj` of that feature over the class's examples, plus `1e-9` (to avoid
division by zero).

**Prediction:** the log-score of class `c` for a query `x` is

```
s_c = log P(c) + Σ_j [ -0.5 log(2π σ²_cj) - (x_j - μ_cj)² / (2 σ²_cj) ]
```

Predict the class with the highest score (the smallest label on an exact tie). Its probability is
`P(c | x) = exp(s_c) / Σ_k exp(s_k)`; compute it stably with the **log-sum-exp** trick: with `M = max_k s_k`,
`log Σ_k exp(s_k) = M + log Σ_k exp(s_k - M)`, so `P(c | x) = exp(s_c - M) / Σ_k exp(s_k - M)`. (Without it, scores
around `-800` would make every `exp` underflow to 0.)

**Input:** `n d`, then `n` lines of `d` real features and an integer label (every class has at least 2 examples); then
`q`, then `q` query lines of `d` features.
**Output:** for each query, the predicted class and its probability with `std::format("{:.4f}")`, separated by a space.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <map>
#include <numbers>
#include <vector>

int main() {
    int n, d;
    std::cin >> n >> d;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <map>
#include <numbers>
#include <utility>
#include <vector>

struct ClassModel {
    double log_prior = 0;
    std::vector<double> mean, var;
};

int main() {
    int n, d;
    std::cin >> n >> d;
    std::map<int, std::vector<std::vector<double>>> rows;   // label -> its examples, labels increasing
    for (int i = 0; i < n; ++i) {
        std::vector<double> x(d);
        for (double& v : x) std::cin >> v;
        int label;
        std::cin >> label;
        rows[label].push_back(x);
    }

    std::map<int, ClassModel> model;
    for (const auto& [label, xs] : rows) {
        ClassModel m;
        const double nc = static_cast<double>(xs.size());
        m.log_prior = std::log(nc / n);
        m.mean.assign(d, 0.0);
        m.var.assign(d, 0.0);
        for (const auto& x : xs)
            for (int j = 0; j < d; ++j) m.mean[j] += x[j] / nc;
        for (const auto& x : xs)
            for (int j = 0; j < d; ++j) m.var[j] += (x[j] - m.mean[j]) * (x[j] - m.mean[j]) / nc;
        for (double& v : m.var) v += 1e-9;
        model[label] = m;
    }

    int q;
    std::cin >> q;
    for (int t = 0; t < q; ++t) {
        std::vector<double> x(d);
        for (double& v : x) std::cin >> v;
        std::vector<std::pair<int, double>> scores;
        for (const auto& [label, m] : model) {
            double s = m.log_prior;
            for (int j = 0; j < d; ++j)
                s += -0.5 * std::log(2 * std::numbers::pi * m.var[j]) - (x[j] - m.mean[j]) * (x[j] - m.mean[j]) / (2 * m.var[j]);
            scores.push_back({label, s});
        }
        std::size_t best = 0;
        for (std::size_t c = 1; c < scores.size(); ++c)
            if (scores[c].second > scores[best].second) best = c;
        const double M = scores[best].second;
        double denom = 0;
        for (const auto& [label, s] : scores) denom += std::exp(s - M);
        std::cout << std::format("{} {:.4f}\n", scores[best].first, 1.0 / denom);   // exp(M - M) = 1
    }
}
```

```hint
Group the training rows by label in a `std::map<int, std::vector<...>>`; each group gives one class's prior, means and
variances.
```

```hint
The best class has `s_c = M`, so its numerator `exp(s_c - M)` is exactly 1, and its probability is `1 / Σ_k exp(s_k - M)`.
Every term of that sum is at most 1, so nothing overflows, and the sum is at least 1, so nothing divides by zero.
```

```stdin
8 2
1.0 2.0 0
1.5 1.8 0
2.0 2.5 0
1.2 2.2 0
6.0 7.0 1
6.5 6.8 1
7.0 7.5 1
5.8 7.2 1
3
1.4 2.1
6.2 7.1
4.0 4.5
```

```expected
0 1.0000
1 1.0000
1 0.7937
```

```stdin
6 1
0 0
1 0
2 0
10 2
12 2
14 2
2
5
6.3
```

```expected
2 0.8928
2 1.0000
```

```stdin
8 2
1 2 0
2 1 0
3 3 0
2 4 0
3 2 1
4 4 1
5 3 1
4 1 1
4
2.5 2.5
3.5 2.8
1 1
6 3
```

```expected hidden
0 0.8808
1 0.8808
0 0.9997
1 1.0000
```

```stdin
6 3
0 0 0 4
1 1 2 4
2 0 1 4
0 1 1 9
1 0 1 9
2 1 2 9
2
1 0.5 1
1 0.5 1.5
```

```expected hidden
9 0.5743
9 0.6625
```
:::

:::exercise Two principal components {hard}
Compute the first **two** principal components with power iteration and **deflation**, and project the data onto them.

1. Center the data and compute the covariance matrix `C = (1/n) Xcᵀ Xc`.
2. **Power iteration** on a matrix `M`: start from `v = (1, ..., 1) / sqrt(d)`, repeat `iters` times `v = M v / ‖M v‖`;
   then `λ = vᵀ M v`; flip `v` so that its component with the largest absolute value (the first, on ties) is positive.
3. Run it on `C` to get `(λ1, v1)`. Deflate: `C2 = C - λ1 v1 v1ᵀ`. Run it on `C2` to get `(λ2, v2)`.

**Input:** `n d iters` (`d >= 2`), then `n` rows of `d` numbers.
**Output:**

```
lambda L1 L2
explained R1 R2          (λ / trace(C) for each component)
pc1 v1...
pc2 v2...
z1 z2                    (one line per example: (xi - mean) · v1 and (xi - mean) · v2)
```

Every number with `std::format("{:.4f}")`, separated by single spaces, with `0.0000` instead of `-0.0000`.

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
#include <utility>
#include <vector>

using Vec = std::vector<double>;
using Mat = std::vector<Vec>;

std::string fixed4(double x) {
    std::string s = std::format("{:.4f}", x);
    return s == "-0.0000" ? "0.0000" : s;
}

Vec matvec(const Mat& M, const Vec& v) {
    Vec out(v.size(), 0.0);
    for (std::size_t j = 0; j < v.size(); ++j)
        for (std::size_t k = 0; k < v.size(); ++k) out[j] += M[j][k] * v[k];
    return out;
}

std::pair<double, Vec> power_iteration(const Mat& M, int iters) {
    const std::size_t d = M.size();
    Vec v(d, 1.0 / std::sqrt(static_cast<double>(d)));
    for (int t = 0; t < iters; ++t) {
        const Vec w = matvec(M, v);
        double norm = 0;
        for (double x : w) norm += x * x;
        norm = std::sqrt(norm);
        for (std::size_t j = 0; j < d; ++j) v[j] = w[j] / norm;
    }
    const Vec Mv = matvec(M, v);
    double lambda = 0;
    for (std::size_t j = 0; j < d; ++j) lambda += v[j] * Mv[j];
    std::size_t big = 0;
    for (std::size_t j = 1; j < d; ++j)
        if (std::abs(v[j]) > std::abs(v[big])) big = j;
    if (v[big] < 0)
        for (double& x : v) x = -x;
    return {lambda, v};
}

void print_vec(const char* label, const Vec& v) {
    std::cout << label;
    for (double x : v) std::cout << ' ' << fixed4(x);
    std::cout << '\n';
}

int main() {
    int n, d, iters;
    std::cin >> n >> d >> iters;
    Mat X(n, Vec(d));
    for (auto& row : X)
        for (double& v : row) std::cin >> v;

    Vec mean(d, 0.0);
    for (const auto& row : X)
        for (int j = 0; j < d; ++j) mean[j] += row[j] / n;
    for (auto& row : X)
        for (int j = 0; j < d; ++j) row[j] -= mean[j];
    Mat C(d, Vec(d, 0.0));
    for (const auto& row : X)
        for (int j = 0; j < d; ++j)
            for (int k = 0; k < d; ++k) C[j][k] += row[j] * row[k] / n;
    double trace = 0;
    for (int j = 0; j < d; ++j) trace += C[j][j];

    const auto [l1, v1] = power_iteration(C, iters);
    Mat C2 = C;
    for (int j = 0; j < d; ++j)
        for (int k = 0; k < d; ++k) C2[j][k] -= l1 * v1[j] * v1[k];
    const auto [l2, v2] = power_iteration(C2, iters);

    std::cout << "lambda " << fixed4(l1) << ' ' << fixed4(l2) << '\n';
    std::cout << "explained " << fixed4(l1 / trace) << ' ' << fixed4(l2 / trace) << '\n';
    print_vec("pc1", v1);
    print_vec("pc2", v2);
    for (const auto& row : X) {
        double z1 = 0, z2 = 0;
        for (int j = 0; j < d; ++j) {
            z1 += row[j] * v1[j];
            z2 += row[j] * v2[j];
        }
        std::cout << fixed4(z1) << ' ' << fixed4(z2) << '\n';
    }
}
```

```hint
Write power iteration once as a function of a matrix, returning `(λ, v)` with the sign already normalized; call it on
`C` and then on the deflated matrix.
```

```hint
Deflation subtracts the first component's contribution: `C2[j][k] = C[j][k] - λ1 * v1[j] * v1[k]`. On `C2`, the old top
eigenvector has eigenvalue (about) 0, so power iteration finds the next one.
```

```stdin
6 3 300
2 1 0
4 3 1
6 4 0
8 7 2
10 8 1
3 3 3
```

```expected
lambda 13.6631 1.2721
explained 0.9143 0.0851
pc1 0.7572 0.6522 0.0369
pc2 -0.2513 0.2388 0.9380
-4.8670 -1.0106
-2.0115 -0.0977
0.1182 -1.2996
3.6628 0.7901
5.7924 -0.4118
-2.6949 2.0296
```

```stdin
5 2 200
1 1
2 3
3 2
4 5
5 6
```

```expected
lambda 5.2257 0.2143
explained 0.9606 0.0394
pc1 0.5969 0.8023
pc2 0.8023 -0.5969
-3.1194 -0.1720
-0.9178 -0.5635
-1.1232 0.8357
1.8806 -0.1528
3.2798 0.0526
```

```stdin
4 3 300
3 0 0
-3 0 0
0 1 0
0 -1 0
```

```expected hidden
lambda 4.5000 0.5000
explained 0.9000 0.1000
pc1 1.0000 0.0000 0.0000
pc2 0.0000 1.0000 0.0000
3.0000 0.0000
-3.0000 0.0000
0.0000 1.0000
0.0000 -1.0000
```

```stdin
7 4 500
1 2 0 5
2 1 1 4
3 4 0 3
4 3 2 2
5 6 1 1
6 5 3 0
7 8 2 1
```

```expected hidden
lambda 11.2624 1.3486
explained 0.8788 0.1052
pc1 0.5909 0.6235 0.2121 -0.4659
pc2 -0.1665 0.6650 -0.6066 0.4026
-4.6462 0.9472
-4.0007 -0.8935
-1.2855 1.1390
-0.4280 -1.3083
2.2873 0.7241
3.1448 -1.7231
4.9282 1.1146
```
:::
