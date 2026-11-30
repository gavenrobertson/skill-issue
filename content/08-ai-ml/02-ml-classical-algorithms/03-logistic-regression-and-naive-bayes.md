---
title: Logistic Regression and Naive Bayes
summary: Two probabilistic classifiers - logistic regression (a linear score squashed by the sigmoid, trained by gradient descent on cross-entropy) and naive Bayes (Bayes' rule plus an independence assumption, computed with log-probabilities), with the probability you need for both.
---

## From scores to probabilities

Linear regression outputs any real number. For classification we want a **probability**: a number in
`(0, 1)` that says how likely class 1 is. Both classifiers in this lesson produce one, from opposite directions:

- **logistic regression** models `P(class | features)` directly (a **discriminative** model);
- **naive Bayes** models how each class **generates** features, `P(features | class)`, and turns that around
  with Bayes' rule (a **generative** model).

## Logistic regression

Compute a linear score exactly as in linear regression, then squash it into `(0, 1)` with the **sigmoid**
(also called the logistic function):

```
z = w · x + b                    (the score, or "logit")
p = σ(z) = 1 / (1 + e^(-z))      (the probability of class 1)
```

The sigmoid's shape is an "S": very negative `z` gives `p ≈ 0`, very positive `z` gives `p ≈ 1`, and
`σ(0) = 0.5`. It is symmetric, `σ(-z) = 1 - σ(z)`. Predicting class 1 when `p >= 0.5` is the same as predicting
it when `z >= 0`, so the **decision boundary** `w · x + b = 0` is a straight line (a plane in more dimensions):
logistic regression is a **linear classifier**. The score has a neat interpretation too: `z` is the **log-odds**
`log(p / (1 - p))`, so each weight says how much its feature shifts the log-odds of class 1.

### Training: cross-entropy and its gradient

The loss is the binary cross-entropy from module 1, averaged over the training set:

```
L = -(1/n) Σ [ yi log(pi) + (1 - yi) log(1 - pi) ]
```

Unlike MSE for linear regression, there is no closed-form minimum, so we use gradient descent. The gradient
turns out to be remarkably simple (module 3 derives it with the chain rule; the sigmoid's derivative cancels
neatly against the logarithm's):

```
∂L/∂wj = (1/n) Σ (pi - yi) xij
∂L/∂b  = (1/n) Σ (pi - yi)
```

It has the same form as linear regression's: the **error** `p - y` times the input. An example with label 1 and
`p = 0.3` pushes its weights up (toward a higher score); one with label 0 and `p = 0.9` pushes them down.

### A numerically safe sigmoid

`1 / (1 + std::exp(-z))` is fine for positive `z`, but for `z = -800`, `exp(800)` overflows to infinity. The
result `1 / inf = 0` happens to be right, but intermediate infinities are a bad habit (they turn into `NaN` as soon
as something multiplies them by 0). The standard form evaluates `exp` only on non-positive arguments:

```cpp
double sigmoid(double z) {
    if (z >= 0) return 1.0 / (1.0 + std::exp(-z));
    const double e = std::exp(z);   // z < 0, so e is in (0, 1): no overflow
    return e / (1.0 + e);
}
```

```cpp run
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

double sigmoid(double z) {
    if (z >= 0) return 1.0 / (1.0 + std::exp(-z));
    const double e = std::exp(z);
    return e / (1.0 + e);
}

int main() {
    // hours studied, hours slept -> passed the exam?
    const std::vector<std::vector<double>> X{{1, 4}, {2, 8}, {3, 5}, {4, 7}, {5, 4}, {6, 8}, {7, 6}, {2, 5}};
    const std::vector<int> y{0, 0, 0, 1, 0, 1, 1, 1};
    const double n = static_cast<double>(y.size()), lr = 0.1;
    std::vector<double> w(2, 0.0);
    double b = 0;
    for (int epoch = 0; epoch <= 3000; ++epoch) {
        std::vector<double> gw(2, 0.0);
        double gb = 0, loss = 0;
        for (std::size_t i = 0; i < X.size(); ++i) {
            const double p = sigmoid(w[0] * X[i][0] + w[1] * X[i][1] + b);
            loss -= (y[i] ? std::log(p) : std::log(1 - p)) / n;
            for (int j = 0; j < 2; ++j) gw[j] += (p - y[i]) * X[i][j] / n;
            gb += (p - y[i]) / n;
        }
        if (epoch % 1000 == 0) std::cout << std::format("epoch {:4}: loss {:.4f}\n", epoch, loss);
        for (int j = 0; j < 2; ++j) w[j] -= lr * gw[j];
        b -= lr * gb;
    }
    std::cout << std::format("w = ({:.3f}, {:.3f}), b = {:.3f}\n", w[0], w[1], b);
    std::cout << std::format("P(pass | 5h study, 7h sleep) = {:.3f}\n", sigmoid(5 * w[0] + 7 * w[1] + b));
}
```

```output
epoch    0: loss 0.6931
epoch 1000: loss 0.5184
epoch 2000: loss 0.5054
epoch 3000: loss 0.5032
w = (0.562, 0.456), b = -4.752
P(pass | 5h study, 7h sleep) = 0.777
```

The loss starts at `log 2 ≈ 0.6931` (all weights zero means `p = 0.5` for everyone, the know-nothing model) and
falls. Both weights come out positive: more study and more sleep both raise the log-odds of passing.

For `K > 2` classes, the generalization is **softmax regression** (multinomial logistic regression): one score
per class, turned into probabilities with the softmax function. It is the output layer of almost every neural
network classifier, and it gets a full treatment in the neural networks module.

## Probability in five minutes

Naive Bayes needs a little probability. `P(A)` is the probability of event `A`, between 0 and 1. The
**conditional probability** `P(A | B)` is the probability of `A` when we know `B` happened: among the cases where
`B` is true, the fraction where `A` is true too:

```
P(A | B) = P(A and B) / P(B)
```

Writing `P(A and B)` both ways (`P(A | B) P(B) = P(B | A) P(A)`) gives **Bayes' rule**, which turns a conditional
probability around:

```
P(A | B) = P(B | A) P(A) / P(B)
```

The classic example: a disease affects 1% of people. A test detects it 99% of the time (sensitivity) and wrongly
flags 5% of healthy people (so its specificity is 95%). You test positive. What is the probability you are ill?

```
P(ill | +) = P(+ | ill) P(ill) / P(+)
P(+)       = P(+ | ill) P(ill) + P(+ | healthy) P(healthy) = 0.99·0.01 + 0.05·0.99 = 0.0594
P(ill | +) = 0.0099 / 0.0594 ≈ 0.167
```

Only about 17%! The disease is so rare that false alarms from the 99% healthy people outnumber the real cases.
The **prior** `P(ill)` matters enormously, and ignoring it is a famous human reasoning error.

## Naive Bayes

For classification, apply Bayes' rule with `A` = "the class is `c`" and `B` = "the features are `x`":

```
P(c | x) = P(x | c) P(c) / P(x)
```

- `P(c)` is the **prior**: the fraction of training examples in class `c`;
- `P(x | c)` is the **likelihood**: how probable these features are for an example of class `c`;
- `P(x)` is the same for every class, so to pick the most probable class we can ignore it.

`P(x | c)` for a whole feature vector is impossible to estimate directly (we would need many examples with
exactly these features). The **naive** assumption is that the features are **independent given the class**, so
the likelihood factorizes into one small term per feature:

```
P(x | c) = P(x1 | c) · P(x2 | c) · ... · P(xd | c)
```

The assumption is almost always false (in an email, "free" and "money" are not independent), yet the
classifier works surprisingly well: it only needs the **ranking** of the classes to be right, not the
probabilities.

### Work in logarithms

A product of hundreds of probabilities, each maybe `0.001`, underflows: `0.001^200 = 1e-600` is below the
smallest `double` (about `1e-308`) and becomes 0 for every class. Since `log` is increasing, comparing
`log P` gives the same winner, and logs turn products into sums:

```
score(c) = log P(c) + Σ log P(xj | c)
```

Predict the class with the highest score. Every serious probabilistic program works with log-probabilities for
this reason.

### Multinomial naive Bayes for text

For documents, the features are **word counts**. Estimate, for each class `c` and word `w`, the probability that
a random word of a class-`c` document is `w`. The raw estimate `count(w, c) / total_words(c)` is 0 for any word
that never appeared in class `c` in training, and a single such word would make `log P = -∞` and veto the class
regardless of everything else. **Laplace smoothing** adds a pseudo-count `α` (usually 1) to every word of the
vocabulary `V`:

```
P(w | c) = (count(w, c) + α) / (total_words(c) + α |V|)
score(c) = log P(c) + Σ over words w in the document of log P(w | c)
```

(each occurrence of a word adds its term once). Words that never appeared in any training document are not in
`V` and are simply skipped.

### Gaussian naive Bayes for numeric features

For continuous features, assume each feature is **normally distributed** within each class, with its own mean
`μ` and variance `σ²` estimated from that class's training examples. The bell-curve density gives

```
log p(x | c) = -0.5 log(2π σ²) - (x - μ)² / (2 σ²)
```

for each feature, added up over features (with the log prior) as before. A tiny value is usually added to every
variance so that a feature that is constant within a class doesn't divide by zero. The challenges of this module
implement it.

:::quiz
A logistic regression model has `w = (2, -1)` and `b = 0.5`. What does it predict for `x = (1, 3)`?

- [x] Class 0, because the score is `-0.5`, so `p < 0.5`.
- [ ] Class 1, because the score is `-0.5` and probabilities can't be negative.
- [ ] Class 1, because `w1 > 0`.
- [ ] It depends on the learning rate.

`z = 2·1 + (-1)·3 + 0.5 = -0.5 < 0`, so `p = σ(-0.5) ≈ 0.38 < 0.5`: class 0.
:::

:::quiz
Why does naive Bayes add log-probabilities instead of multiplying probabilities?

- [ ] Logs are faster to compute than multiplications.
- [x] Products of many small probabilities underflow to 0, and logs preserve which class scores highest.
- [ ] The naive independence assumption requires it.
- [ ] Logarithms make the probabilities more accurate.

`log` is strictly increasing, so the class with the highest log-score is the class with the highest
probability, and sums of logs of small numbers stay comfortably in range.
:::

:::exercise Bayes' rule for a medical test {easy}
A disease has **prevalence** `P(ill)`. A test has **sensitivity** `P(+ | ill)` and **specificity**
`P(- | healthy)`. Use Bayes' rule to compute the probability of being ill given a positive test and given a
negative test.

**Input:** three numbers: prevalence, sensitivity, specificity (each strictly between 0 and 1).
**Output:** two lines, `P(ill|+) X` and `P(ill|-) Y`, each with `std::format("{:.4f}")`.

```cpp starter
#include <format>
#include <iostream>

int main() {
    double prevalence, sensitivity, specificity;
    std::cin >> prevalence >> sensitivity >> specificity;
}
```

```cpp solution
#include <format>
#include <iostream>

int main() {
    double prevalence, sensitivity, specificity;
    std::cin >> prevalence >> sensitivity >> specificity;
    const double p_pos_ill = sensitivity, p_pos_healthy = 1 - specificity;
    const double p_pos = p_pos_ill * prevalence + p_pos_healthy * (1 - prevalence);
    const double p_neg = 1 - p_pos;
    const double ill_given_pos = p_pos_ill * prevalence / p_pos;
    const double ill_given_neg = (1 - sensitivity) * prevalence / p_neg;
    std::cout << std::format("P(ill|+) {:.4f}\nP(ill|-) {:.4f}\n", ill_given_pos, ill_given_neg);
}
```

```hint
`P(+) = P(+ | ill) P(ill) + P(+ | healthy) P(healthy)`, with `P(+ | healthy) = 1 - specificity`. A negative
result for an ill person happens with probability `1 - sensitivity`.
```

```stdin
0.01 0.99 0.95
```

```expected
P(ill|+) 0.1667
P(ill|-) 0.0001
```

```stdin
0.3 0.8 0.9
```

```expected hidden
P(ill|+) 0.7742
P(ill|-) 0.0870
```

```stdin
0.001 0.999 0.999
```

```expected hidden
P(ill|+) 0.5000
P(ill|-) 0.0000
```
:::

:::exercise Logistic regression by gradient descent {medium}
Train a logistic regression classifier with full-batch gradient descent, starting from all-zero weights and
bias.

Each epoch computes `pi = σ(w · xi + b)` for every example, the mean cross-entropy loss, and the gradients
`gw_j = (1/n) Σ (pi - yi) xij` and `gb = (1/n) Σ (pi - yi)`, then updates `w_j -= lr * gw_j`, `b -= lr * gb`.
Use the numerically safe sigmoid from the lesson.

**Input:** `n d lr epochs`, then `n` lines of `d` features followed by a label `0` or `1`.
**Output:** `loss L` (the mean loss **before** the first update), then after `epochs` updates: `loss L` again (the
mean loss of the final parameters), `w ...` (the `d` weights), `b B`, and `train accuracy C/n` (predict 1 when
`p >= 0.5`). All non-integers with `std::format("{:.4f}")`, separated by single spaces.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

int main() {
    int n, d, epochs;
    double lr;
    std::cin >> n >> d >> lr >> epochs;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <vector>

double sigmoid(double z) {
    if (z >= 0) return 1.0 / (1.0 + std::exp(-z));
    const double e = std::exp(z);
    return e / (1.0 + e);
}

int main() {
    int n, d, epochs;
    double lr;
    std::cin >> n >> d >> lr >> epochs;
    std::vector<std::vector<double>> X(n, std::vector<double>(d));
    std::vector<int> y(n);
    for (int i = 0; i < n; ++i) {
        for (double& v : X[i]) std::cin >> v;
        std::cin >> y[i];
    }

    std::vector<double> w(d, 0.0);
    double b = 0;
    auto prob = [&](int i) {
        double z = b;
        for (int j = 0; j < d; ++j) z += w[j] * X[i][j];
        return sigmoid(z);
    };
    auto mean_loss = [&] {
        double loss = 0;
        for (int i = 0; i < n; ++i) loss -= (y[i] ? std::log(prob(i)) : std::log(1 - prob(i))) / n;
        return loss;
    };

    std::cout << std::format("loss {:.4f}\n", mean_loss());
    for (int epoch = 0; epoch < epochs; ++epoch) {
        std::vector<double> gw(d, 0.0);
        double gb = 0;
        for (int i = 0; i < n; ++i) {
            const double err = prob(i) - y[i];
            for (int j = 0; j < d; ++j) gw[j] += err * X[i][j] / n;
            gb += err / n;
        }
        for (int j = 0; j < d; ++j) w[j] -= lr * gw[j];
        b -= lr * gb;
    }
    int correct = 0;
    for (int i = 0; i < n; ++i) correct += ((prob(i) >= 0.5 ? 1 : 0) == y[i]);

    std::cout << std::format("loss {:.4f}\nw", mean_loss());
    for (double v : w) std::cout << std::format(" {:.4f}", v);
    std::cout << std::format("\nb {:.4f}\ntrain accuracy {}/{}\n", b, correct, n);
}
```

```hint
With all-zero parameters every `p` is 0.5, so the first loss line is always `log 2 = 0.6931`: a good check that
your loss is right before you start training.
```

```hint
Accumulate the gradients over **all** examples with the current parameters, and only then update. Updating
inside the example loop is stochastic gradient descent, a different algorithm with different numbers.
```

```stdin
8 2 0.1 3000
1 4 0
2 8 0
3 5 0
4 7 1
5 4 0
6 8 1
7 6 1
2 5 1
```

```expected
loss 0.6931
loss 0.5032
w 0.5616 0.4561
b -4.7517
train accuracy 6/8
```

```stdin
4 1 0.5 200
-2 0
-1 0
1 1
3 1
```

```expected hidden
loss 0.6931
loss 0.0095
w 3.9656
b -0.0290
train accuracy 4/4
```

```stdin
6 2 0.2 500
0 0 0
1 0 0
0 1 0
1 1 1
2 1 1
1 2 1
```

```expected hidden
loss 0.6931
loss 0.1070
w 2.9349 2.9349
b -4.5168
train accuracy 6/6
```

```checks
must std::exp :: Compute the sigmoid with std::exp.
```
:::

:::exercise Multinomial naive Bayes {medium}
Build a tiny text classifier with multinomial naive Bayes and Laplace smoothing (`α = 1`).

From the training documents compute, for each class `c`: the prior `P(c) = docs(c) / n`, the word counts
`count(w, c)` and `total(c)` (all words in its documents, with repetitions). The vocabulary `V` is the set of
distinct words in all training documents. A test document's score for class `c` is

```
log P(c) + Σ over its words w that are in V of log( (count(w, c) + 1) / (total(c) + |V|) )
```

(a word occurring twice adds its term twice). Predict the class with the highest score; on an exact tie, the
alphabetically first class.

**Input:** `n`, then `n` lines `class word word ...`; then `m`, then `m` lines of words (a test document may be
empty). Words and class names are lowercase.
**Output:** for each test document, the predicted class followed by every class's score in alphabetical order of
the classes, as `class:score` with `std::format("{:.4f}")`, all separated by single spaces.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>

int main() {
    std::string line;
    std::getline(std::cin, line);
    const int n = std::stoi(line);
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct ClassStats {
    int docs = 0;
    int total = 0;
    std::map<std::string, int> count;
};

int main() {
    std::string line;
    std::getline(std::cin, line);
    const int n = std::stoi(line);
    std::map<std::string, ClassStats> classes;   // alphabetical order
    std::set<std::string> vocab;
    for (int i = 0; i < n; ++i) {
        std::getline(std::cin, line);
        std::istringstream in(line);
        std::string cls, word;
        in >> cls;
        ClassStats& s = classes[cls];
        ++s.docs;
        while (in >> word) {
            ++s.count[word];
            ++s.total;
            vocab.insert(word);
        }
    }

    std::getline(std::cin, line);
    const int m = std::stoi(line);
    const double V = static_cast<double>(vocab.size());
    for (int t = 0; t < m; ++t) {
        if (!std::getline(std::cin, line)) line.clear();
        std::vector<std::string> words;
        std::istringstream in(line);
        for (std::string w; in >> w;)
            if (vocab.count(w)) words.push_back(w);

        std::string best;
        double best_score = 0;
        std::string scores;
        for (const auto& [cls, s] : classes) {
            double score = std::log(static_cast<double>(s.docs) / n);
            for (const auto& w : words) {
                const auto it = s.count.find(w);
                const int c = it == s.count.end() ? 0 : it->second;
                score += std::log((c + 1.0) / (s.total + V));
            }
            scores += std::format(" {}:{:.4f}", cls, score);
            if (best.empty() || score > best_score) {
                best = cls;
                best_score = score;
            }
        }
        std::cout << best << scores << '\n';
    }
}
```

```hint
Read line by line with `std::getline` and split each line with a `std::istringstream`. A
`std::map<std::string, ...>` keyed by class name gives you the alphabetical order for free.
```

```hint
Look words up with `find` instead of `operator[]`: `operator[]` on the class's count map would **insert** a
zero for every unseen word, which is harmless here but a classic source of bugs (it changes the map's size).
```

```stdin
5
spam win money now
spam free money win win
ham meeting at noon
ham lunch at noon tomorrow
ham money for lunch
3
win free lunch
meeting tomorrow noon
money money
```

```expected
spam ham:-8.3994 spam:-7.3365
ham ham:-7.0131 spam:-9.4159
spam ham:-5.1160 spam:-4.3855
```

```stdin
2
b x
a y
2
x x y
z
```

```expected hidden
b a:-3.2958 b:-2.6027
a a:-0.6931 b:-0.6931
```

```stdin
4
pos great fun great
neg boring
neg awful boring plot
pos fun plot
2
great plot plot unknownword
boring fun
```

```expected hidden
pos neg:-5.8985 pos:-5.1160
neg neg:-3.9890 pos:-4.1997
```
:::
