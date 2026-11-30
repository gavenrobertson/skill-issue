---
title: LLMs as Next-Token Predictors
summary: What a large language model actually computes, how tokens, logits and sampling turn that into text, why the same prompt can give different answers, and what a context window is.
---

Every agent in this track is built around one component: a **large language model** (LLM). Before you
wire one into a loop, you need a precise picture of what it does, because almost every engineering
decision later (validation, retries, budgets, tests) follows from it.

An LLM is a function with a very simple interface:

> given a sequence of **tokens**, return a **probability distribution** over which token comes next.

That's all. Generating a whole reply is just calling that function over and over:

1. Feed in the tokens so far (your prompt, plus anything generated already).
2. Get a probability for every token in the vocabulary.
3. **Pick** one token from that distribution (this is called *sampling*).
4. Append it and repeat, until the model emits a special end-of-turn token or a length limit is hit.

This is called **autoregressive** generation: each new token depends on all the tokens before it,
including the ones the model itself just produced.

## Tokens

Models don't read characters or words; they read **tokens**, pieces of text from a fixed vocabulary of
roughly a hundred thousand or more entries. Common words are usually one token; rare words, names, code
and non-English text get split into several pieces. A tokenizer might split text like this (illustrative,
every model's tokenizer is different):

```
"Tokenization isn't magic"  ->  ["Token", "ization", " isn", "'t", " magic"]
```

Three consequences matter for engineering:

- **Everything is priced and limited in tokens**, not characters: input tokens, output tokens, the
  context window, rate limits.
- **Token counts are model-specific.** The same text can be a different number of tokens on different
  models, even from the same provider (a newer tokenizer may count the same text as noticeably more
  tokens). A different vendor's tokenizer gives wrong counts for Claude.
- **Rules of thumb are rough.** "About 4 characters per token" is a common estimate for English prose,
  but code, numbers and other languages can be much denser in tokens. When it matters, ask the API to
  count (you'll see how in the cost lesson).

## Logits, softmax and temperature

The network's raw output for each vocabulary entry is a real number called a **logit**. Logits become
probabilities with the **softmax** function:

```
p_i = exp(z_i / T) / sum_j exp(z_j / T)
```

`T` is the **temperature**. With `T = 1` you get the model's own distribution. Lower `T` sharpens it
(the most likely token gets even more likely); higher `T` flattens it. As `T` approaches 0, sampling
becomes **greedy decoding**: always take the most likely token.

```cpp run
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <vector>

// softmax with temperature; subtracting the max logit first avoids overflow in exp()
std::vector<double> softmax(const std::vector<double>& logits, double t) {
    double mx = *std::max_element(logits.begin(), logits.end());
    std::vector<double> p;
    double sum = 0;
    for (double z : logits) {
        p.push_back(std::exp((z - mx) / t));
        sum += p.back();
    }
    for (double& x : p) x /= sum;
    return p;
}

int main() {
    const char* tokens[] = {" Paris", " Lyon", " the", " a"};
    std::vector<double> logits = {5.0, 3.0, 2.0, 1.0};
    for (double t : {0.5, 1.0, 2.0}) {
        std::printf("T=%.1f:", t);
        auto p = softmax(logits, t);
        for (std::size_t i = 0; i < p.size(); ++i) std::printf("%s=%.3f", tokens[i], p[i]);
        std::printf("\n");
    }
}
```

```output
T=0.5: Paris=0.979 Lyon=0.018 the=0.002 a=0.000
T=1.0: Paris=0.831 Lyon=0.112 the=0.041 a=0.015
T=2.0: Paris=0.579 Lyon=0.213 the=0.129 a=0.078
```

> **Pitfall:** Computing `exp(z)` directly overflows to infinity for logits around 710 and above, and
> `inf / inf` is `NaN`. Subtracting the largest logit first gives exactly the same probabilities (the
> factor cancels) and keeps every exponent at or below 0.

## Truncating the distribution: top-k and top-p

Sampling from the full distribution occasionally picks a very unlikely token, and one bad token can
derail everything after it. Two common filters cut off the tail before sampling:

| Method | Keeps | Then |
| --- | --- | --- |
| **top-k** | the `k` most likely tokens | renormalize and sample |
| **top-p** (nucleus) | the smallest set of most likely tokens whose probabilities add up to at least `p` | renormalize and sample |
| **greedy** | only the single most likely token | no randomness |

Top-p adapts to the situation: when the model is confident, the nucleus may be a single token; when many
continuations are plausible, it keeps many.

## Why outputs vary

Because generation **samples**, the same prompt can produce different text on different calls. Even
"greedy" settings don't guarantee identical outputs from a hosted API: requests are batched with other
traffic on parallel hardware, and tiny floating-point differences can flip a near-tie between two tokens.
After one token differs, everything after it can differ too.

How much control you get over sampling depends on the provider and the API version. Many APIs accept
`temperature`, `top_p` and `top_k` parameters. **Claude's current API version does not:** on API version
`2026-10-21`, a Messages request that sends any of them is rejected with a 400 error, and the model always
uses its own sampling. Instead you steer behavior with the prompt, with
**effort** (how much the model thinks and works before answering, covered later), and with
**structured outputs** when you need a guaranteed shape.

The engineering consequence is the most important idea in this lesson: **treat model output as
non-deterministic input to your program.**

- Validate everything structured the model gives you (tool arguments, JSON) before acting on it.
- Test agent infrastructure against **scripted mock models**, so tests are deterministic. That's what
  every exercise in this track does: the network is off, and canned responses stand in for the model.
- Measure model *quality* statistically, with evals over many runs, not with one lucky sample.

## The context window

A model can only attend to a limited number of tokens at once: its **context window**. Everything the
model knows about your task in a given call must fit in it: the system prompt, tool definitions, the
whole conversation so far, any documents, *and* the reply it generates. Current Claude models have a
1M-token window and can generate up to 128K output tokens in one response (at the time of writing; the
[models overview](https://platform.claude.com/docs/en/about-claude/models/overview) has the current
numbers). You set an upper bound on the reply with the request's `max_tokens` parameter.

Two facts follow:

- **The model has no memory between calls.** It doesn't remember your previous request. If something
  matters, it has to be in this call's context (the next lesson shows how conversations work despite this).
- **More context isn't free.** Every token costs money and latency on every call, and a window stuffed
  with irrelevant material makes it harder for the model to find what matters. Context engineering gets a
  whole module later.

## Where the "intelligence" comes from

A model learns to predict the next token by **pretraining** on a huge amount of text. That gives it
broad knowledge up to a **training cutoff** date, but it would only continue documents. **Post-training**
(supervised fine-tuning and reinforcement learning, including from human and AI feedback) teaches it to
follow instructions, hold a conversation, refuse harmful requests, and, crucially for us, to **call tools**
by emitting structured requests instead of prose. Tool calling is still next-token prediction: the model
was trained to produce a particular structured format, and the API parses it for you.

:::quiz
You send the exact same request to a hosted model twice and get two different answers. What is the best
explanation?

- [ ] The model learned from your first request and changed its mind
- [x] Generation samples tokens from a probability distribution, so different runs can pick different tokens
- [ ] The API is broken; identical requests must give identical answers
- [ ] The second request had a smaller context window

The model's weights don't change between your calls, and it keeps no memory of earlier requests.
Sampling (plus tiny numerical differences on shared hardware) means outputs can legitimately differ.
:::

:::quiz
Which of these must fit inside the context window of a single call? Select all that apply.

- [x] The system prompt
- [x] The tool definitions
- [x] The earlier turns of the conversation
- [x] The reply the model generates
- [ ] Conversations the user had with the model last week, automatically

Everything the model sees and produces in one call shares the window. Nothing from other calls is
included unless *you* put it into this request.
:::

:::exercise Greedy decoding {easy}
Greedy decoding always picks the token with the **highest logit**.

**Input:** `n`, then `n` lines `token logit` (the token is a word without spaces, the logit a decimal
number, possibly negative).
**Output:** the chosen token. If several tokens share the highest logit, pick the one that appears
**first** in the input.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int n;
    std::cin >> n;
    // read n (token, logit) pairs and print the token with the highest logit
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    int n;
    std::cin >> n;
    std::string best;
    double bestLogit = 0;
    for (int i = 0; i < n; ++i) {
        std::string token;
        double logit;
        std::cin >> token >> logit;
        if (i == 0 || logit > bestLogit) {   // strictly greater: the first of equal logits wins
            best = token;
            bestLogit = logit;
        }
    }
    std::cout << best << '\n';
}
```

```hint
Remember the best token and its logit. Replace them only when a new logit is **strictly** greater, so
ties keep the earlier token.
```

```hint
Don't start `bestLogit` at `0`: all logits might be negative. Take the first token as the initial best.
```

```stdin
4
Paris 5.0
Lyon 3.0
the 2.0
a 1.0
```

```expected
Paris
```

```stdin
3
cat -2.5
dog -0.5
eel -1.0
```

```expected
dog
```

```stdin
3
x 1.5
y 2.25
z 2.25
```

```expected hidden
y
```
:::

:::exercise Softmax with temperature {medium}
Turn logits into probabilities with a temperature `T`:

```
p_i = exp(z_i / T) / sum_j exp(z_j / T)
```

Logits from a real model can be large, so compute it the numerically stable way: subtract the largest
logit from every logit before calling `std::exp`.

**Input:** the temperature `T` (`T > 0`), then `n`, then `n` lines `token logit`.
**Output:** one line per token, in input order: the token, a space, and its probability with exactly 4
digits after the decimal point.

```cpp starter
#include <cmath>
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

int main() {
    double t;
    int n;
    std::cin >> t >> n;
    std::vector<std::string> tokens(n);
    std::vector<double> logits(n);
    for (int i = 0; i < n; ++i) std::cin >> tokens[i] >> logits[i];
    // compute and print the probabilities
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

int main() {
    double t;
    int n;
    std::cin >> t >> n;
    std::vector<std::string> tokens(n);
    std::vector<double> logits(n);
    for (int i = 0; i < n; ++i) std::cin >> tokens[i] >> logits[i];

    double mx = *std::max_element(logits.begin(), logits.end());
    std::vector<double> p(n);
    double sum = 0;
    for (int i = 0; i < n; ++i) {
        p[i] = std::exp((logits[i] - mx) / t);   // every exponent is <= 0: no overflow
        sum += p[i];
    }
    std::cout << std::fixed << std::setprecision(4);
    for (int i = 0; i < n; ++i) std::cout << tokens[i] << ' ' << p[i] / sum << '\n';
}
```

```hint
`std::max_element` finds the largest logit. Subtract it inside the exponent: `std::exp((z - max) / t)`.
```

```hint
Print with `std::cout << std::fixed << std::setprecision(4)`.
```

```stdin
1.0
4
Paris 5.0
Lyon 3.0
the 2.0
a 1.0
```

```expected
Paris 0.8310
Lyon 0.1125
the 0.0414
a 0.0152
```

```stdin
0.5
2
yes 1.0
no 0.0
```

```expected
yes 0.8808
no 0.1192
```

```stdin
1.0
3
big 1000.0
bigger 1001.0
biggest 1002.0
```

```expected hidden
big 0.0900
bigger 0.2447
biggest 0.6652
```

```stdin
4.0
3
a 2.0
b 2.0
c 2.0
```

```expected hidden
a 0.3333
b 0.3333
c 0.3333
```

```checks
must std::exp :: Compute the exponentials with std::exp.
```
:::

:::exercise Nucleus filter {medium}
Implement the **top-p** filter. To keep the arithmetic exact, the distribution is given as positive
integer **weights** (a token's probability is its weight divided by the total), and `p` is a whole
percentage.

1. Sort the tokens by weight, largest first; ties by token, alphabetically.
2. Keep the shortest prefix of that order whose cumulative weight is **at least** `p` percent of the
   total, i.e. `100 * cumulative >= p * total`.

**Input:** `p` (1 to 100), then `n`, then `n` lines `token weight`.
**Output:** the kept tokens in sorted order, one per line as `token weight`, then a final line
`kept K of N`.

```cpp starter
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    long long p;
    int n;
    std::cin >> p >> n;
    std::vector<std::pair<std::string, long long>> items(n);
    for (auto& [token, weight] : items) std::cin >> token >> weight;
    // sort, then keep the nucleus
    std::cout << "kept 0 of " << n << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    long long p;
    int n;
    std::cin >> p >> n;
    std::vector<std::pair<std::string, long long>> items(n);
    long long total = 0;
    for (auto& [token, weight] : items) {
        std::cin >> token >> weight;
        total += weight;
    }
    std::sort(items.begin(), items.end(), [](const auto& a, const auto& b) {
        if (a.second != b.second) return a.second > b.second;
        return a.first < b.first;
    });
    long long cumulative = 0;
    int kept = 0;
    for (const auto& [token, weight] : items) {
        cumulative += weight;
        ++kept;
        std::cout << token << ' ' << weight << '\n';
        if (100 * cumulative >= p * total) break;   // integer comparison: no rounding issues
    }
    std::cout << "kept " << kept << " of " << n << '\n';
}
```

```hint
Sort with a comparator: `a.second > b.second` first, then `a.first < b.first` for equal weights.
```

```hint
Compare `100 * cumulative >= p * total` instead of dividing: integer math gives the exact answer at the
boundary (with doubles, `0.9` can't even be represented exactly).
```

```stdin
90
4
the 50
a 30
an 15
xylophone 5
```

```expected
the 50
a 30
an 15
kept 3 of 4
```

```stdin
50
3
yes 80
no 15
maybe 5
```

```expected
yes 80
kept 1 of 3
```

```stdin
80
4
d 10
c 10
b 40
a 40
```

```expected hidden
a 40
b 40
kept 2 of 4
```

```stdin
100
3
q 1
r 1
s 98
```

```expected hidden
s 98
q 1
r 1
kept 3 of 3
```
:::
