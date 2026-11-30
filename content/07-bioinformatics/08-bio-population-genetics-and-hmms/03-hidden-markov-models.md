---
title: Hidden Markov Models and the Forward Algorithm
summary: CpG islands and the dishonest casino, Markov chains, hidden Markov models as states plus emissions, the probability of a path, and the forward algorithm computed safely in log space.
---

## Sequences with hidden structure

Many biological sequences are mixtures of regions with different statistics: genes and the DNA between them,
exons and introns, transmembrane helices and loops in a protein. We see the letters; we don't see which kind of
region each letter belongs to. **Hidden Markov models** (HMMs) are the standard tool for exactly this situation.
Two classic examples set the scene.

**CpG islands.** In vertebrate genomes the dinucleotide `CG` (written CpG, the `p` being the phosphate between
the bases) is rare: it occurs at about a quarter of the frequency you'd expect from the `C` and `G` content. The
cause is chemistry. The `C` of a CpG is often **methylated**, and methylated cytosine tends to mutate into `T`,
so over evolutionary time CpGs erode. Near the start of many genes, however, methylation is suppressed, and there
the CpGs survive: stretches of a few hundred to a few thousand bases rich in `C`, `G` and `CG`, called **CpG
islands**. Finding them helps find genes.

**The dishonest casino** (from Durbin, Eddy, Krogh and Mitchison's *Biological Sequence Analysis*). A casino uses
a fair die most of the time but occasionally switches to a loaded die that rolls `6` half the time. You see the
rolls, not the die. When was the loaded die in use?

## Markov chains

A **Markov chain** generates a sequence one symbol at a time where each symbol depends only on the previous one:
`P(x_i | x_1 ... x_{i-1}) = P(x_i | x_{i-1}) = a(x_{i-1}, x_i)`. The matrix `a` is the **transition matrix**,
and each of its rows sums to 1. The probability of a whole sequence is

> `P(x) = π(x_1) · a(x_1, x_2) · a(x_2, x_3) · ... · a(x_{n-1}, x_n)`

with `π` the initial distribution. Fitting one chain to known CpG islands and another to the rest of the genome
already makes a decent classifier: score a sequence by the **log-odds** `log P(x | island) - log P(x | other)`
and call it an island if the score is positive.

## Hidden Markov models

That classifier needs the sequence to be cut into pieces in advance. An HMM instead models the switching itself:

- a set of hidden **states** (fair `F`, loaded `L`),
- **initial** probabilities `π(k)` and **transition** probabilities `a(k, l)` between states (a Markov chain on
  the states, which we never see),
- **emission** probabilities `e_k(b)`: in state `k`, the model outputs symbol `b`.

The hidden **path** `π_1 π_2 ... π_n` and the observed sequence `x_1 ... x_n` have joint probability

> `P(x, π) = π(π_1) · e_{π_1}(x_1) · Π_{i=2..n} a(π_{i-1}, π_i) · e_{π_i}(x_i)`.

```cpp run
#include <cmath>
#include <cstdio>
#include <string>

int main() {
    // dishonest casino: state 0 = F (fair), 1 = L (loaded)
    const double init[2] = {0.5, 0.5};
    const double a[2][2] = {{0.95, 0.05}, {0.10, 0.90}};
    const double e[2][6] = {{1 / 6.0, 1 / 6.0, 1 / 6.0, 1 / 6.0, 1 / 6.0, 1 / 6.0}, {0.1, 0.1, 0.1, 0.1, 0.1, 0.5}};

    std::string rolls = "266666";
    for (std::string path : {"FFFFFF", "FLLLLL", "LLLLLL"}) {
        double logp = 0;
        for (std::size_t i = 0; i < rolls.size(); ++i) {
            int k = path[i] == 'F' ? 0 : 1;
            logp += std::log(i == 0 ? init[k] : a[path[i - 1] == 'F' ? 0 : 1][k]);
            logp += std::log(e[k][rolls[i] - '1']);
        }
        std::printf("P(x, %s) = %.3e   (log %.4f)\n", path.c_str(), std::exp(logp), logp);
    }
}
```

```output
P(x, FFFFFF) = 8.292e-06   (log -11.7002)
P(x, FLLLLL) = 8.543e-05   (log -9.3678)
P(x, LLLLLL) = 9.226e-04   (log -6.9883)
```

Of these three paths, "loaded all along" explains the rolls best. The first roll, a `2`, is less likely under the
loaded die (0.1 instead of 1/6), but starting fair would mean paying a factor of 0.05 for the switch to the loaded
die afterwards, which costs far more.

## The forward algorithm

The probability of the observed sequence on its own, `P(x)`, sums `P(x, π)` over **all** hidden paths. There are
`S^n` of them, but dynamic programming collapses the sum. Let `f_k(i)` be the probability of emitting
`x_1 ... x_i` and being in state `k` at position `i`:

> `f_k(1) = π(k) · e_k(x_1)`,
> `f_k(i) = e_k(x_i) · Σ_l f_l(i-1) · a(l, k)`,
> `P(x) = Σ_k f_k(n)`.

That's O(n·S²) time. `P(x)` is the **likelihood** of the model: it is how parameters are compared and trained
(the Baum–Welch algorithm), and how a sequence is scored against a family model (HMMER searches protein databases
with profile HMMs this way).

## Underflow, and computing in log space

Every step multiplies by numbers below 1. With dice, each roll contributes a factor around 0.15; after 400 rolls
the probability is about 10^-330, below the smallest positive `double` (about 10^-308 for normal numbers): it
becomes **0**, and every later step stays 0.

The fix is to work with logarithms. Products become sums, but the forward algorithm also **adds**
probabilities. For that, use the **log-sum-exp** trick:

> `log(e^a + e^b) = m + log(e^(a - m) + e^(b - m))` with `m = max(a, b)`.

The largest term becomes `e^0 = 1`, so nothing underflows or overflows. (An alternative is **scaling**: divide
the `f` values at each position by their sum and add up the logarithms of the scale factors.)

```cpp run
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <limits>
#include <string>
#include <vector>

double log_sum_exp(double a, double b) {
    if (a == -std::numeric_limits<double>::infinity()) return b;
    if (b == -std::numeric_limits<double>::infinity()) return a;
    double m = std::max(a, b);
    return m + std::log(std::exp(a - m) + std::exp(b - m));
}

int main() {
    const double init[2] = {0.5, 0.5};
    const double a[2][2] = {{0.95, 0.05}, {0.10, 0.90}};
    const double e[2][6] = {{1 / 6.0, 1 / 6.0, 1 / 6.0, 1 / 6.0, 1 / 6.0, 1 / 6.0}, {0.1, 0.1, 0.1, 0.1, 0.1, 0.5}};

    std::string x;
    for (int i = 0; i < 100; ++i) x += "3616426";    // 700 rolls

    // naive forward with plain probabilities
    double f[2] = {init[0] * e[0][x[0] - '1'], init[1] * e[1][x[0] - '1']};
    for (std::size_t i = 1; i < x.size(); ++i) {
        double g[2];
        for (int k = 0; k < 2; ++k) g[k] = e[k][x[i] - '1'] * (f[0] * a[0][k] + f[1] * a[1][k]);
        f[0] = g[0], f[1] = g[1];
    }
    std::printf("naive:     P(x) = %g\n", f[0] + f[1]);

    // log space
    double lf[2] = {std::log(init[0] * e[0][x[0] - '1']), std::log(init[1] * e[1][x[0] - '1'])};
    for (std::size_t i = 1; i < x.size(); ++i) {
        double g[2];
        for (int k = 0; k < 2; ++k)
            g[k] = std::log(e[k][x[i] - '1']) + log_sum_exp(lf[0] + std::log(a[0][k]), lf[1] + std::log(a[1][k]));
        lf[0] = g[0], lf[1] = g[1];
    }
    std::printf("log space: log P(x) = %.4f\n", log_sum_exp(lf[0], lf[1]));
}
```

```output
naive:     P(x) = 0
log space: log P(x) = -1174.8161
```

> **Tip:** Precompute the logarithms of all parameters once. `std::log(0.0)` is `-inf`, which is the correct log of
> an impossible transition, and `-inf + x` stays `-inf`; just make sure `log_sum_exp` handles two `-inf`
> arguments, as above, instead of computing `-inf - (-inf) = NaN`.

## A file format for HMMs

The exercises in this module describe an HMM in plain text:

```
2 123456                         number of states S, then the alphabet (one character per symbol)
F L                              state names
0.5 0.5                          initial probabilities, one per state
0.95 0.05                        S rows of transition probabilities
0.10 0.90
0.1667 0.1667 0.1667 0.1667 0.1667 0.1665     S rows of emission probabilities, in alphabet order
0.1 0.1 0.1 0.1 0.1 0.5
266666                           the observed sequence
```

:::quiz
Why is the CG dinucleotide rare in most of the human genome?

- [ ] Because `C` and `G` are rare bases.
- [x] Because methylated cytosines in CpG tend to mutate to thymine, eroding CpGs over time.
- [ ] Because CpG islands are deleted during replication.
- [ ] Because `CG` codes for a stop codon.

The `C`s of CpG dinucleotides are frequently methylated, and methyl-cytosine deaminates to `T`. CpG islands are
regions where methylation, and therefore this erosion, is suppressed.
:::

:::quiz
In the forward algorithm, what does `f_k(i)` represent?

- [ ] The probability of the most likely path ending in state `k` at position `i`.
- [x] The probability of emitting `x_1..x_i` and being in state `k` at position `i`, summed over all paths.
- [ ] The probability of state `k` at position `i` given the whole sequence.
- [ ] The probability of emitting `x_i` from state `k`.

The forward variable **sums** over all ways to reach state `k` at position `i`. Replacing that sum by a maximum
gives Viterbi (next lesson); combining it with the backward variable gives posterior probabilities.
:::

## Exercises

:::exercise Probability of a hidden path {easy}
Compute the probability of a path through a Markov chain of states.

**Input:** the number of states `S` and a string of `S` one-character state names, then `S` initial probabilities,
then the `S × S` transition matrix, then the path (a string of state names).
**Output:** two lines: `log P = X` (natural log, 6 decimals) and `P = Y` in scientific notation with 6 significant
decimals (`printf("%.6e")`).

```cpp starter
#include <cmath>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int S;
    std::string names;
    std::cin >> S >> names;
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
    std::string names;
    std::cin >> S >> names;
    std::size_t n = static_cast<std::size_t>(S);
    std::vector<double> init(n);
    std::vector<std::vector<double>> a(n, std::vector<double>(n));
    for (auto& x : init) std::cin >> x;
    for (auto& row : a)
        for (auto& x : row) std::cin >> x;
    std::string path;
    std::cin >> path;
    double logp = 0;
    for (std::size_t i = 0; i < path.size(); ++i) {
        std::size_t k = names.find(path[i]);
        logp += std::log(i == 0 ? init[k] : a[names.find(path[i - 1])][k]);
    }
    std::printf("log P = %.6f\nP = %.6e\n", logp, std::exp(logp));
}
```

```hint
`names.find(c)` turns a state character into its index.
```

```hint
Sum logarithms instead of multiplying probabilities; `std::exp` at the end gives the probability back (as long as
it doesn't underflow).
```

```stdin
2 FL
0.5 0.5
0.95 0.05
0.10 0.90
FFFFFFFFLLLFFFFFFLLL
```

```expected
log P = -10.024158
P = 4.431628e-05
```

```stdin
2 AB
0.3 0.7
0.4 0.6
0.2 0.8
B
```

```expected
log P = -0.356675
P = 7.000000e-01
```

```stdin
3 xyz
0.2 0.3 0.5
0.1 0.6 0.3
0.5 0.25 0.25
0.3 0.3 0.4
zxyyzzxzyxxzyyyzxxxzyzyyxzzxzy
```

```expected hidden
log P = -37.890284
P = 3.503151e-17
```
:::

:::exercise Emissions along a known path {medium}
Given an HMM, a sequence and a hidden path, compute `log P(x | π) = Σ_i log e_{π_i}(x_i)` (only the emissions)
and `log P(x, π)` (emissions and transitions, with the initial probability for the first state).

**Input:** an HMM in the module's format (`S` and the alphabet; state names; initial probabilities; transitions;
emissions), then the observed sequence, then the hidden path written with **one-character** state names.
**Output:** `log P(x|path) = X` and `log P(x,path) = Y`, each with 6 decimals.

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
    std::size_t n = static_cast<std::size_t>(S);
    std::string names;
    for (std::size_t k = 0; k < n; ++k) {
        std::string nm;
        std::cin >> nm;
        names += nm[0];
    }
    std::vector<double> init(n);
    std::vector<std::vector<double>> a(n, std::vector<double>(n)), e(n, std::vector<double>(alphabet.size()));
    for (auto& x : init) std::cin >> x;
    for (auto& row : a)
        for (auto& x : row) std::cin >> x;
    for (auto& row : e)
        for (auto& x : row) std::cin >> x;
    std::string x, path;
    std::cin >> x >> path;
    double emit = 0, joint = 0;
    for (std::size_t i = 0; i < x.size(); ++i) {
        std::size_t k = names.find(path[i]);
        double le = std::log(e[k][alphabet.find(x[i])]);
        emit += le;
        joint += le + std::log(i == 0 ? init[k] : a[names.find(path[i - 1])][k]);
    }
    std::printf("log P(x|path) = %.6f\nlog P(x,path) = %.6f\n", emit, joint);
}
```

```hint
Read the state names as words and keep their first characters in a string, so `names.find(c)` maps path letters
to state indices, and `alphabet.find(c)` maps symbols to emission columns.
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
FFFFFFFFLLLFFFFFFLLLLLLLLLLLLLLLLLLLLLLLLFFFFFFFFFFFFLLLLLFF
```

```expected
log P(x|path) = -91.663230
log P(x,path) = -112.537823
```

```stdin
2 xyz
A B
0.5 0.5
0.6 0.4
0.3 0.7
0.5 0.3 0.2
0.1 0.2 0.7
zz
AB
```

```expected
log P(x|path) = -1.966113
log P(x,path) = -3.575551
```

```stdin
2 ACGT
plus minus
0.5 0.5
0.99 0.01
0.005 0.995
0.15 0.35 0.35 0.15
0.3 0.2 0.2 0.3
ACGCGCGTATATTA
ppppppppmmmmmm
```

```expected hidden
log P(x|path) = -17.317010
log P(x,path) = -22.710742
```
:::

:::exercise Forward algorithm in log space {hard}
Compute the log-likelihood `log P(x)` of an observed sequence under an HMM with the forward algorithm. Sequences
can be long enough that plain probabilities underflow to 0, so work in log space (log-sum-exp) or with scaling.
Some parameters may be 0.

**Input:** an HMM in the module's format followed by the observed sequence.
**Output:** `log P(x) = X` with 6 decimals.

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
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <iostream>
#include <limits>
#include <string>
#include <vector>

const double NEG_INF = -std::numeric_limits<double>::infinity();

double lse(double a, double b) {
    if (a == NEG_INF) return b;
    if (b == NEG_INF) return a;
    double m = std::max(a, b);
    return m + std::log(std::exp(a - m) + std::exp(b - m));
}

int main() {
    int S;
    std::string alphabet;
    std::cin >> S >> alphabet;
    std::size_t n = static_cast<std::size_t>(S), K = alphabet.size();
    for (std::size_t k = 0; k < n; ++k) {
        std::string nm;
        std::cin >> nm;
    }
    std::vector<double> init(n);
    std::vector<std::vector<double>> a(n, std::vector<double>(n)), e(n, std::vector<double>(K));
    for (auto& x : init) std::cin >> x, x = std::log(x);
    for (auto& row : a)
        for (auto& x : row) std::cin >> x, x = std::log(x);
    for (auto& row : e)
        for (auto& x : row) std::cin >> x, x = std::log(x);
    std::string x;
    std::cin >> x;
    std::vector<double> f(n), g(n);
    for (std::size_t k = 0; k < n; ++k) f[k] = init[k] + e[k][alphabet.find(x[0])];
    for (std::size_t i = 1; i < x.size(); ++i) {
        std::size_t sym = alphabet.find(x[i]);
        for (std::size_t k = 0; k < n; ++k) {
            double s = NEG_INF;
            for (std::size_t l = 0; l < n; ++l) s = lse(s, f[l] + a[l][k]);
            g[k] = s + e[k][sym];
        }
        f.swap(g);
    }
    double total = NEG_INF;
    for (double v : f) total = lse(total, v);
    std::printf("log P(x) = %.6f\n", total);
}
```

```hint
Take the logarithm of every parameter as you read it. Then the recursion is
`f_k(i) = log e_k(x_i) + logsumexp over l of (f_l(i-1) + log a(l, k))`.
```

```hint
A zero probability becomes `-inf`. Your `logsumexp` must return the other argument when one is `-inf`, or the
subtraction `-inf - (-inf)` produces `NaN`.
```

```hint
Keep two vectors for positions `i - 1` and `i` and swap them; there's no need to store the whole table for the
likelihood.
```

```stdin
2 123456
F L
0.5 0.5
0.95 0.05
0.10 0.90
0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667
0.1 0.1 0.1 0.1 0.1 0.5
266666
```

```expected
log P(x) = -6.782935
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
log P(x) = -8.399723
```

```stdin
2 123456
F L
0.5 0.5
0.95 0.05
0.10 0.90
0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667
0.1 0.1 0.1 0.1 0.1 0.5
2341266444552655336164434566666636153645664424126566653663144551536444642525266362452551533616566633456661243423342654123511612342151355333341366214551151611565555142253316555361632225356332215565665366226346124132642166524264354424624421552645243115235434255644666166216666134256655651115325253415323121353133415562535612166562621365663525535352466316412142356625121366456666315426326666666632541235131564464363614156623112314625442464532564664566435136664464331246521562226252663332416645435335466226615664123366236435665161446564466361344565632513524436151362421141346421456232266213532232455234353255456626656352665153241222412246326636426515342346666422464461666626153662246555252144134544251436
```

```expected hidden
log P(x) = -1232.954638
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
abba
```

```expected hidden
log P(x) = -3.912023
```
:::
