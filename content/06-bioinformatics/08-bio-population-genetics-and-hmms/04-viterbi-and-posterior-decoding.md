---
title: Viterbi and Posterior Decoding
summary: Finding the single most probable hidden path with the Viterbi algorithm and traceback, per-position state probabilities with forward-backward, Viterbi training, and how HMMs find genes.
---

## Decoding: which states produced the sequence?

The forward algorithm scores a sequence. Usually we want more: **which hidden state was active where**? Which
rolls used the loaded die, which bases lie in a CpG island, which stretch of a genome is a gene. That's
**decoding**, and there are two standard answers.

## Viterbi: the most probable path

The **Viterbi algorithm** (Viterbi, 1967, originally for decoding radio signals) finds the single path `π*` that
maximizes `P(x, π)`. It is the forward algorithm with the sum replaced by a **maximum**. In log space, with
`v_k(i)` the log-probability of the best path that emits `x_1..x_i` and ends in state `k`:

> `v_k(1) = log π(k) + log e_k(x_1)`,
> `v_k(i) = log e_k(x_i) + max_l ( v_l(i-1) + log a(l, k) )`.

Store, for each `(i, k)`, **which** `l` achieved the maximum (a back pointer `ptr_k(i)`). At the end, take the
state with the largest `v_k(n)` and follow the pointers backwards: that's the **traceback**, the same idea as in
sequence alignment. Logs turn the products into sums, so Viterbi needs no log-sum-exp at all.

```cpp run
#include <cmath>
#include <cstdio>
#include <string>
#include <vector>

int main() {
    const char names[2] = {'F', 'L'};
    const double init[2] = {0.5, 0.5};
    const double a[2][2] = {{0.95, 0.05}, {0.10, 0.90}};
    const double e[2][6] = {{1 / 6.0, 1 / 6.0, 1 / 6.0, 1 / 6.0, 1 / 6.0, 1 / 6.0}, {0.1, 0.1, 0.1, 0.1, 0.1, 0.5}};
    std::string x = "1534165326162166666626366466252534431634";
    std::size_t n = x.size();

    std::vector<std::vector<double>> v(n, std::vector<double>(2));
    std::vector<std::vector<int>> ptr(n, std::vector<int>(2, 0));
    for (int k = 0; k < 2; ++k) v[0][static_cast<std::size_t>(k)] = std::log(init[k]) + std::log(e[k][x[0] - '1']);
    for (std::size_t i = 1; i < n; ++i)
        for (int k = 0; k < 2; ++k) {
            int best = 0;
            double bestScore = v[i - 1][0] + std::log(a[0][k]);
            double s1 = v[i - 1][1] + std::log(a[1][k]);
            if (s1 > bestScore) best = 1, bestScore = s1;           // strict: ties keep the smaller index
            v[i][static_cast<std::size_t>(k)] = bestScore + std::log(e[k][x[i] - '1']);
            ptr[i][static_cast<std::size_t>(k)] = best;
        }
    int k = v[n - 1][1] > v[n - 1][0] ? 1 : 0;
    std::string path(n, '?');
    for (std::size_t i = n; i-- > 0;) {
        path[i] = names[k];
        if (i > 0) k = ptr[i][static_cast<std::size_t>(k)];
    }
    std::printf("rolls %s\npath  %s\nlog P(x, path*) = %.4f\n", x.c_str(), path.c_str(), std::max(v[n - 1][0], v[n - 1][1]));
}
```

```output
rolls 1534165326162166666626366466252534431634
path  FFFFFFFFFLLLLLLLLLLLLLLLLLLLFFFFFFFFFFFF
log P(x, path*) = -69.3159
```

The run of sixes in the middle is attributed to the loaded die, everything else to the fair one. Viterbi
paths are "blocky": switching states costs a factor of `a(F, L) = 0.05`, so short excursions aren't worth it.

> **Note:** With exact ties (two predecessors with equal scores), the answer depends on the tie-break rule. The
> exercises use "the smaller state index wins", implemented by replacing the best only when a candidate is
> **strictly** larger. Floating-point sums that are mathematically equal can still differ in the last bit, so
> test data is chosen to avoid ties altogether.

## Posterior decoding

The Viterbi path is the best single path, but it can have tiny probability among the astronomically many
alternatives. Often a better question is: **at position `i`, how likely is each state**, considering all paths?
That's the **posterior probability**

> `P(π_i = k | x) = f_k(i) · b_k(i) / P(x)`,

where `f` is the forward variable and `b` the **backward** variable: `b_k(i)` is the probability of emitting the
rest of the sequence `x_{i+1}..x_n` given state `k` at position `i`:

> `b_k(n) = 1`, `b_k(i) = Σ_l a(k, l) · e_l(x_{i+1}) · b_l(i+1)`.

`f_k(i)·b_k(i)` is the total probability of all paths that pass through state `k` at position `i`, so dividing by
`P(x)` gives a probability. **Posterior decoding** picks, at every position, the state with the highest
posterior. It's the best choice when you'll be judged position by position, and the posterior itself is a
confidence: "loaded with probability 0.97" is more useful than a bare `L`. (The posterior path can, however,
contain transitions with probability 0, since each position is decided separately.)

In practice the forward and backward passes are run with **scaling**: after computing all states at position
`i`, divide them by their sum `c_i`. The scaled values stay near 1, `log P(x) = Σ log c_i`, and with the backward
pass divided by the same `c_{i+1}`, the posterior is simply `f̂_k(i) · b̂_k(i)`.

```cpp run
#include <cstdio>
#include <string>
#include <vector>

int main() {
    const double init[2] = {0.5, 0.5};
    const double a[2][2] = {{0.95, 0.05}, {0.10, 0.90}};
    const double e[2][6] = {{1 / 6.0, 1 / 6.0, 1 / 6.0, 1 / 6.0, 1 / 6.0, 1 / 6.0}, {0.1, 0.1, 0.1, 0.1, 0.1, 0.5}};
    std::string x = "1534165326162166666626366466252534431634";
    std::size_t n = x.size();
    std::vector<std::vector<double>> f(n, std::vector<double>(2)), b(n, std::vector<double>(2));
    std::vector<double> c(n);
    auto em = [&](int k, std::size_t i) { return e[k][x[i] - '1']; };

    for (int k = 0; k < 2; ++k) f[0][static_cast<std::size_t>(k)] = init[k] * em(k, 0);
    for (std::size_t i = 0; i < n; ++i) {
        if (i > 0)
            for (int k = 0; k < 2; ++k)
                f[i][static_cast<std::size_t>(k)] = em(k, i) * (f[i - 1][0] * a[0][k] + f[i - 1][1] * a[1][k]);
        c[i] = f[i][0] + f[i][1];
        f[i][0] /= c[i];
        f[i][1] /= c[i];
    }
    b[n - 1] = {1.0, 1.0};
    for (std::size_t i = n - 1; i-- > 0;)
        for (int k = 0; k < 2; ++k) {
            double s = 0;
            for (int l = 0; l < 2; ++l) s += a[k][l] * em(l, i + 1) * b[i + 1][static_cast<std::size_t>(l)];
            b[i][static_cast<std::size_t>(k)] = s / c[i + 1];
        }
    std::printf("P(loaded) per roll:\n");
    for (std::size_t i = 0; i < n; ++i) std::printf("%c %.2f%s", x[i], f[i][1] * b[i][1], i % 10 == 9 ? "\n" : "  ");
}
```

```output
P(loaded) per roll:
1 0.20  5 0.17  3 0.16  4 0.17  1 0.22  6 0.31  5 0.31  3 0.34  2 0.42  6 0.59
1 0.63  6 0.72  2 0.73  1 0.79  6 0.92  6 0.97  6 0.99  6 0.99  6 0.99  6 0.98
2 0.95  6 0.95  3 0.93  6 0.94  6 0.92  4 0.85  6 0.83  6 0.73  2 0.42  5 0.25
2 0.15  5 0.10  3 0.08  4 0.06  4 0.06  3 0.08  1 0.10  6 0.16  3 0.14  4 0.14
```

The posterior rises smoothly through the run of sixes instead of jumping, and it tells you how sure the model is
at each roll.

## Learning the parameters

Where do the numbers come from? If you have **labeled** training data (sequences with known paths, like
annotated CpG islands), just count: the fraction of times state `k` was followed by `l`, and the fraction of
emissions of `b` in state `k`, with a **pseudocount** added so that unseen events don't get probability 0.

Without labels, **Viterbi training** alternates: decode the sequences with the current parameters, re-estimate
the parameters by counting along the decoded paths, and repeat. The more principled **Baum–Welch** algorithm
(expectation maximization) uses posterior-weighted counts from forward–backward instead of a single path.

## HMMs for gene finding

Gene finders are HMMs with biologically structured states:

- **Prokaryotic genes** are long open reading frames: a start codon (`ATG`), then codons, then a stop codon
  (`TAA`, `TAG`, `TGA`) in the same frame. Coding DNA has a **3-periodic** composition (codon usage), which
  GeneMark and Glimmer model with Markov chains that depend on the codon position.
- **Eukaryotic genes** are split into **exons** separated by **introns**, which are spliced out of the RNA. Introns
  almost always start with `GT` and end with `AG`. GENSCAN (Burge and Karlin, 1997) is a *generalized* HMM with
  states for exons, introns, splice sites, promoters and intergenic DNA, where each state emits a whole segment
  with a learned length distribution.
- **Profile HMMs** (HMMER, the Pfam database) model protein families with match, insert and delete states per
  alignment column: the probabilistic version of the alignment algorithms from earlier in this track.

In every case the machinery is what you've just written: forward for scoring, Viterbi for annotation, posterior
probabilities for confidence.

:::quiz
How does the Viterbi recursion differ from the forward recursion?

- [ ] Viterbi runs backwards through the sequence.
- [x] Viterbi takes a maximum over previous states where forward takes a sum.
- [ ] Viterbi doesn't use emission probabilities.
- [ ] Viterbi needs the backward variable.

Same table, same shape of recursion; the maximum picks one best predecessor (remembered for the traceback) instead
of summing over all of them.
:::

:::quiz
Posterior decoding gives `F F L F F` for five positions. Which statement is necessarily true?

- [ ] It's also the Viterbi path.
- [ ] It's the most probable path.
- [x] At position 3, `L` has a higher posterior probability than `F`.
- [ ] The path has a non-zero probability under the model.

Each position is decoded separately, so the posterior path is just the per-position winners. It may differ from
Viterbi, and in models with forbidden transitions it may even be impossible as a whole.
:::

## Exercises

:::exercise Viterbi decoding {medium}
Find the most probable hidden path with the Viterbi algorithm in log space. On exact ties, the smaller state index
wins (both for predecessors and for the final state). Probabilities may be 0.

**Input:** an HMM in the module's format followed by the observed sequence. State names are words; print the
**first character** of each state's name in the path.
**Output:** the path on the first line, then `log P = X` (the log-probability of the path and sequence, 6 decimals).

```cpp starter
#include <cmath>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int S;
    std::string alphabet;
    std::cin >> S >> alphabet;
}
```

```cpp solution
#include <cmath>
#include <cstdio>
#include <iostream>
#include <limits>
#include <string>
#include <vector>

int main() {
    int S;
    std::string alphabet;
    std::cin >> S >> alphabet;
    std::size_t n = static_cast<std::size_t>(S), K = alphabet.size();
    std::vector<std::string> names(n);
    for (auto& nm : names) std::cin >> nm;
    std::vector<double> init(n);
    std::vector<std::vector<double>> a(n, std::vector<double>(n)), e(n, std::vector<double>(K));
    for (auto& x : init) std::cin >> x, x = std::log(x);
    for (auto& row : a)
        for (auto& x : row) std::cin >> x, x = std::log(x);
    for (auto& row : e)
        for (auto& x : row) std::cin >> x, x = std::log(x);
    std::string x;
    std::cin >> x;
    std::size_t L = x.size();
    std::vector<std::vector<double>> v(L, std::vector<double>(n));
    std::vector<std::vector<std::size_t>> ptr(L, std::vector<std::size_t>(n, 0));
    for (std::size_t k = 0; k < n; ++k) v[0][k] = init[k] + e[k][alphabet.find(x[0])];
    for (std::size_t i = 1; i < L; ++i) {
        std::size_t sym = alphabet.find(x[i]);
        for (std::size_t k = 0; k < n; ++k) {
            std::size_t best = 0;
            double score = v[i - 1][0] + a[0][k];
            for (std::size_t l = 1; l < n; ++l)
                if (v[i - 1][l] + a[l][k] > score) {
                    score = v[i - 1][l] + a[l][k];
                    best = l;
                }
            v[i][k] = score + e[k][sym];
            ptr[i][k] = best;
        }
    }
    std::size_t k = 0;
    for (std::size_t l = 1; l < n; ++l)
        if (v[L - 1][l] > v[L - 1][k]) k = l;
    double logp = v[L - 1][k];
    std::string path(L, '?');
    for (std::size_t i = L; i-- > 0;) {
        path[i] = names[k][0];
        if (i > 0) k = ptr[i][k];
    }
    std::printf("%s\nlog P = %.6f\n", path.c_str(), logp);
}
```

```hint
Keep a back-pointer table `ptr[i][k]` next to the score table. Replace the best predecessor only when a candidate
is **strictly** greater, and the smaller index wins ties automatically.
```

```hint
The traceback starts at the best final state and goes from position `n - 1` down to `1`, each time setting
`k = ptr[i][k]`. Write the path from the back.
```

```stdin
2 123456
Fair Loaded
0.5 0.5
0.95 0.05
0.10 0.90
0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667
0.1 0.1 0.1 0.1 0.1 0.5
616544356513342246666466556466636666664665654216231211162461
```

```expected
FFFFFFFFFFFFFFFFFLLLLLLLLLLLLLLLLLLLLLLLLLLFFFFFFFFFFFFFFFFF
log P = -100.474577
```

```stdin
2 xyz
A B
0.5 0.5
0.6 0.4
0.3 0.7
0.5 0.3 0.2
0.1 0.2 0.7
xzyyzyx
```

```expected
ABBBBAA
log P = -10.916754
```

```stdin
3 ab
s t u
1 0 0
0 1 0
0 0 1
1 0 0
0.5 0.5
0.9 0.1
0.2 0.8
abbaab
```

```expected hidden
stustu
log P = -4.240527
```

```stdin
2 ACGT
island background
0.1 0.9
0.98 0.02
0.01 0.99
0.1 0.4 0.4 0.1
0.3 0.2 0.2 0.3
ATTATAACGCGGCGCCGCGGGCGCTATAATATTAACGCCGCGGCATTA
```

```expected hidden
bbbbbbbiiiiiiiiiiiiiiiiibbbbbbbbbbbbbbbbbbbbbbbb
log P = -65.786542
```
:::

:::exercise Posterior probabilities {medium}
Compute the posterior probability of every state at every position with the scaled forward–backward algorithm,
and the posterior-decoded path.

**Input:** an HMM in the module's format (all probabilities strictly positive) followed by the observed sequence.
**Output:** one line per position `i` (1-based): `i symbol p_1 p_2 ... p_S best`, where `p_k` is
`P(π_i = k | x)` with exactly 3 decimals and `best` is the first character of the name of the state with the
highest posterior (ties: the smaller index).

```cpp starter
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int S;
    std::string alphabet;
    std::cin >> S >> alphabet;
}
```

```cpp solution
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int S;
    std::string alphabet;
    std::cin >> S >> alphabet;
    std::size_t n = static_cast<std::size_t>(S), K = alphabet.size();
    std::vector<std::string> names(n);
    for (auto& nm : names) std::cin >> nm;
    std::vector<double> init(n);
    std::vector<std::vector<double>> a(n, std::vector<double>(n)), e(n, std::vector<double>(K));
    for (auto& x : init) std::cin >> x;
    for (auto& row : a)
        for (auto& x : row) std::cin >> x;
    for (auto& row : e)
        for (auto& x : row) std::cin >> x;
    std::string x;
    std::cin >> x;
    std::size_t L = x.size();
    auto em = [&](std::size_t k, std::size_t i) { return e[k][alphabet.find(x[i])]; };
    std::vector<std::vector<double>> f(L, std::vector<double>(n)), b(L, std::vector<double>(n));
    std::vector<double> c(L);
    for (std::size_t i = 0; i < L; ++i) {
        for (std::size_t k = 0; k < n; ++k) {
            if (i == 0) f[i][k] = init[k] * em(k, 0);
            else {
                double s = 0;
                for (std::size_t l = 0; l < n; ++l) s += f[i - 1][l] * a[l][k];
                f[i][k] = em(k, i) * s;
            }
        }
        c[i] = 0;
        for (double v : f[i]) c[i] += v;
        for (double& v : f[i]) v /= c[i];
    }
    for (std::size_t k = 0; k < n; ++k) b[L - 1][k] = 1.0;
    for (std::size_t i = L - 1; i-- > 0;)
        for (std::size_t k = 0; k < n; ++k) {
            double s = 0;
            for (std::size_t l = 0; l < n; ++l) s += a[k][l] * em(l, i + 1) * b[i + 1][l];
            b[i][k] = s / c[i + 1];
        }
    for (std::size_t i = 0; i < L; ++i) {
        std::printf("%zu %c", i + 1, x[i]);
        std::size_t best = 0;
        std::vector<double> post(n);
        for (std::size_t k = 0; k < n; ++k) {
            post[k] = f[i][k] * b[i][k];
            if (post[k] > post[best]) best = k;
        }
        for (double p : post) std::printf(" %.3f", p);
        std::printf(" %c\n", names[best][0]);
    }
}
```

```hint
Scale the forward values at each position by their sum `c_i`, and divide each backward step by `c_{i+1}`. Then the
posterior is just the product `f̂_k(i) · b̂_k(i)`, with no division by `P(x)`.
```

```hint
Check yourself: at every position the posteriors must add up to 1.
```

```stdin
2 123456
F L
0.5 0.5
0.95 0.05
0.10 0.90
0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667
0.1 0.1 0.1 0.1 0.1 0.5
2316542255256666666664
```

```expected
1 2 0.791 0.209 F
2 3 0.825 0.175 F
3 1 0.832 0.168 F
4 6 0.813 0.187 F
5 5 0.869 0.131 F
6 4 0.897 0.103 F
7 2 0.905 0.095 F
8 2 0.898 0.102 F
9 5 0.871 0.129 F
10 5 0.815 0.185 F
11 2 0.712 0.288 F
12 5 0.524 0.476 F
13 6 0.186 0.814 L
14 6 0.068 0.932 L
15 6 0.027 0.973 L
16 6 0.013 0.987 L
17 6 0.009 0.991 L
18 6 0.009 0.991 L
19 6 0.015 0.985 L
20 6 0.032 0.968 L
21 6 0.081 0.919 L
22 4 0.222 0.778 L
```

```stdin
2 xyz
A B
0.5 0.5
0.6 0.4
0.3 0.7
0.5 0.3 0.2
0.1 0.2 0.7
xzyyzyx
```

```expected
1 x 0.789 0.211 A
2 z 0.286 0.714 B
3 y 0.487 0.513 B
4 y 0.477 0.523 B
5 z 0.240 0.760 B
6 y 0.565 0.435 A
7 x 0.795 0.205 A
```

```stdin
3 ACGT
low mid high
0.4 0.3 0.3
0.8 0.1 0.1
0.1 0.8 0.1
0.1 0.1 0.8
0.4 0.1 0.1 0.4
0.25 0.25 0.25 0.25
0.05 0.45 0.45 0.05
ATATTGCGCGGCAT
```

```expected hidden
1 A 0.816 0.170 0.014 l
2 T 0.836 0.159 0.005 l
3 A 0.827 0.167 0.005 l
4 T 0.788 0.199 0.014 l
5 T 0.672 0.249 0.079 l
6 G 0.153 0.222 0.625 h
7 C 0.041 0.166 0.793 h
8 G 0.017 0.134 0.850 h
9 C 0.012 0.126 0.862 h
10 G 0.016 0.142 0.842 h
11 G 0.035 0.188 0.777 h
12 C 0.122 0.271 0.607 h
13 A 0.524 0.368 0.108 l
14 T 0.580 0.364 0.056 l
```
:::

:::exercise Viterbi training {hard}
Run **one round** of Viterbi training: decode the sequence with the current parameters (the Viterbi rules of the
first exercise, including its tie-breaking), then re-estimate the transition and emission probabilities by counting
along the decoded path, with a **pseudocount of 1** added to every count:

- `T(k, l)` = 1 + the number of positions `i` with `π_i = k` and `π_{i+1} = l`; the new `a(k, l) = T(k, l) / Σ_l' T(k, l')`.
- `M(k, b)` = 1 + the number of positions with `π_i = k` and `x_i = b`; the new `e_k(b) = M(k, b) / Σ_b' M(k, b')`.

The initial probabilities are not re-estimated.

**Input:** an HMM in the module's format followed by the observed sequence.
**Output:** the decoded path (first characters of the state names), then the new transition matrix (`S` lines), then
the new emission matrix (`S` lines), all values with exactly 3 decimals separated by single spaces.

```cpp starter
#include <cmath>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int S;
    std::string alphabet;
    std::cin >> S >> alphabet;
}
```

```cpp solution
#include <cmath>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int S;
    std::string alphabet;
    std::cin >> S >> alphabet;
    std::size_t n = static_cast<std::size_t>(S), K = alphabet.size();
    std::vector<std::string> names(n);
    for (auto& nm : names) std::cin >> nm;
    std::vector<double> init(n);
    std::vector<std::vector<double>> a(n, std::vector<double>(n)), e(n, std::vector<double>(K));
    for (auto& x : init) std::cin >> x, x = std::log(x);
    for (auto& row : a)
        for (auto& x : row) std::cin >> x, x = std::log(x);
    for (auto& row : e)
        for (auto& x : row) std::cin >> x, x = std::log(x);
    std::string x;
    std::cin >> x;
    std::size_t L = x.size();

    std::vector<std::vector<double>> v(L, std::vector<double>(n));
    std::vector<std::vector<std::size_t>> ptr(L, std::vector<std::size_t>(n, 0));
    for (std::size_t k = 0; k < n; ++k) v[0][k] = init[k] + e[k][alphabet.find(x[0])];
    for (std::size_t i = 1; i < L; ++i) {
        std::size_t sym = alphabet.find(x[i]);
        for (std::size_t k = 0; k < n; ++k) {
            std::size_t best = 0;
            double score = v[i - 1][0] + a[0][k];
            for (std::size_t l = 1; l < n; ++l)
                if (v[i - 1][l] + a[l][k] > score) {
                    score = v[i - 1][l] + a[l][k];
                    best = l;
                }
            v[i][k] = score + e[k][sym];
            ptr[i][k] = best;
        }
    }
    std::vector<std::size_t> path(L);
    std::size_t k = 0;
    for (std::size_t l = 1; l < n; ++l)
        if (v[L - 1][l] > v[L - 1][k]) k = l;
    for (std::size_t i = L; i-- > 0;) {
        path[i] = k;
        if (i > 0) k = ptr[i][k];
    }
    std::vector<std::vector<double>> T(n, std::vector<double>(n, 1.0)), M(n, std::vector<double>(K, 1.0));
    for (std::size_t i = 0; i < L; ++i) {
        M[path[i]][alphabet.find(x[i])] += 1;
        if (i + 1 < L) T[path[i]][path[i + 1]] += 1;
    }
    for (std::size_t i = 0; i < L; ++i) std::printf("%c", names[path[i]][0]);
    std::printf("\n");
    for (auto* mat : {&T, &M})
        for (const auto& row : *mat) {
            double sum = 0;
            for (double c : row) sum += c;
            for (std::size_t j = 0; j < row.size(); ++j) std::printf("%s%.3f", j ? " " : "", row[j] / sum);
            std::printf("\n");
        }
}
```

```hint
Reuse your Viterbi code to get the path as a vector of state **indices**. Then initialize every count to 1 and walk
the path once, counting transitions between consecutive positions and emissions at each position.
```

```hint
A state that never occurs in the path still gets a row: all counts are the pseudocount 1, so its new row is
uniform.
```

```stdin
2 123456
F L
0.5 0.5
0.95 0.05
0.10 0.90
0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667
0.1 0.1 0.1 0.1 0.1 0.5
616544356513342246666466556466636666664665654216231211162461
```

```expected
FFFFFFFFFFFFFFFFFLLLLLLLLLLLLLLLLLLLLLLLLLLFFFFFFFFFFFFFFFFF
0.943 0.057
0.071 0.929
0.225 0.175 0.125 0.175 0.125 0.175
0.031 0.031 0.062 0.125 0.125 0.625
```

```stdin
2 xyz
A B
0.5 0.5
0.6 0.4
0.3 0.7
0.5 0.3 0.2
0.1 0.2 0.7
xzyyzyx
```

```expected
ABBBBAA
0.500 0.500
0.333 0.667
0.500 0.333 0.167
0.143 0.429 0.429
```

```stdin
2 ACGT
island background
0.1 0.9
0.98 0.02
0.01 0.99
0.1 0.4 0.4 0.1
0.3 0.2 0.2 0.3
ATTATAACGCGGCGCCGCGGGCGCTATAATATTAACGCCGCGGCATTA
```

```expected hidden
bbbbbbbiiiiiiiiiiiiiiiiibbbbbbbbbbbbbbbbbbbbbbbb
0.895 0.105
0.062 0.938
0.048 0.429 0.476 0.048
0.371 0.171 0.143 0.314
```

```stdin
2 HT
fair biased
0.5 0.5
0.9 0.1
0.1 0.9
0.5 0.5
0.8 0.2
TTTTT
```

```expected hidden
fffff
0.833 0.167
0.500 0.500
0.143 0.857
0.500 0.500
```
:::
