---
title: The KV Cache, CPU Inference and Perplexity
summary: Why caching keys and values turns quadratic recomputation into one new row per token, how big the cache gets, why token generation is limited by memory bandwidth, how llama.cpp and ggml run LLMs on CPUs with quantized blocks, memory-mapped files and SIMD, and how perplexity measures a model.
---

You can now write every piece of a decoder-only LLM. This lesson is about making it **fast**, the
problem that llama.cpp, vLLM, TensorRT-LLM and every inference server exist to solve.

## The KV cache

Look at the generation loop again. At step `t` the naive loop runs the model on all `t` tokens, computing
queries, keys and values for every position in every layer, then uses only the **last** position's
logits. But with a causal mask:

- the keys and values of positions `0..t-1` depend only on tokens `0..t-1`, which haven't changed, so
  they are **identical** to the ones computed at the previous step;
- the new position's output needs its own query and **all** keys and values `0..t`.

So keep the keys and values of every layer in a **cache**, and at each step compute `q`, `k`, `v` for
the **new token only**, append `k` and `v` to the cache, and attend with the single new query over the
whole cache:

```
without cache, step t:  projections for t positions, attention t x t     -> O(t^2) per step
with cache,    step t:  projections for 1 position,  attention 1 x t     -> O(t)   per step
```

Generating `N` tokens drops from `O(N^3)` total attention work (and `O(N^2)` projections) to `O(N^2)`
(and `O(N)`). The results are the same, because the cached values are exactly what would have been
recomputed. Inference therefore has two phases:

- **Prefill:** process the whole prompt at once (a big, efficient matrix-matrix product), filling the
  cache. Its speed is limited by **compute**.
- **Decode:** one token at a time, each a matrix-**vector** product per weight matrix plus attention over
  the cache. Its speed is limited by **memory bandwidth**, as the next section shows.

### How big is the cache?

Every layer stores a key and a value vector per KV head per position:

```
cache bytes = 2 (K and V) * layers * kv_heads * head_dim * positions * bytes_per_element * batch
```

Llama-2-7B (32 layers, 32 KV heads of dimension 128) at a 4096-token context in fp16 needs
`2 * 32 * 32 * 128 * 4096 * 2` bytes = **2 GiB** per sequence, on top of 13 GB of weights. That is why
models use **grouped-query attention** (Llama-2-70B: 8 KV heads for 64 query heads, an 8x smaller cache),
why servers quantize the cache to 8 bits, and why vLLM's **PagedAttention** allocates the cache in pages
like an operating system's virtual memory instead of one contiguous block per sequence.

## Why decoding is memory-bound

Generating one token multiplies a single vector by every weight matrix of the model. Each weight is
loaded from memory, used for **one** multiply-add, and discarded: an arithmetic intensity of about 2
FLOPs per weight. A CPU core can do dozens of FLOPs in the time it takes to load one weight from RAM.
So the speed of decoding is roughly

```
tokens per second  ≈  memory bandwidth / bytes of weights
```

```cpp run
#include <format>
#include <iostream>
#include <string>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

int main() {
    const double params = 7e9;
    struct Format { const char* name; double bits; };
    const Format formats[] = {{"fp16", 16}, {"Q8_0", 8.5}, {"Q4_0", 4.5}};
    const double bandwidths[] = {50, 100, 400};          // GB/s: laptop DDR5, desktop, Apple M-series Max
    std::cout << "7B model    size GB   tok/s @50GB/s   @100GB/s   @400GB/s\n";
    for (const auto& f : formats) {
        double gb = params * f.bits / 8 / 1e9;
        std::cout << std::format("{:<8}  {:>8}", f.name, fmt(gb, 2));
        for (double bw : bandwidths) std::cout << std::format("  {:>12}", fmt(bw / gb, 1));
        std::cout << '\n';
    }
}
```

```output
7B model    size GB   tok/s @50GB/s   @100GB/s   @400GB/s
fp16         14.00           3.6           7.1          28.6
Q8_0          7.44           6.7          13.4          53.8
Q4_0          3.94          12.7          25.4         101.6
```

These are upper bounds (real systems reach maybe 60-80% of them), but they explain the whole field:
**quantization makes generation faster** almost in proportion to the bytes saved, a laptop with fast
unified memory beats a desktop CPU with slow RAM, and batching several users' requests together is nearly
free during decode, because one load of the weights serves the whole batch (the deployment module comes
back to this).

## How llama.cpp runs an LLM on a CPU

llama.cpp (and its tensor library **ggml**, both in C/C++) runs models like Llama, Mistral and Qwen on
laptops and phones. Everything in it is something you have built in this track:

- **Quantized weights in blocks.** `Q8_0` stores blocks of 32 weights as 32 `int8` values plus one fp16
  scale `d = max|x| / 127`: 34 bytes per 32 weights, 8.5 bits each. `Q4_0` stores 32 weights as 4-bit
  values plus an fp16 scale: 18 bytes, 4.5 bits each. The "K-quants" (`Q4_K_M` and friends) add
  super-blocks with quantized scales and are the usual default. A dot product works block by block: an
  **integer** dot product of the quantized values (with SIMD instructions such as AVX2's
  `_mm256_maddubs_epi16`, AVX-VNNI or ARM's `sdot`), multiplied by the two blocks' scales.
- **GGUF files and `mmap`.** A GGUF file has a header, key-value metadata (architecture, context length,
  the tokenizer's vocabulary and merges), a table of tensor names, shapes, types and offsets, and then the
  aligned tensor data. llama.cpp **memory-maps** the file (`mmap` on Linux and macOS, `MapViewOfFile` on
  Windows): the weights are used directly from the operating system's page cache, without being copied or
  parsed. Loading is nearly instant, pages are read from disk only when first touched, and several
  processes using the same model share one copy in RAM.
- **A compute graph.** For each forward pass ggml first *builds* a graph of tensor operations
  (`ggml_mul_mat`, `ggml_rope`, `ggml_soft_max`, ...) without computing anything, then *executes* it,
  splitting each large op across a pool of threads (by rows, as in the tensors module). The same graph can
  run on CPU, CUDA, Metal or Vulkan **backends**.
- **The KV cache** is a preallocated tensor per layer, written at the current position each step, often in
  fp16 or q8_0.

You'll build several of these ideas in the challenges and in the deployment module: a quantized block dot
product, a KV-cache equivalence check, a versioned weight file and a graph executor.

## Perplexity

How good is a language model? On a held-out text of `N` tokens, the model assigns a probability to each
actual next token given the previous ones. The average **negative log-likelihood** (the cross-entropy
loss) is

```
NLL = -(1/N) sum_i log p(token_i | tokens before i)
```

and **perplexity** is its exponential, `PPL = exp(NLL)`. It reads as "the model is as uncertain as if it
chose uniformly among PPL tokens": a model that knows nothing about a 50,000-token vocabulary has
perplexity 50,000, a good modern LLM on Wikipedia text about 3 to 6. Lower is better, and it is the
standard way to check that quantization didn't damage a model: llama.cpp's `llama-perplexity` tool
reports the perplexity of each quantization format on a reference text.

Compute `log p` from logits with the **log-sum-exp** trick, never by taking the log of a softmax that may
have underflowed to 0:

```
log p_target = l_target - (l_max + log(sum_j exp(l_j - l_max)))
```

:::quiz
With a KV cache, what does the model compute for each newly generated token in each layer?

- [ ] queries, keys and values for all positions
- [x] the query, key and value of the new position only, then one row of attention over all cached keys
- [ ] only the logits; attention is skipped
- [ ] keys and values for all positions, but only one query

Old keys and values are reused from the cache. The new token still attends to every earlier position, so
the attention row has `t` entries, but nothing else is recomputed.
:::

:::quiz
A 13-billion-parameter model is quantized to 4.5 bits per weight and runs on a machine with 100 GB/s of
memory bandwidth. Roughly what is the upper bound on decoding speed?

- [ ] about 1 token per second
- [x] about 14 tokens per second
- [ ] about 140 tokens per second
- [ ] it depends only on the number of CPU cores

The weights are `13e9 * 4.5 / 8 ≈ 7.3 GB`, and each token reads all of them: `100 / 7.3 ≈ 13.7` tokens per
second. More cores don't help once memory bandwidth is saturated.
:::

:::exercise KV cache size {easy}
Compute the memory needed by a KV cache.

**Input:** `layers kv_heads head_dim positions bytes_per_element batch`.
**Output:** `bytes: B` (exact integer), then `GiB: G` with 2 decimals (`1 GiB = 2^30` bytes).

```cpp starter
#include <format>
#include <iostream>
#include <string>

int main() {
    long long layers, heads, dim, pos, bytes, batch;
    std::cin >> layers >> heads >> dim >> pos >> bytes >> batch;
}
```

```cpp solution
#include <format>
#include <iostream>
#include <string>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

int main() {
    long long layers, heads, dim, pos, bytes, batch;
    std::cin >> layers >> heads >> dim >> pos >> bytes >> batch;
    long long total = 2 * layers * heads * dim * pos * bytes * batch;
    std::cout << "bytes: " << total << "\nGiB: " << fmt(static_cast<double>(total) / (1024.0 * 1024.0 * 1024.0), 2)
              << '\n';
}
```

```hint
Don't forget the factor 2: one key **and** one value vector per head, layer and position.
```

```stdin
32 32 128 4096 2 1
```

```expected
bytes: 2147483648
GiB: 2.00
```

```stdin
80 8 128 32768 1 4
```

```expected
bytes: 21474836480
GiB: 20.00
```

```stdin
12 12 64 1024 4 1
```

```expected hidden
bytes: 75497472
GiB: 0.07
```
:::

:::exercise Perplexity from logits {medium}
Evaluate a language model on a short text: for every position you get the model's logits and the
token that actually came next.

**Input:** `V n`, then `n` lines of `V` logits followed by the target token ID.
**Output:** one line per position, `pos i: nll X` (4 decimals, `-log p(target)` computed with
log-sum-exp), then `mean nll: M` and `perplexity: P` (`exp(M)`), both with 4 decimals.

```cpp starter
#include <algorithm>
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int v, n;
    std::cin >> v >> n;
}
```

```cpp solution
#include <algorithm>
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
    int v, n;
    std::cin >> v >> n;
    double total = 0;
    for (int i = 0; i < n; ++i) {
        std::vector<double> l(v);
        for (auto& x : l) std::cin >> x;
        int target;
        std::cin >> target;
        double mx = *std::max_element(l.begin(), l.end()), sum = 0;
        for (double x : l) sum += std::exp(x - mx);
        double nll = mx + std::log(sum) - l[target];
        total += nll;
        std::cout << "pos " << i << ": nll " << fmt(nll, 4) << '\n';
    }
    double mean = total / n;
    std::cout << "mean nll: " << fmt(mean, 4) << "\nperplexity: " << fmt(std::exp(mean), 4) << '\n';
}
```

```hint
`-log p(target) = logsumexp(l) - l[target]`, and `logsumexp(l) = max + log(sum exp(l - max))`. With
logits like `1000` the naive `exp` overflows.
```

```stdin
3 2
2 1 0 0
2 1 0 2
```

```expected
pos 0: nll 0.4076
pos 1: nll 2.4076
mean nll: 1.4076
perplexity: 4.0862
```

```stdin
4 3
0 0 0 0 1
0 0 0 0 3
0 0 0 0 0
```

```expected
pos 0: nll 1.3863
pos 1: nll 1.3863
pos 2: nll 1.3863
mean nll: 1.3863
perplexity: 4.0000
```

```stdin
3 3
1000 999 0 1
-5 10 -5 1
0.3 0.2 0.1 2
```

```expected hidden
pos 0: nll 1.3133
pos 1: nll 0.0000
pos 2: nll 1.2019
mean nll: 0.8384
perplexity: 2.3127
```
:::

:::exercise Q8_0 block dot product {medium}
Quantize two vectors in llama.cpp's `Q8_0` style and compute their dot product the way its CPU kernels
do: per block, an **integer** dot product of the quantized values, scaled by the two blocks' scales.

For each block of `B` consecutive values: `d = max|x| / 127` and `q = round(x / d)` (`std::round`); a
block of all zeros has `d = 0` and all `q = 0`. Then
`dot = sum over blocks of d_a * d_b * (sum_k qa_k * qb_k)` with the inner sum in `std::int32_t`.

**Input:** `B n` (`n` a multiple of `B`), then vector `a` (`n` reals), then vector `b` (`n` reals).
**Output:**

```
quantized dot: X     (6 decimals)
float dot: Y         (6 decimals)
abs error: E         (6 decimals)
bytes: fp32 F, q8_0 Q      (Q = n int8 values + 2 bytes of fp16 scale per block)
```

```cpp starter
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int b, n;
    std::cin >> b >> n;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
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

struct Block {
    double d;
    std::vector<std::int8_t> q;
};

std::vector<Block> quantize(const std::vector<double>& x, int bs) {
    std::vector<Block> out;
    for (std::size_t s = 0; s < x.size(); s += static_cast<std::size_t>(bs)) {
        double amax = 0;
        for (int i = 0; i < bs; ++i) amax = std::max(amax, std::abs(x[s + i]));
        Block blk{amax / 127, {}};
        for (int i = 0; i < bs; ++i)
            blk.q.push_back(blk.d > 0 ? static_cast<std::int8_t>(std::round(x[s + i] / blk.d)) : std::int8_t{0});
        out.push_back(blk);
    }
    return out;
}

int main() {
    int bs, n;
    std::cin >> bs >> n;
    std::vector<double> a(n), b(n);
    for (auto& x : a) std::cin >> x;
    for (auto& x : b) std::cin >> x;
    std::vector<Block> qa = quantize(a, bs), qb = quantize(b, bs);
    double qdot = 0, fdot = 0;
    for (std::size_t blk = 0; blk < qa.size(); ++blk) {
        std::int32_t acc = 0;
        for (int i = 0; i < bs; ++i) acc += std::int32_t{qa[blk].q[i]} * std::int32_t{qb[blk].q[i]};
        qdot += qa[blk].d * qb[blk].d * acc;
    }
    for (int i = 0; i < n; ++i) fdot += a[i] * b[i];
    std::cout << "quantized dot: " << fmt(qdot, 6) << "\nfloat dot: " << fmt(fdot, 6) << "\nabs error: "
              << fmt(std::abs(qdot - fdot), 6) << '\n';
    std::cout << "bytes: fp32 " << 4 * n << ", q8_0 " << n + 2 * (n / bs) << '\n';
}
```

```hint
Quantize each block independently with its own scale. In the dot product, the two scales of block `k`
multiply that block's integer sum; you can't factor a single scale out of the whole vector.
```

```stdin
4 8
0.5 -1.2 0.3 0.9 2.0 -0.1 0.05 1.5
1.0 0.4 -0.6 0.2 -0.3 0.8 1.15 -2.2
```

```expected
quantized dot: -3.886937
float dot: -3.902500
abs error: 0.015563
bytes: fp32 32, q8_0 12
```

```stdin
2 4
0 0 1 -1
3 4 0.25 0.75
```

```expected
quantized dot: -0.501969
float dot: -0.500000
abs error: 0.001969
bytes: fp32 16, q8_0 8
```

```stdin
3 6
0.11 -0.27 0.33 4.4 -2.3 1.1
-0.9 0.7 0.05 0.35 0.6 -0.15
```

```expected hidden
quantized dot: -0.272751
float dot: -0.276500
abs error: 0.003749
bytes: fp32 24, q8_0 10
```
:::
