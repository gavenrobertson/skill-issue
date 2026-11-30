---
title: "ML Foundations: Challenges"
summary: Hard problems on evaluation and data handling - an exact ROC curve and AUC with ties, the best F1 threshold, a reproducible stratified split, a multi-class classification report, and a leakage-free preprocessing pipeline.
---

These problems are the unglamorous half of machine learning that decides whether a result can be trusted:
evaluating exactly, splitting reproducibly, preprocessing without leakage. Each comes with a precise
specification, an example and a bare skeleton. Hidden tests cover the edge cases: ties, empty classes,
missing values, divisions by zero.

Read the output format carefully. Where floating-point numbers are printed, the precision is fixed; where an
exact answer is possible (counts, fractions compared by cross-multiplication), the problem asks for it.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
int tp = 3, fp = 1, fn = 2;
double precision = tp / (tp + fp);
double recall = static_cast<double>(tp) / (tp + fn);
std::cout << precision << ' ' << recall;
```

- [ ] `0.75 0.6`
- [x] `0 0.6`
- [ ] `0.75 0`
- [ ] `0 0`

`tp / (tp + fp)` is `3 / 4` in **integer** arithmetic, which is `0`, and only then converted to `double`.
`recall` casts first, so it divides doubles: `0.6`. A metric that is always exactly 0 or 1 is a classic
sign of this bug.
:::

:::quiz
Positives score `0.8` and `0.5`; negatives score `0.5` and `0.2`. What is the ROC-AUC?

- [ ] `0.75`
- [x] `0.875`
- [ ] `1.0`
- [ ] `0.5`

There are 4 positive-negative pairs: `0.8 > 0.5`, `0.8 > 0.2` and `0.5 > 0.2` are wins, and `0.5 = 0.5` is a
tie worth one half. `(3 + 0.5) / 4 = 0.875`.
:::

## Problems

:::exercise ROC curve with ties {hard}
Compute a classifier's **ROC curve** and its **AUC** exactly.

Sort the examples by score, **highest first**. Sweep the threshold down through the distinct scores: at the
threshold equal to a score `s`, every example with score `>= s` is predicted positive. After each **group of
equal scores**, print the cumulative counts of false positives and true positives at that threshold. Before
the first group, print `0 0` (threshold above every score).

Then print the AUC: the probability that a random positive scores higher than a random negative, counting
ties as one half. Compute it in `O(n log n)` with the ranking formula (or by the trapezoid rule over the
curve, which gives the same value).

**Input:** `n` (`1 <= n <= 200000`), then `n` lines `label score` (`label` is `0` or `1`).
**Output:**

```
P p N q
0 0
FP TP        (one line per distinct score, from the highest score to the lowest)
...
AUC x
```

`p` and `q` are the numbers of positives and negatives, and `x` is printed with `std::format("{:.6f}")`. If
`p` or `q` is 0, the last line is `AUC undefined` instead.

```cpp starter
#include <algorithm>
#include <format>
#include <iostream>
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
#include <vector>

struct Example {
    double score;
    int label;
};

int main() {
    int n;
    std::cin >> n;
    std::vector<Example> data(n);
    for (auto& e : data) std::cin >> e.label >> e.score;

    // highest score first
    std::sort(data.begin(), data.end(), [](const Example& a, const Example& b) { return a.score > b.score; });
    long long P = 0, N = 0;
    for (const auto& e : data) (e.label == 1 ? P : N) += 1;
    std::cout << "P " << P << " N " << N << '\n' << "0 0\n";

    // Sweep tie groups. Each group moves the curve from (fp, tp) to (fp + dn, tp + dp); the area under that
    // segment (a trapezoid, in units of pairs) is dn * (tp + dp / 2). Doubling keeps everything integral.
    long long tp = 0, fp = 0, area2 = 0;
    for (std::size_t i = 0; i < data.size();) {
        std::size_t j = i;
        long long dp = 0, dn = 0;
        while (j < data.size() && data[j].score == data[i].score) {
            (data[j].label == 1 ? dp : dn) += 1;
            ++j;
        }
        area2 += dn * (2 * tp + dp);
        tp += dp;
        fp += dn;
        std::cout << fp << ' ' << tp << '\n';
        i = j;
    }
    if (P == 0 || N == 0) std::cout << "AUC undefined\n";
    else std::cout << std::format("AUC {:.6f}\n", static_cast<double>(area2) / static_cast<double>(2 * P * N));
}
```

```hint
Sort once (descending), then walk the array in **groups** of equal scores: `j` advances while
`data[j].score == data[i].score`. Print after the whole group, not after every example: tied examples can't
be separated by any threshold.
```

```hint
For the AUC, each group moves the curve right by `dn` (negatives) and up by `dp` (positives). The area under
that segment, counted in positive-negative pairs, is `dn * tp + dn * dp / 2`: every negative in the group is
beaten by the `tp` positives above it, and ties with the `dp` positives in its own group. Keep twice the area
in a `long long` to stay exact.
```

```stdin
10
1 0.9
1 0.8
0 0.7
1 0.6
0 0.55
1 0.55
0 0.4
0 0.3
1 0.2
0 0.1
```

```expected
P 5 N 5
0 0
0 1
0 2
1 2
1 3
2 4
3 4
4 4
4 5
5 5
AUC 0.740000
```

```stdin
4
0 0.5
1 0.5
1 0.5
0 0.5
```

```expected
P 2 N 2
0 0
2 2
AUC 0.500000
```

```stdin
3
1 0.2
1 0.9
1 0.4
```

```expected hidden
P 3 N 0
0 0
0 1
0 2
0 3
AUC undefined
```

```stdin
6
0 3
0 2
0 1
1 0
1 -1
1 -2
```

```expected hidden
P 3 N 3
0 0
1 0
2 0
3 0
3 1
3 2
3 3
AUC 0.000000
```

```stdin
14
1 0.71
0 0.42
1 0.42
1 0.88
0 0.13
0 0.42
1 0.66
0 0.71
1 0.05
0 0.29
1 0.97
0 0.66
1 0.42
0 0.01
```

```expected hidden
P 7 N 7
0 0
0 1
0 2
1 3
2 4
4 6
5 6
6 6
6 7
7 7
AUC 0.714286
```

```stdin
7
1 1
0 0
0 0
0 0
1 0
0 1
0 0
```

```expected hidden
P 2 N 5
0 0
1 1
5 2
AUC 0.650000
```

```checks
must std::sort :: Sort the scores: the ranking/sweep algorithm is O(n log n).
```
:::

:::exercise Best F1 threshold {hard}
Choose the decision threshold that maximizes the F1 score.

The candidate thresholds are the **distinct scores** in the data. At threshold `t`, an example is predicted
positive when its score is `>= t`; this gives counts TP, FP, FN and `F1 = 2 TP / (2 TP + FP + FN)`. Find the
threshold with the **highest F1**. Compare F1 values **exactly** (they are fractions of integers: compare
`a/b` and `c/d` as `a * d` and `c * b`), and among equal F1 values choose the **highest** threshold.

**Input:** `n` (`1 <= n <= 200000`), then `n` lines `label score`. Scores have at most 3 decimals.
**Output:** `threshold T precision P recall R f1 F`, with `T` printed with `std::format("{:.3f}")` and
`P`, `R`, `F` with `std::format("{:.4f}")`. If there are no positive labels, print `no positives`.

```cpp starter
#include <algorithm>
#include <format>
#include <iostream>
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
#include <vector>

struct Example {
    double score;
    int label;
};

int main() {
    int n;
    std::cin >> n;
    std::vector<Example> data(n);
    long long P = 0;
    for (auto& e : data) {
        std::cin >> e.label >> e.score;
        P += e.label == 1;
    }
    if (P == 0) {
        std::cout << "no positives\n";
        return 0;
    }
    std::sort(data.begin(), data.end(), [](const Example& a, const Example& b) { return a.score > b.score; });

    long long tp = 0, fp = 0;
    long long best_num = -1, best_den = 1, best_tp = 0, best_fp = 0;
    double best_t = 0;
    for (std::size_t i = 0; i < data.size();) {
        std::size_t j = i;
        while (j < data.size() && data[j].score == data[i].score) {
            (data[j].label == 1 ? tp : fp) += 1;
            ++j;
        }
        // F1 = 2tp / (2tp + fp + fn), fn = P - tp; thresholds are visited from high to low,
        // so a strictly greater F1 is needed to replace the current (higher) threshold
        const long long num = 2 * tp, den = 2 * tp + fp + (P - tp);
        if (num * best_den > best_num * den) {
            best_num = num;
            best_den = den;
            best_tp = tp;
            best_fp = fp;
            best_t = data[i].score;
        }
        i = j;
    }
    const double precision = static_cast<double>(best_tp) / static_cast<double>(best_tp + best_fp);
    const double recall = static_cast<double>(best_tp) / static_cast<double>(P);
    std::cout << std::format("threshold {:.3f} precision {:.4f} recall {:.4f} f1 {:.4f}\n", best_t, precision, recall,
                             static_cast<double>(best_num) / static_cast<double>(best_den));
}
```

```hint
Sort by score descending and sweep tie groups, as for the ROC curve. After each group you know TP and FP for
the threshold equal to that group's score; `FN = P - TP`.
```

```hint
Comparing F1 values as doubles can make two mathematically equal values look different. Keep F1 as the
fraction `2TP / (2TP + FP + FN)` and compare `a/b > c/d` as `a * d > c * b` with `long long`.
```

```hint
Visiting thresholds from high to low and replacing the best only on a **strictly** greater F1 keeps the
highest threshold among ties.
```

```stdin
8
1 0.9
1 0.8
0 0.7
1 0.4
0 0.3
0 0.6
1 0.5
0 0.1
```

```expected
threshold 0.400 precision 0.6667 recall 1.0000 f1 0.8000
```

```stdin
4
0 0.3
0 0.6
0 0.1
0 0.9
```

```expected
no positives
```

```stdin
6
1 0.9
0 0.8
1 0.7
0 0.6
1 0.5
0 0.4
```

```expected hidden
threshold 0.500 precision 0.6000 recall 1.0000 f1 0.7500
```

```stdin
5
1 0.25
1 0.25
0 0.25
1 0.1
0 0.05
```

```expected hidden
threshold 0.100 precision 0.7500 recall 1.0000 f1 0.8571
```

```stdin
1
1 0.5
```

```expected hidden
threshold 0.500 precision 1.0000 recall 1.0000 f1 1.0000
```
:::

:::exercise Stratified split {hard}
A plain shuffled split can, by bad luck, put almost all examples of a rare class in the test set.
A **stratified** split splits each class separately, so the class proportions in the training and test sets
match the whole dataset.

Implement it reproducibly with the track's `Rng` and Fisher-Yates `shuffle` (lesson 3), exactly as follows:

1. Create **one** `Rng` seeded with `s`.
2. For each distinct label, in **increasing** label order: collect the indices of its examples in increasing
   order, shuffle that list with the (same, continuing) generator, and put the first `c * p / 100` indices
   (integer division, `c` = the class size) in the test set and the rest in the training set.

**Input:** `n s p` (`n >= 1`, seed `s`, test percentage `0 <= p <= 100`), then `n` labels (non-negative
integers).
**Output:** one line per class, in increasing label order: `class L: train a test b`; then the training
indices and the test indices, each sorted increasingly:

```
train: i1 i2 ...
test: j1 j2 ...
```

A set with no indices prints just its label (`test:`).

```cpp starter
#include <cstdint>
#include <iostream>
#include <map>
#include <vector>

int main() {
    std::size_t n, p;
    std::uint64_t seed;
    std::cin >> n >> seed >> p;
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <map>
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

void print_set(const char* label, std::vector<std::size_t> v) {
    std::sort(v.begin(), v.end());
    std::cout << label;
    for (std::size_t i : v) std::cout << ' ' << i;
    std::cout << '\n';
}

int main() {
    std::size_t n, p;
    std::uint64_t seed;
    std::cin >> n >> seed >> p;
    std::map<long long, std::vector<std::size_t>> by_class;   // label -> indices, increasing
    for (std::size_t i = 0; i < n; ++i) {
        long long label;
        std::cin >> label;
        by_class[label].push_back(i);
    }

    Rng rng(seed);
    std::vector<std::size_t> train, test;
    for (auto& [label, idx] : by_class) {
        shuffle(idx, rng);
        const std::size_t n_test = idx.size() * p / 100;
        test.insert(test.end(), idx.begin(), idx.begin() + static_cast<std::ptrdiff_t>(n_test));
        train.insert(train.end(), idx.begin() + static_cast<std::ptrdiff_t>(n_test), idx.end());
        std::cout << "class " << label << ": train " << idx.size() - n_test << " test " << n_test << '\n';
    }
    print_set("train:", train);
    print_set("test:", test);
}
```

```hint
A `std::map<label, std::vector<index>>` gives you the classes in increasing order, and pushing indices while
reading keeps each list in increasing order before the shuffle.
```

```hint
Use a single generator for all classes: the second class's shuffle continues where the first one's stopped.
Seeding a new `Rng` per class gives a different (wrong) answer.
```

```stdin
10 7 30
0 1 0 0 1 0 0 1 0 0
```

```expected
class 0: train 5 test 2
class 1: train 3 test 0
train: 0 1 2 3 4 5 6 7
test: 8 9
```

```stdin
6 1 50
2 2 5 5 5 5
```

```expected
class 2: train 1 test 1
class 5: train 2 test 2
train: 1 2 5
test: 0 3 4
```

```stdin
5 3 0
1 0 1 0 1
```

```expected hidden
class 0: train 2 test 0
class 1: train 3 test 0
train: 0 1 2 3 4
test:
```

```stdin
12 2024 25
3 1 3 3 0 1 3 0 3 3 1 3
```

```expected hidden
class 0: train 2 test 0
class 1: train 3 test 0
class 3: train 6 test 1
train: 0 1 3 4 5 6 7 8 9 10 11
test: 2
```

```stdin
4 9 100
7 7 7 7
```

```expected hidden
class 7: train 0 test 4
train:
test: 0 1 2 3
```

```checks
must 0x9e3779b97f4a7c15 :: Use the track's splitmix64 Rng.
mustnot std::shuffle :: Use the track's Fisher-Yates shuffle, not std::shuffle.
```
:::

:::exercise Classification report {hard}
Write the multi-class **classification report** that ML libraries print after evaluating a model.

**Input:** `K n` (`K >= 2` classes, `n >= 1` examples), then `n` lines `actual predicted` (each in
`0..K-1`).
**Output:**

1. `confusion:` and then `K` lines with the confusion matrix (row = actual class, column = predicted class),
   counts separated by single spaces;
2. one line per class `c`: `class c: precision P recall R f1 F support S`, where `S` is the number of examples
   whose actual class is `c`;
3. `accuracy A`, `macro f1 M` (the plain average of the per-class F1 values) and `weighted f1 W` (per-class F1
   weighted by support / n).

All non-integer values are printed with `std::format("{:.4f}")`. A ratio with a zero denominator is `0`, and F1
is `0` when precision + recall is `0`.

```cpp starter
#include <format>
#include <iostream>
#include <vector>

int main() {
    int K, n;
    std::cin >> K >> n;
}
```

```cpp solution
#include <format>
#include <iostream>
#include <vector>

double ratio(long long a, long long b) { return b == 0 ? 0.0 : static_cast<double>(a) / static_cast<double>(b); }

int main() {
    int K, n;
    std::cin >> K >> n;
    std::vector<std::vector<long long>> cm(K, std::vector<long long>(K, 0));
    for (int i = 0; i < n; ++i) {
        int actual, predicted;
        std::cin >> actual >> predicted;
        ++cm[actual][predicted];
    }

    std::cout << "confusion:\n";
    for (int r = 0; r < K; ++r) {
        for (int c = 0; c < K; ++c) std::cout << (c ? " " : "") << cm[r][c];
        std::cout << '\n';
    }

    long long correct = 0;
    double macro = 0, weighted = 0;
    for (int c = 0; c < K; ++c) {
        long long row = 0, col = 0;   // support (actual c) and predicted-as-c counts
        for (int k = 0; k < K; ++k) {
            row += cm[c][k];
            col += cm[k][c];
        }
        correct += cm[c][c];
        const double precision = ratio(cm[c][c], col), recall = ratio(cm[c][c], row);
        const double f1 = precision + recall == 0 ? 0.0 : 2 * precision * recall / (precision + recall);
        macro += f1 / K;
        weighted += f1 * static_cast<double>(row) / n;
        std::cout << std::format("class {}: precision {:.4f} recall {:.4f} f1 {:.4f} support {}\n", c, precision,
                                 recall, f1, row);
    }
    std::cout << std::format("accuracy {:.4f}\nmacro f1 {:.4f}\nweighted f1 {:.4f}\n", ratio(correct, n), macro,
                             weighted);
}
```

```hint
Build the `K × K` count matrix first; everything else comes from it. For class `c`, TP is `cm[c][c]`, the row
sum is its support (TP + FN) and the column sum is everything predicted as `c` (TP + FP).
```

```hint
A class that never appears and is never predicted has support 0 and F1 0, and it still counts in the macro
average (that is what "every class counts equally" means).
```

```stdin
3 10
0 0
0 0
0 1
1 1
1 1
1 2
2 2
2 2
2 0
2 2
```

```expected
confusion:
2 1 0
0 2 1
1 0 3
class 0: precision 0.6667 recall 0.6667 f1 0.6667 support 3
class 1: precision 0.6667 recall 0.6667 f1 0.6667 support 3
class 2: precision 0.7500 recall 0.7500 f1 0.7500 support 4
accuracy 0.7000
macro f1 0.6944
weighted f1 0.7000
```

```stdin
2 4
0 0
0 0
1 0
1 0
```

```expected
confusion:
2 0
2 0
class 0: precision 0.5000 recall 1.0000 f1 0.6667 support 2
class 1: precision 0.0000 recall 0.0000 f1 0.0000 support 2
accuracy 0.5000
macro f1 0.3333
weighted f1 0.3333
```

```stdin
4 6
0 0
1 1
1 1
3 3
3 1
0 3
```

```expected hidden
confusion:
1 0 0 1
0 2 0 0
0 0 0 0
0 1 0 1
class 0: precision 1.0000 recall 0.5000 f1 0.6667 support 2
class 1: precision 0.6667 recall 1.0000 f1 0.8000 support 2
class 2: precision 0.0000 recall 0.0000 f1 0.0000 support 0
class 3: precision 0.5000 recall 0.5000 f1 0.5000 support 2
accuracy 0.6667
macro f1 0.4917
weighted f1 0.6556
```

```stdin
2 1
1 1
```

```expected hidden
confusion:
0 0
0 1
class 0: precision 0.0000 recall 0.0000 f1 0.0000 support 0
class 1: precision 1.0000 recall 1.0000 f1 1.0000 support 1
accuracy 1.0000
macro f1 0.5000
weighted f1 1.0000
```
:::

:::exercise Leakage-free preprocessing {hard}
Real datasets have missing values. Build a preprocessing **pipeline** that learns everything from the
training rows only and then transforms the test rows, in this order:

1. **Impute.** For each feature, compute the mean of the training values that are **not** missing (or `0` if
   all of them are missing). Replace every missing value, in both the training and the test rows, by it.
2. **Standardize.** On the imputed training rows, compute each feature's mean `μ` and **population**
   standard deviation `σ`. Transform each test value to `(x - μ) / σ`, or `0` if `σ == 0`.
3. **Clip** each transformed test value to `[-3, 3]`.

**Input:** `n m d`, then `n` training rows and `m` test rows of `d` values each. A value is a number or `?`
(missing).
**Output:** `impute: ...` (the `d` impute values), `std: ...` (the `d` standard deviations of step 2), then
the `m` transformed test rows. Every number is printed with `std::format("{:.3f}")` and separated by single
spaces; print `0.000` instead of `-0.000`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t n, m, d;
    std::cin >> n >> m >> d;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <optional>
#include <string>
#include <vector>

using Row = std::vector<std::optional<double>>;

std::string fixed3(double x) {
    std::string s = std::format("{:.3f}", x);
    return s == "-0.000" ? "0.000" : s;
}

std::vector<Row> read_rows(std::size_t count, std::size_t d) {
    std::vector<Row> rows(count, Row(d));
    for (auto& row : rows)
        for (auto& v : row) {
            std::string tok;
            std::cin >> tok;
            if (tok != "?") v = std::stod(tok);
        }
    return rows;
}

void print(const char* label, const std::vector<double>& v) {
    if (label) std::cout << label << ' ';
    for (std::size_t j = 0; j < v.size(); ++j) std::cout << (j ? " " : "") << fixed3(v[j]);
    std::cout << '\n';
}

int main() {
    std::size_t n, m, d;
    std::cin >> n >> m >> d;
    const auto train = read_rows(n, d);
    const auto test = read_rows(m, d);

    // 1. impute values from the observed training values
    std::vector<double> impute(d, 0.0);
    for (std::size_t j = 0; j < d; ++j) {
        double sum = 0;
        int count = 0;
        for (const auto& row : train)
            if (row[j]) {
                sum += *row[j];
                ++count;
            }
        if (count) impute[j] = sum / count;
    }

    // 2. standardization statistics on the imputed training data
    std::vector<double> mu(d, 0.0), sd(d, 0.0);
    for (std::size_t j = 0; j < d; ++j) {
        for (const auto& row : train) mu[j] += row[j].value_or(impute[j]);
        mu[j] /= static_cast<double>(n);
        for (const auto& row : train) {
            const double x = row[j].value_or(impute[j]);
            sd[j] += (x - mu[j]) * (x - mu[j]);
        }
        sd[j] = std::sqrt(sd[j] / static_cast<double>(n));
    }

    print("impute:", impute);
    print("std:", sd);
    for (const auto& row : test) {
        std::vector<double> z(d);
        for (std::size_t j = 0; j < d; ++j) {
            const double x = row[j].value_or(impute[j]);
            z[j] = sd[j] == 0 ? 0.0 : std::clamp((x - mu[j]) / sd[j], -3.0, 3.0);
        }
        print(nullptr, z);
    }
}
```

```hint
Read every value as a `std::string`; `"?"` is missing, anything else goes through `std::stod`. A
`std::optional<double>` per cell keeps "missing" explicit.
```

```hint
After imputing with the mean, the column's mean doesn't change, but its standard deviation **shrinks**
(the imputed values sit exactly at the mean). Compute `σ` on the imputed column, as specified, not on the
observed values only.
```

```stdin
4 2 2
1 10
2 ?
? 30
5 40
?  ?
4 25
```

```expected
impute: 2.667 26.667
std: 1.472 10.801
0.000 0.000
0.906 -0.154
```

```stdin
3 1 3
? 1 7
? 2 7
? 3 7
5 ? 100
```

```expected hidden
impute: 0.000 2.000 7.000
std: 0.000 0.816 0.000
0.000 0.000 0.000
```

```stdin
5 3 1
0
0
0
0
1
2
-4
?
```

```expected hidden
impute: 0.200
std: 0.400
3.000
-3.000
0.000
```
:::
