---
title: What Machine Learning Is
summary: Learning a function from examples instead of writing the rules by hand - supervised, unsupervised and reinforcement learning, features and labels, models and parameters, baselines, and why we split data into training, validation and test sets.
---

## Programs that are learned, not written

A normal program is a set of rules a person wrote: *if the subject line contains "WINNER", it is spam*.
Machine learning (ML) flips this around. You collect **examples** (thousands of emails, each marked spam
or not spam), choose a **family of functions** that could map an email to an answer, and let an algorithm
pick the member of that family that fits the examples best. The rules are never written down; they are
**fitted** to data.

That trade is worth making when the rules are too many, too subtle or too changeable to write by hand:
recognizing a handwritten digit, predicting tomorrow's electricity demand, ranking search results,
translating a sentence. It is a bad trade when the rule is simple and known (computing tax from a tax
table), because a fitted rule is only ever approximately right.

Everything in this track is built **from scratch** in standard C++: no libraries, just `std::vector`,
`<cmath>` and the ideas. Libraries like PyTorch and llama.cpp are mostly C++ underneath; after this track
you will know what they do inside.

## Three kinds of learning

| Kind | What the data looks like | Goal | Examples |
| --- | --- | --- | --- |
| **Supervised** | inputs **with** the correct answer (a **label**) | predict the label of new inputs | spam filter, house prices, image classification |
| **Unsupervised** | inputs **without** labels | find structure | grouping customers (clustering), compressing data (dimensionality reduction) |
| **Reinforcement** | an **agent** acts in an environment and receives **rewards** | learn which actions maximize total reward | game playing, robot control |

Supervised learning splits further by the kind of label:

- **classification**: the label is one of a few categories (`spam`/`ham`, digit `0`-`9`);
- **regression**: the label is a number (a price, a temperature).

Most of this track is supervised learning, because it is where the core machinery (losses, gradients,
neural networks) is easiest to see. Unsupervised methods (k-means, PCA) come in the next module, and
reinforcement learning has its own module later in the track.

## Examples, features and labels

A **dataset** is a collection of **examples** (also called samples or rows). Each example is described by
**features**: measurable properties, turned into numbers. For a house: floor area, number of rooms, age.
For supervised learning, each example also has a **label** (or **target**): the answer we want to predict.

| area (m²) | rooms | age (years) | price (k€) |
| --- | --- | --- | --- |
| 70 | 3 | 25 | 210 |
| 120 | 5 | 2 | 450 |
| 45 | 2 | 60 | 130 |

Here each example has `d = 3` features and a numeric label, so this is a regression problem. We write one
example's features as a **feature vector** `x = (x1, x2, x3)`, and the whole dataset as a table `X` with
`n` rows (examples) and `d` columns (features), plus a column `y` of labels. The table is a **matrix**, and
the next lesson builds one in C++.

Features must be numbers, so other kinds of data are **encoded**:

- a yes/no property becomes `0` or `1`;
- a category with no order (colour: red, green, blue) becomes a **one-hot** vector: one `0/1` column per
  category, with a single `1`. Encoding `red = 1, green = 2, blue = 3` would be a mistake: it tells the
  model that blue is "three times" red and that green lies between them;
- text and images need more work (word counts, pixels, learned embeddings), covered later in the track.

## Models, parameters and training

A **model** is a function with adjustable numbers inside it, its **parameters**. The simplest regression
model predicts a weighted sum of the features:

```
price ≈ w1 * area + w2 * rooms + w3 * age + b
```

The weights `w1, w2, w3` and the bias `b` are the parameters. **Training** means choosing parameter values
that make the predictions close to the labels on the examples we have. "Close" is measured by a **loss
function** (a lesson in this module), and the training algorithm searches for parameters with small loss
(gradient descent, from module 3). Using the trained model on new inputs is called **inference** or
**prediction**.

Some numbers are not learned but chosen by you before training: the number of neighbours in k-nearest
neighbours, the depth of a decision tree, the learning rate. These are **hyperparameters**.

## Generalization: the whole point

A model that is perfect on the examples it was trained on can be useless. Imagine a "model" that memorizes
every training email and answers "I don't know" for any email it hasn't seen: zero training error, zero
value. What we want is **generalization**: good predictions on data the model has never seen.

- **Underfitting**: the model is too simple to capture the pattern (a straight line through data shaped
  like a U). It is bad on training data *and* on new data.
- **Overfitting**: the model is so flexible that it fits the noise in the training data too (a curve that
  wiggles through every point). It is excellent on training data and bad on new data.

You can only *see* overfitting by measuring performance on data that was not used for training.

## Baselines

Before training anything clever, compute what a trivial model achieves. For classification, the
**majority-class baseline** always predicts the most common training label; for regression, the **mean
baseline** always predicts the average training label. If 95% of transactions are legitimate, a model
with 95% accuracy has learned nothing. Every result in this track should be compared with a baseline.

## Train, validation and test sets

Because generalization is measured on unseen data, we split the examples we have into three disjoint
parts:

| Set | Typical share | Used for |
| --- | --- | --- |
| **training** | 60-80% | fitting the parameters |
| **validation** | 10-20% | choosing hyperparameters and models, deciding when to stop training |
| **test** | 10-20% | one final, honest estimate of performance, used **once** at the end |

Why three and not two? Every time you look at a score and change something (a hyperparameter, a feature),
you fit your *choices* to that data a little. After a hundred rounds of tuning on the validation set, its
score is optimistic too. The test set stays locked away so that the final number still means "performance
on new data".

When data is scarce, **k-fold cross-validation** replaces the single validation set: split the training data
into `k` equal folds, train `k` times, each time validating on a different fold, and average the `k` scores.

## Leakage: the silent bug

**Data leakage** is any way information from the validation or test data reaches training. It produces
wonderful scores that collapse in production. It is the most common serious bug in ML, and it never shows
up as a crash. Typical forms:

- **Preprocessing on all the data.** Computing the mean and standard deviation for feature scaling over the
  whole dataset, *then* splitting. The training data now "knows" something about the test data. Fit every
  preprocessing step on the training set only, then apply it unchanged to the others (lesson 3).
- **Duplicates across splits.** The same customer, patient or photo appears in both training and test data
  (even with small differences). Split by entity, not by row.
- **Time travel.** For data ordered in time (prices, sensor readings), a random split lets the model train on
  the future and be tested on the past. Split by time: train on earlier, test on later.
- **Target leakage.** A feature that is only available *because* of the label: "number of refund requests"
  in a model that predicts whether an order is fraudulent. It is near-perfect in training and missing at
  prediction time.

> **Warning:** If a result looks too good to be true, look for leakage before celebrating.

:::quiz
Which of these are **supervised** learning problems? (Select all that apply.)

- [x] Predicting a house's sale price from its features, using past sales with known prices.
- [ ] Grouping news articles into topics when no article has a topic label.
- [x] Deciding whether a tumour in a scan is benign or malignant, from scans diagnosed by doctors.
- [ ] A program that learns to play chess by playing against itself and observing wins and losses.

Supervised learning needs labelled examples: the sale prices and the diagnoses are labels (regression and
classification). Topic grouping without labels is unsupervised (clustering), and learning from wins and
losses is reinforcement learning.
:::

:::quiz
A team standardizes every feature using the mean and standard deviation of the **whole** dataset, then splits
it into training and test sets, trains, and reports the test accuracy. What is wrong?

- [ ] Nothing: standardization doesn't change which class is predicted.
- [x] The test data influenced the preprocessing, so the test score is optimistically biased (leakage).
- [ ] Standardization must be done after training.
- [ ] They should have used the median instead of the mean.

The scaling statistics are fitted parameters too. Fit them on the training set only and apply the same
numbers to the test set; otherwise information from the test set leaks into training.
:::

## Datasets in C++

A dataset with numeric features and integer class labels fits naturally in two vectors: one row of
features per example, and one label per example.

```cpp run
#include <format>
#include <iostream>
#include <map>
#include <vector>

struct Dataset {
    std::vector<std::vector<double>> X;   // X[i] = features of example i
    std::vector<int> y;                   // y[i] = label of example i
    std::size_t size() const { return y.size(); }
    std::size_t features() const { return X.empty() ? 0 : X[0].size(); }
};

int main() {
    // fruit: weight (g), diameter (cm) -> 0 = plum, 1 = apple
    const Dataset data{{{60, 4.5}, {150, 7.5}, {55, 4.2}, {170, 8.0}, {140, 7.1}}, {0, 1, 0, 1, 1}};

    std::map<int, int> counts;
    for (int label : data.y) ++counts[label];
    for (const auto& [label, count] : counts) std::cout << std::format("class {}: {} examples\n", label, count);

    // majority-class baseline: always predict the most frequent label
    int majority = counts.begin()->first;
    for (const auto& [label, count] : counts)
        if (count > counts[majority]) majority = label;
    int correct = 0;
    for (int label : data.y) correct += (label == majority);
    std::cout << std::format("{} examples, {} features, baseline accuracy {}/{}\n", data.size(),
                             data.features(), correct, data.size());
}
```

```output
class 0: 2 examples
class 1: 3 examples
5 examples, 2 features, baseline accuracy 3/5
```

`std::vector<std::vector<double>>` is easy to read and fine for small data. It stores each row in its own
heap allocation, though; the next lesson packs the whole table into one contiguous block, which is how real
ML libraries store it.

## How this track prints numbers

ML programs compute with `double`s, and their answers are rarely round numbers. To make outputs
comparable, every exercise states exactly how to print: almost always `std::format("{:.4f}", x)` (fixed
notation, 4 decimals) or a similar fixed precision. Two rules make this reliable:

- **Print what is asked, and nothing more precise.** Two correct programs that add the same numbers in a
  different order can differ in the 16th significant digit; at 4 decimals they agree.
- **Never print `-0.0000`.** A result that is mathematically zero may come out as `-1e-17`, which
  `{:.4f}` prints as `-0.0000`. Exercises whose answers can be zero tell you to normalize; the simplest way
  is to check the formatted string:

```cpp
std::string fixed4(double x) {
    std::string s = std::format("{:.4f}", x);
    return s == "-0.0000" ? "0.0000" : s;
}
```

Whenever possible, exercises ask for integers instead: predicted classes, counts of correct answers,
iteration numbers. Those don't have rounding questions at all.

:::exercise Feature means {easy}
Read a dataset and print the **mean** of every feature (column).

**Input:** `n d` (`n >= 1`, `d >= 1`), then `n` lines of `d` numbers.
**Output:** one line with the `d` means, each printed with `std::format("{:.3f}")`, separated by single spaces.

```cpp starter
#include <format>
#include <iostream>
#include <vector>

int main() {
    std::size_t n, d;
    std::cin >> n >> d;
    std::vector<std::vector<double>> X(n, std::vector<double>(d));
    // read the rows, then print the mean of each column
}
```

```cpp solution
#include <format>
#include <iostream>
#include <vector>

int main() {
    std::size_t n, d;
    std::cin >> n >> d;
    std::vector<std::vector<double>> X(n, std::vector<double>(d));
    for (auto& row : X)
        for (double& v : row) std::cin >> v;

    for (std::size_t j = 0; j < d; ++j) {
        double sum = 0;
        for (std::size_t i = 0; i < n; ++i) sum += X[i][j];
        std::cout << (j ? " " : "") << std::format("{:.3f}", sum / static_cast<double>(n));
    }
    std::cout << '\n';
}
```

```hint
Loop over columns `j` on the outside and rows `i` on the inside, summing `X[i][j]`.
```

```stdin
4 3
70 3 25
120 5 2
45 2 60
95 4 11
```

```expected
82.500 3.500 24.500
```

```stdin
1 2
-2.5 7
```

```expected hidden
-2.500 7.000
```

```stdin
3 1
1
2
4
```

```expected
2.333
```
:::

:::exercise Majority-class baseline {medium}
Implement the majority-class baseline: "train" it on a list of training labels, then evaluate it on test
labels.

The baseline predicts the label that occurs **most often** in the training labels. If several labels are
tied for most frequent, it predicts the **smallest** of them.

**Input:** `n`, then `n` training labels (integers); then `m`, then `m` test labels.
**Output:** two lines:

```
predict L
accuracy C/m
```

where `L` is the predicted label and `C` is the number of test labels equal to `L`.

```cpp starter
#include <iostream>
#include <map>
#include <vector>

int main() {
    // read the training labels, find the majority label,
    // then count how many test labels it gets right
}
```

```cpp solution
#include <iostream>
#include <map>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::map<int, int> counts;   // ordered by label, so ties resolve to the smallest
    for (int i = 0; i < n; ++i) {
        int label;
        std::cin >> label;
        ++counts[label];
    }
    int best = counts.begin()->first;
    for (const auto& [label, count] : counts)
        if (count > counts[best]) best = label;   // strictly greater keeps the smaller label on ties

    int m;
    std::cin >> m;
    int correct = 0;
    for (int i = 0; i < m; ++i) {
        int label;
        std::cin >> label;
        correct += (label == best);
    }
    std::cout << "predict " << best << '\n' << "accuracy " << correct << '/' << m << '\n';
}
```

```hint
A `std::map<int, int>` from label to count iterates labels in increasing order. Replacing the current best
only on a **strictly** greater count keeps the smallest label among ties.
```

```stdin
7
1 0 1 1 2 0 1
5
1 1 0 2 1
```

```expected
predict 1
accuracy 3/5
```

```stdin
4
5 3 5 3
3
5 3 3
```

```expected hidden
predict 3
accuracy 2/3
```

```stdin
1
-4
2
4 -4
```

```expected hidden
predict -4
accuracy 1/2
```
:::

:::exercise One-hot encoding {medium}
Encode a categorical feature as one-hot vectors.

Read `n` category names. The distinct names, sorted **alphabetically** (by `std::string`'s `<`), get
column indices `0, 1, 2, ...`. Print a header line with the sorted names separated by spaces, then one
line per input value with its one-hot vector: one `0` or `1` per column, separated by spaces.

**Input:** `n` (`n >= 1`), then `n` words.
**Output:** the header line, then `n` lines of `k` digits, where `k` is the number of distinct names.

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> values(n);
    for (auto& v : values) std::cin >> v;
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> values(n);
    for (auto& v : values) std::cin >> v;

    std::map<std::string, std::size_t> column;   // sorted names -> column index
    for (const auto& v : values) column[v] = 0;
    std::size_t next = 0;
    for (auto& [name, index] : column) {
        std::cout << (next ? " " : "") << name;
        index = next++;
    }
    std::cout << '\n';

    for (const auto& v : values) {
        for (std::size_t j = 0; j < column.size(); ++j) std::cout << (j ? " " : "") << (j == column[v] ? 1 : 0);
        std::cout << '\n';
    }
}
```

```hint
Insert every name into a `std::map<std::string, std::size_t>` first. Then walk the map (it is sorted) and
assign indices 0, 1, 2, ... in that order.
```

```stdin
5
red green blue green red
```

```expected
blue green red
0 0 1
0 1 0
1 0 0
0 1 0
0 0 1
```

```stdin
3
cat cat cat
```

```expected hidden
cat
1
1
1
```

```stdin
4
b a d c
```

```expected hidden
a b c d
0 1 0 0
1 0 0 0
0 0 0 1
0 0 1 0
```
:::
