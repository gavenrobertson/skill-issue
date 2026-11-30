---
title: Autoregressive Generation and Sampling
summary: How a decoder-only model turns logits into text one token at a time, and the decoding strategies that choose each token (greedy, temperature, top-k and top-p), specified exactly with the track's splitmix64 generator so every sample is reproducible.
---

A decoder-only language model (GPT, Llama, Mistral) is a stack of transformer blocks with an embedding
layer in front and a **language-model head** behind: a dense layer from `d_model` to the vocabulary size
`V` (often tied to the embedding matrix, `logits = h · E^T`). For every position it outputs `V`
**logits**, unnormalized scores for what the next token should be. Training teaches it to predict token
`i + 1` from tokens `0..i` with the cross-entropy loss you know from the neural networks module.

## The generation loop

To generate text, the model predicts one token, appends it, and repeats:

```
tokens = tokenize(prompt)
repeat up to max_new_tokens times:
    logits = model(tokens)[last position]       # V scores for the next token
    next   = choose(logits)                     # greedy, or sample
    if next == end_of_sequence: stop
    tokens.append(next)
```

This is **autoregressive** generation: each output becomes part of the next input. Two consequences
shape all LLM serving systems. First, generation is inherently **sequential**: token 50 can't be
computed before token 49. Second, the naive loop recomputes the whole sequence at every step, which
lesson 5 fixes with the KV cache.

Everything interesting about *what* text comes out happens in `choose`.

## Greedy decoding

Pick the token with the largest logit (ties: the smaller ID). It is deterministic and good for short
factual answers, but on longer text it tends to loop ("I think that I think that I think...") because the
most likely continuation of a repetition is often more repetition.

```cpp run
#include <cstddef>
#include <iostream>
#include <string>
#include <vector>

int main() {
    // a "bigram language model": logits[prev][next]
    std::vector<std::string> vocab{"<eos>", "the", "cat", "sat", "on", "mat"};
    std::vector<std::vector<double>> logits{
        {0, 3, 0, 0, 0, 0},       // after <eos> (used as the start token)
        {0, 0, 2.5, 0, 0, 2.4},   // after "the": cat slightly ahead of mat
        {0.5, 0, 0, 3, 0, 0},     // after "cat"
        {0, 0, 0, 0, 3, 0},       // after "sat"
        {0, 3, 0, 0, 0, 0},       // after "on"
        {2, 0, 0, 0.5, 0, 0},     // after "mat"
    };
    int tok = 0;
    for (int step = 0; step < 12; ++step) {
        const auto& row = logits[static_cast<std::size_t>(tok)];
        int best = 0;
        for (int v = 1; v < static_cast<int>(row.size()); ++v)
            if (row[static_cast<std::size_t>(v)] > row[static_cast<std::size_t>(best)]) best = v;   // ties: smaller id
        tok = best;
        if (tok == 0) break;
        std::cout << vocab[static_cast<std::size_t>(tok)] << ' ';
    }
    std::cout << '\n';
}
```

```output
the cat sat on the cat sat on the cat sat on
```

"the cat sat on the cat sat on...": greedy decoding falls into a loop and never chooses "mat", even
though it was almost as likely as "cat".

## Temperature

**Sampling** draws the next token at random from the model's distribution instead. **Temperature** `T`
reshapes that distribution first by dividing the logits:

```
p_i = softmax(logits / T)_i
```

- `T = 1`: the model's own distribution.
- `T < 1`: sharper; as `T -> 0` it approaches greedy.
- `T > 1`: flatter; more surprising (and more often wrong) tokens.

For logits `(2, 1, 0)`: at `T = 1` the probabilities are `(0.665, 0.245, 0.090)`; at `T = 0.5`,
`(0.867, 0.117, 0.016)`; at `T = 2`, `(0.506, 0.307, 0.186)`.

## Top-k and top-p

Even at a sensible temperature, a vocabulary of 100,000 tokens has a long **tail** of individually
unlikely but collectively significant tokens, and one bad draw from it can derail a whole answer.
Truncation methods cut the tail off before sampling:

- **top-k**: keep only the `k` most likely tokens.
- **top-p** (nucleus sampling, Holtzman et al., 2019): keep the smallest set of most likely tokens whose
  probabilities add up to at least `p` (for example 0.9). When the model is confident the nucleus is a
  handful of tokens; when it is unsure, it grows.

After truncation the kept probabilities are renormalized to sum to 1. llama.cpp chains these as a list
of **samplers** (`top_k -> top_p -> temperature -> dist` by default, plus repetition penalties and
others); Hugging Face calls them logits processors.

## The track's sampling rules

To make sampling reproducible to the last token, this track fixes every detail. Random numbers come from
the track's splitmix64 `Rng` from the ML foundations module:

```cpp
struct Rng {
    std::uint64_t state;
    explicit Rng(std::uint64_t seed) : state(seed) {}
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9e3779b97f4a7c15ULL);
        z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
        z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
        return z ^ (z >> 31);
    }
    double uniform() { return static_cast<double>(next() >> 11) * 0x1.0p-53; }   // [0, 1)
};
```

**Sampling one token** from logits `l_0 .. l_{V-1}` with temperature `T > 0`, `k` and `p`:

1. **Order** the tokens by logit, largest first; equal logits keep the smaller ID first.
2. **Top-k:** keep the first `k` tokens of that order (`k = 0` means keep all).
3. **Softmax** over the kept tokens: `w_i = exp((l_i - l_max) / T)`, `p_i = w_i / sum(w)`.
4. **Top-p:** walk the kept tokens in order, adding up `p_i`; keep tokens up to and including the first
   one where the running sum is `>= p` (`p = 1` keeps all). Renormalize the kept `p_i` to sum to 1.
5. **Draw** `u = rng.uniform()` (exactly one draw per sampled token). Walk the kept tokens in order,
   adding up their probabilities into `cum`; the result is the first token with `u < cum`. If rounding
   leaves no such token, take the last kept one.

Step 5 is **inverse-CDF sampling**: the tokens split `[0, 1)` into consecutive intervals whose lengths
are their probabilities, and `u` lands in exactly one of them.

```
probabilities   0.5        0.3       0.2
intervals    [0, 0.5)  [0.5, 0.8)  [0.8, 1)
u = 0.62 lands in the second interval -> token 2nd in order
```

> **Note:** Ordering by **logit** rather than by probability matters for exactness: two equal logits give
> bitwise-equal probabilities anyway, but two different logits can round to the same probability after
> `exp`, and sorting by the exact inputs avoids any ambiguity. Real implementations also differ in small
> ways (llama.cpp applies temperature *after* top-k and top-p by default; some libraries keep at least one
> token, or `min_keep` tokens, in top-p), which is why the same seed gives different text in different
> programs.

:::quiz
Logits are `(1, 3, 2, 3)` for tokens 0 to 3. With `k = 2`, which tokens survive top-k under the track's
rules?

- [ ] tokens 1 and 2
- [x] tokens 1 and 3
- [ ] tokens 3 and 1, in that order
- [ ] tokens 1, 2 and 3

The order is by logit descending with ties by smaller ID: `1 (3), 3 (3), 2 (2), 0 (1)`. The first two are
tokens 1 and 3, kept in the order 1, 3.
:::

:::quiz
After top-k and softmax the kept probabilities are `0.6, 0.25, 0.1, 0.05`. With `p = 0.8`, which tokens
remain, and with what renormalized probabilities?

- [ ] the first one only, `1.0`
- [x] the first two, `0.7059` and `0.2941`
- [ ] the first three, `0.6316`, `0.2632`, `0.1053`
- [ ] the first two, `0.6` and `0.25`

The running sums are `0.6` (below 0.8), then `0.85` (at least 0.8): keep two tokens. Renormalizing divides
by `0.85`: `0.6 / 0.85 = 0.7059` and `0.25 / 0.85 = 0.2941`.
:::

:::exercise Greedy choice and temperature {easy}
Report the greedy choice and the temperature-scaled distribution for a vector of logits.

**Input:** `V T`, then `V` logits.
**Output:** line 1: `greedy: i` (largest logit; ties go to the smaller ID). Line 2: `probs:` followed
by `softmax(logits / T)` with 4 decimals (compute it stably: `exp((l_i - l_max) / T)`).

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int v;
    double t;
    std::cin >> v >> t;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

int main() {
    int v;
    double t;
    std::cin >> v >> t;
    std::vector<double> l(v);
    for (auto& x : l) std::cin >> x;
    int best = 0;
    for (int i = 1; i < v; ++i)
        if (l[i] > l[best]) best = i;
    double sum = 0;
    std::vector<double> w(v);
    for (int i = 0; i < v; ++i) sum += w[i] = std::exp((l[i] - l[best]) / t);
    std::cout << "greedy: " << best << "\nprobs:";
    for (double x : w) std::cout << ' ' << fmt(x / sum, 4);
    std::cout << '\n';
}
```

```hint
The maximum logit is the greedy token's logit, so you can reuse it for the stable softmax.
```

```stdin
3 1
2 1 0
```

```expected
greedy: 0
probs: 0.6652 0.2447 0.0900
```

```stdin
3 0.5
2 1 0
```

```expected
greedy: 0
probs: 0.8668 0.1173 0.0159
```

```stdin
4 2
1 3 2 3
```

```expected hidden
greedy: 1
probs: 0.1237 0.3362 0.2039 0.3362
```
:::

:::exercise Top-k and top-p filtering {medium}
Apply steps 1 to 4 of the track's sampling rules (order, top-k, softmax with temperature, top-p with
renormalization) and print the surviving tokens.

**Input:** `V T k p`, then `V` logits.
**Output:** one line, the kept tokens in order as `id:prob` (renormalized, 4 decimals), separated by
spaces.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <numeric>
#include <string>
#include <vector>

int main() {
    int v, k;
    double t, p;
    std::cin >> v >> t >> k >> p;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <format>
#include <iostream>
#include <numeric>
#include <string>
#include <vector>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

int main() {
    int v, k;
    double t, top_p;
    std::cin >> v >> t >> k >> top_p;
    std::vector<double> l(v);
    for (auto& x : l) std::cin >> x;

    std::vector<int> order(v);
    std::iota(order.begin(), order.end(), 0);
    std::stable_sort(order.begin(), order.end(), [&](int a, int b) { return l[a] > l[b]; });
    if (k > 0 && k < v) order.resize(k);

    std::vector<double> prob(order.size());
    double sum = 0;
    for (std::size_t i = 0; i < order.size(); ++i) sum += prob[i] = std::exp((l[order[i]] - l[order[0]]) / t);
    for (double& x : prob) x /= sum;

    std::size_t keep = order.size();
    if (top_p < 1.0) {
        double cum = 0;
        for (std::size_t i = 0; i < order.size(); ++i) {
            cum += prob[i];
            if (cum >= top_p) {
                keep = i + 1;
                break;
            }
        }
    }
    double kept = 0;
    for (std::size_t i = 0; i < keep; ++i) kept += prob[i];
    for (std::size_t i = 0; i < keep; ++i)
        std::cout << (i ? " " : "") << order[i] << ':' << fmt(prob[i] / kept, 4);
    std::cout << '\n';
}
```

```hint
`std::stable_sort` with `l[a] > l[b]` orders by logit descending and keeps equal logits in their
original (ID) order.
```

```hint
After the top-k cut, the largest remaining logit is the first one in the order: use it for the stable
softmax.
```

```stdin
5 1 0 0.8
1.0 3.0 0.5 2.0 -1.0
```

```expected
1:0.7311 3:0.2689
```

```stdin
5 1 3 1
1.0 3.0 0.5 2.0 -1.0
```

```expected
1:0.6652 3:0.2447 0:0.0900
```

```stdin
4 0.7 3 0.95
2 2 1 0
```

```expected hidden
0:0.4465 1:0.4465 2:0.1070
```

```stdin
3 1 0 0.3
5 0 0
```

```expected hidden
0:1.0000
```
:::

:::exercise Inverse-CDF sampling with a seed {medium}
Draw tokens from a fixed probability distribution with the track's `Rng` and step 5 of the sampling
rules (tokens in ID order here).

**Input:** `V seed n`, then `V` probabilities (they sum to 1).
**Output:** line 1: the `n` sampled IDs separated by spaces. Line 2: `counts:` and how often each ID was
drawn.

```cpp starter
#include <cstdint>
#include <iostream>
#include <vector>

int main() {
    int v, n;
    std::uint64_t seed;
    std::cin >> v >> seed >> n;
}
```

```cpp solution
#include <cstdint>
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
};

int main() {
    int v, n;
    std::uint64_t seed;
    std::cin >> v >> seed >> n;
    std::vector<double> p(v);
    for (auto& x : p) std::cin >> x;
    Rng rng(seed);
    std::vector<int> counts(v, 0);
    for (int s = 0; s < n; ++s) {
        double u = rng.uniform(), cum = 0;
        int tok = v - 1;
        for (int i = 0; i < v; ++i) {
            cum += p[i];
            if (u < cum) {
                tok = i;
                break;
            }
        }
        ++counts[tok];
        std::cout << (s ? " " : "") << tok;
    }
    std::cout << "\ncounts:";
    for (int c : counts) std::cout << ' ' << c;
    std::cout << '\n';
}
```

```hint
Draw exactly one `u` per sample, then add probabilities into `cum` in ID order until `u < cum`.
```

```hint
If rounding makes the probabilities sum to slightly less than 1, a `u` very close to 1 might pass every
token: the rules say to take the last one.
```

```stdin
3 42 10
0.5 0.3 0.2
```

```expected
1 0 0 0 0 2 0 2 0 1
counts: 6 2 2
```

```stdin
4 7 12
0.1 0.2 0.3 0.4
```

```expected
2 0 3 2 2 1 2 2 1 2 1 3
counts: 1 3 6 2
```

```stdin
2 123 20
0.9 0.1
```

```expected hidden
0 1 0 0 0 0 1 0 0 0 0 1 0 0 1 0 0 0 0 0
counts: 16 4
```

```checks
must 0x9[eE]3779[bB]97[fF]4[aA]7[cC]15 :: Use the track's splitmix64 Rng.
```
:::
