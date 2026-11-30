---
title: Classification Metrics
summary: Judging a classifier beyond accuracy - the confusion matrix, precision, recall and F1, multi-class averaging, decision thresholds, the ROC curve, and ROC-AUC computed exactly by ranking.
---

## Losses train, metrics judge

A loss function has to be smooth so that training can follow it. The numbers you **report** don't: they
should answer the question the application asks, in terms a person understands. "The model catches 93% of
the frauds, and 2% of its alarms are false" is a metric statement. This lesson covers the standard metrics
for classifiers, and computes each one exactly.

## Accuracy and its blind spot

**Accuracy** is the fraction of examples classified correctly. It is the obvious metric, and it is
misleading whenever the classes are **imbalanced**. If 1 transaction in 1 000 is fraudulent, the model "never
fraud" is 99.9% accurate and completely useless. We need to look at the two kinds of mistakes separately.

## The confusion matrix

For a binary problem, call class `1` **positive** (the thing we are looking for: fraud, disease, spam) and
class `0` **negative**. Each prediction falls into one of four cells:

| | predicted positive | predicted negative |
| --- | --- | --- |
| **actually positive** | TP (true positive) | FN (false negative, a "miss") |
| **actually negative** | FP (false positive, a "false alarm") | TN (true negative) |

Accuracy is `(TP + TN) / n`. The useful metrics are ratios inside the table:

| Metric | Formula | Question it answers |
| --- | --- | --- |
| **precision** | `TP / (TP + FP)` | of the alarms raised, how many were real? |
| **recall** (sensitivity, TPR) | `TP / (TP + FN)` | of the real positives, how many did we catch? |
| **specificity** (TNR) | `TN / (TN + FP)` | of the real negatives, how many did we leave alone? |
| **false positive rate** (FPR) | `FP / (FP + TN)` | of the real negatives, how many raised an alarm? (`1 -` specificity) |

The "never fraud" model has recall 0: it catches nothing. A model that flags *everything* has recall 1 and
terrible precision. Precision and recall pull in opposite directions, and the **F1 score** combines them
into one number with the **harmonic mean**:

```
F1 = 2 * precision * recall / (precision + recall) = 2 TP / (2 TP + FP + FN)
```

The harmonic mean is dragged down by the smaller value: precision 1.0 with recall 0.01 gives F1 ≈ 0.02, while
the ordinary average would be a flattering 0.505. F1 is high only when both are high.

**Zero divisions.** If the model never predicts positive, precision is `0 / 0`. Libraries differ (some warn,
some return 0); this track uses the common convention that **a ratio with a zero denominator is 0**, and F1 is
0 when precision and recall are both 0.

## Multi-class problems

With `K` classes, the confusion matrix is `K × K`: row = actual class, column = predicted class, and the
diagonal holds the correct predictions. Each class `c` gets its own precision (column `c`: diagonal over the
column sum) and recall (row `c`: diagonal over the row sum), by treating `c` as "positive" and everything else as
"negative". Two ways to summarize them:

- **macro average**: the plain average of the per-class values. Every class counts equally, so a rare class
  that the model ignores pulls the score down hard;
- **micro average**: pool all the TP, FP and FN counts, then compute one ratio. For single-label multi-class
  classification, micro-averaged precision, recall and F1 all equal the **accuracy** (every mistake is one
  FP for the predicted class and one FN for the actual one).

## Thresholds

Most classifiers output a **score** (often a probability) rather than a class, and you turn it into a decision
with a **threshold**: predict positive when `score >= t`. The threshold is a dial: lowering it catches more
positives (higher recall) but raises more false alarms (lower precision). `t = 0.5` is only a default; a cancer
screening test should use a low threshold (misses are terrible), a spam filter a high one (losing a real email
is worse than seeing one spam).

## The ROC curve and AUC

To judge the **scores themselves**, independently of any threshold, sweep the threshold from above the highest
score down to below the lowest. Each threshold gives a point `(FPR, TPR)`. Joining the points from `(0, 0)` (flag
nothing) to `(1, 1)` (flag everything) draws the **ROC curve** (receiver operating characteristic, a name from
radar engineering). A perfect model's curve goes straight up to `(0, 1)`, then across; random scores give the
diagonal.

The **area under the ROC curve**, **ROC-AUC**, summarizes the curve as one number, and it has a beautiful
meaning:

> AUC is the probability that a randomly chosen positive example gets a **higher score** than a randomly chosen
> negative one, counting ties as one half.

So AUC 1.0 means every positive outranks every negative, 0.5 is no better than coin flipping, and 0.0 means the
ranking is perfectly backwards. It only depends on the **order** of the scores, not their values: squaring all
scores, or any other strictly increasing transformation, leaves it unchanged.

### Computing AUC exactly

The definition gives a direct algorithm: compare every positive with every negative, count a **win** when the
positive's score is higher and a **tie** when they're equal:

```
AUC = (wins + ties / 2) / (P * N)
```

where `P` and `N` are the numbers of positives and negatives. That is `O(P · N)` comparisons, fine for a
thousand examples, far too slow for a million.

**Ranking** does it in `O(n log n)`. Sort all `n` scores in increasing order and give them ranks `1, 2, ..., n`;
equal scores all get the **average** of the ranks they occupy (scores `0.3, 0.5, 0.5, 0.9` get ranks
`1, 2.5, 2.5, 4`). Let `R` be the sum of the positives' ranks. Then

```
AUC = (R - P (P + 1) / 2) / (P * N)
```

Why? A positive with rank `r` has `r - 1` examples below it, which are either negatives (wins) or other
positives. Summing `r - 1` over all positives counts every positive-negative win, plus every positive-positive
pair once: `P (P - 1) / 2` pairs. So `R - P - P(P-1)/2 = R - P(P+1)/2` is exactly the number of wins. Average
ranks make a tied positive-negative pair contribute exactly one half. (This is the **Mann-Whitney U**
statistic from classical statistics, divided by `P · N`.)

Everything here is exact if you keep twice the ranks as integers: a tie group occupying ranks `a..b` has average
rank `(a + b) / 2`, so its doubled rank `a + b` is an integer. Then `AUC = (2R - P(P+1)) / (2 P N)` is a ratio of
two integers, computed with no rounding until the final division.

```cpp run
#include <algorithm>
#include <format>
#include <iostream>
#include <vector>

struct Example { double score; int label; };

// AUC by comparing all positive-negative pairs: O(P * N)
double auc_pairs(const std::vector<Example>& data) {
    long long wins2 = 0, P = 0, N = 0;   // wins2 counts a win as 2 and a tie as 1
    for (const auto& a : data) {
        if (a.label != 1) continue;
        ++P;
        for (const auto& b : data)
            if (b.label == 0) wins2 += a.score > b.score ? 2 : a.score == b.score ? 1 : 0;
    }
    for (const auto& e : data) N += e.label == 0;
    return static_cast<double>(wins2) / static_cast<double>(2 * P * N);
}

// AUC by ranking: O(n log n), ties get average ranks
double auc_rank(std::vector<Example> data) {
    std::sort(data.begin(), data.end(), [](const Example& a, const Example& b) { return a.score < b.score; });
    long long rank2_pos = 0, P = 0;   // sum of doubled ranks of the positives
    for (std::size_t i = 0; i < data.size();) {
        std::size_t j = i;
        while (j < data.size() && data[j].score == data[i].score) ++j;   // [i, j) is a tie group
        const long long doubled_rank = static_cast<long long>(i + 1 + j);   // ranks i+1 .. j, average (i+1+j)/2
        for (std::size_t k = i; k < j; ++k)
            if (data[k].label == 1) { rank2_pos += doubled_rank; ++P; }
        i = j;
    }
    const long long N = static_cast<long long>(data.size()) - P;
    return static_cast<double>(rank2_pos - P * (P + 1)) / static_cast<double>(2 * P * N);
}

int main() {
    const std::vector<Example> data{{0.9, 1}, {0.8, 1}, {0.7, 0}, {0.6, 1}, {0.55, 0},
                                    {0.55, 1}, {0.4, 0}, {0.3, 0}, {0.2, 1}, {0.1, 0}};
    std::cout << std::format("pairs {:.4f}, ranking {:.4f}\n", auc_pairs(data), auc_rank(data));
}
```

```output
pairs 0.7400, ranking 0.7400
```

Let's check by hand: the positives are `0.9, 0.8, 0.6, 0.55, 0.2` and the negatives `0.7, 0.55, 0.4, 0.3, 0.1`. The
positive `0.9` beats all 5 negatives, `0.8` all 5, `0.6` beats 4, `0.55` beats 3 and ties 1, `0.2` beats 1. That
is `18` wins and `1` tie out of `25` pairs: `(18 + 0.5) / 25 = 0.74`.

> **Note:** AUC is undefined when there are no positives or no negatives (`P · N = 0`): there are no pairs to
> compare. Check for it rather than dividing by zero.

:::quiz
A test set has 990 negatives and 10 positives. Model A predicts "negative" for everything. Which statements
are true? (Select all that apply.)

- [x] A's accuracy is 99%.
- [x] A's recall is 0.
- [ ] A's precision is 1, since it makes no false alarms.
- [x] A's F1 score is 0 (with the zero-division convention of this lesson).

A gets all 990 negatives right (99% accuracy) and catches none of the positives (recall `0 / 10 = 0`). It
makes no positive predictions, so precision is `0 / 0`, which the convention defines as 0, and F1 is 0.
:::

:::quiz
A model's scores give ROC-AUC 0.8 on a test set. You replace every score `s` by `1 / (1 + exp(-10 s))`. What is
the new AUC?

- [ ] Higher than 0.8: the scores are more spread out.
- [x] Exactly 0.8.
- [ ] Lower than 0.8: the scores are squashed into (0, 1).
- [ ] 0.2.

The transformation is strictly increasing, so it preserves the order of all scores (and which ones are tied).
AUC depends only on the order.
:::

:::exercise Binary confusion matrix {easy}
Read actual and predicted labels (each `0` or `1`) and print the confusion matrix counts and the accuracy.

**Input:** `n`, then `n` lines `actual predicted`.
**Output:**

```
TP a FP b
FN c TN d
accuracy k/n
```

where `k = TP + TN`.

```cpp starter
#include <iostream>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <iostream>

int main() {
    int n;
    std::cin >> n;
    int tp = 0, fp = 0, fn = 0, tn = 0;
    for (int i = 0; i < n; ++i) {
        int actual, predicted;
        std::cin >> actual >> predicted;
        if (actual == 1 && predicted == 1) ++tp;
        else if (actual == 0 && predicted == 1) ++fp;
        else if (actual == 1 && predicted == 0) ++fn;
        else ++tn;
    }
    std::cout << "TP " << tp << " FP " << fp << '\n'
              << "FN " << fn << " TN " << tn << '\n'
              << "accuracy " << tp + tn << '/' << n << '\n';
}
```

```hint
"True/false" says whether the prediction was right; "positive/negative" is what was **predicted**. A false
negative is an actual positive predicted negative.
```

```stdin
6
1 1
0 1
1 0
0 0
1 1
0 0
```

```expected
TP 2 FP 1
FN 1 TN 2
accuracy 4/6
```

```stdin
3
0 0
0 0
0 1
```

```expected hidden
TP 0 FP 1
FN 0 TN 2
accuracy 2/3
```

```stdin
2
1 1
1 1
```

```expected hidden
TP 2 FP 0
FN 0 TN 0
accuracy 2/2
```
:::

:::exercise Precision, recall and F1 {medium}
A classifier outputs scores; it predicts positive when `score >= t`. Compute its precision, recall and F1
score at the threshold `t`.

Use the lesson's convention: a ratio with a zero denominator is `0`, and F1 is `0` when precision + recall is
`0`.

**Input:** `n t`, then `n` lines `label score` (labels are `0` or `1`).
**Output:** `precision P recall R f1 F`, each value with `std::format("{:.4f}")`.

```cpp starter
#include <format>
#include <iostream>

int main() {
    int n;
    double t;
    std::cin >> n >> t;
}
```

```cpp solution
#include <format>
#include <iostream>

double ratio(int a, int b) { return b == 0 ? 0.0 : static_cast<double>(a) / b; }

int main() {
    int n;
    double t;
    std::cin >> n >> t;
    int tp = 0, fp = 0, fn = 0;
    for (int i = 0; i < n; ++i) {
        int label;
        double score;
        std::cin >> label >> score;
        const bool predicted = score >= t;
        if (predicted && label == 1) ++tp;
        else if (predicted && label == 0) ++fp;
        else if (!predicted && label == 1) ++fn;
    }
    const double precision = ratio(tp, tp + fp), recall = ratio(tp, tp + fn);
    const double f1 = precision + recall == 0 ? 0.0 : 2 * precision * recall / (precision + recall);
    std::cout << std::format("precision {:.4f} recall {:.4f} f1 {:.4f}\n", precision, recall, f1);
}
```

```hint
Count TP, FP and FN at the threshold, then use a helper `ratio(a, b)` that returns 0 when `b == 0`.
```

```stdin
8 0.5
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
precision 0.6000 recall 0.7500 f1 0.6667
```

```stdin
3 0.95
1 0.9
0 0.2
1 0.5
```

```expected hidden
precision 0.0000 recall 0.0000 f1 0.0000
```

```stdin
4 0
0 0.1
1 0.2
0 0.3
0 0.4
```

```expected hidden
precision 0.2500 recall 1.0000 f1 0.4000
```
:::

:::exercise AUC as an exact fraction {medium}
Compute ROC-AUC from its definition by comparing every positive with every negative, and print it both as a
**reduced fraction** and as a decimal.

Count a pair as `2` when the positive's score is higher, `1` when the scores are equal and `0` otherwise; with
`S` the total, `AUC = S / (2 P N)`. Reduce the fraction `S / (2PN)` by their greatest common divisor
(`std::gcd` in `<numeric>`).

**Input:** `n`, then `n` lines `label score`.
**Output:** `AUC = a/b = x` with `x` printed with `std::format("{:.4f}")`, or `AUC undefined` if there are no
positives or no negatives. If the AUC is 0, print `AUC = 0/1 = 0.0000`.

```cpp starter
#include <format>
#include <iostream>
#include <numeric>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <format>
#include <iostream>
#include <numeric>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<double> pos, neg;
    for (int i = 0; i < n; ++i) {
        int label;
        double score;
        std::cin >> label >> score;
        (label == 1 ? pos : neg).push_back(score);
    }
    if (pos.empty() || neg.empty()) {
        std::cout << "AUC undefined\n";
        return 0;
    }
    long long s = 0;
    for (double p : pos)
        for (double q : neg) s += p > q ? 2 : p == q ? 1 : 0;
    long long den = 2LL * static_cast<long long>(pos.size()) * static_cast<long long>(neg.size());
    const long long g = std::gcd(s, den);   // gcd(0, den) == den, which gives 0/1
    std::cout << std::format("AUC = {}/{} = {:.4f}\n", s / g, den / g, static_cast<double>(s) / static_cast<double>(den));
}
```

```hint
Split the scores into a vector of positives and a vector of negatives first; then two nested loops visit
every pair once.
```

```hint
`std::gcd(0, b)` is `b`, so dividing by it turns `0/b` into `0/1` automatically.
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
AUC = 37/50 = 0.7400
```

```stdin
4
1 0.5
0 0.5
1 0.5
0 0.5
```

```expected
AUC = 1/2 = 0.5000
```

```stdin
3
0 0.9
1 0.1
1 0.2
```

```expected hidden
AUC = 0/1 = 0.0000
```

```stdin
3
1 0.3
1 0.7
1 0.1
```

```expected hidden
AUC undefined
```

```stdin
5
1 3
0 1
1 2
0 2
1 1
```

```expected hidden
AUC = 2/3 = 0.6667
```
:::
