---
title: "Deep Learning Architectures: Challenges"
summary: Hard problems that implement real layers end to end, from a conv-ReLU-pool stage and a tiny CNN classifier to the full convolution backward pass, a BPE tokenizer trainer and encoder, embedding-based semantic search and a masked GRU encoder.
---

Each problem here is a component you would find inside PyTorch, a tokenizer library or an inference
engine, specified exactly. Integer problems must match exactly; floating-point outputs use the stated
number of decimals and were chosen so that any correct order of operations prints the same digits.
Hidden tests cover the corners: padding at the borders, strides that skip pixels, ties in BPE counts,
unknown words, and sequences of length 1.

## Warm-up: predict the output

:::quiz
A 7 x 7 single-channel image goes through `Conv2d(kernel 3, stride 2, padding 1)` and then a 2 x 2
max pool with stride 2. What is the final spatial size?

- [ ] `3 x 3`
- [x] `2 x 2`
- [ ] `1 x 1`
- [ ] `4 x 4`

The convolution gives `(7 + 2 - 3) / 2 + 1 = 4`; the pool gives `(4 - 2) / 2 + 1 = 2`.
:::

:::quiz
A BPE tokenizer has two merges: rank 0 is `b c`, rank 1 is `a b`. With the course encoding rule
(always apply the lowest-ranked merge present), how is the word `abc` tokenized?

- [ ] `ab c`
- [x] `a bc`
- [ ] `abc`
- [ ] `a b c`

The pairs present are `a b` (rank 1) and `b c` (rank 0). The lowest rank wins, giving `a bc`, and no
merge `a bc` exists. A greedy left-to-right scan would have produced `ab c`: the two rules disagree,
which is why a tokenizer must specify its rule exactly to reproduce the training-time splits.
:::

## Problems

:::exercise Conv, ReLU and max-pool stage {hard}
Implement one stage of a CNN: a multi-channel convolution with stride and zero padding plus bias, a ReLU,
and a max pool.

**Input:** `C H W` and the image (`C*H*W` integers, channel-major); `F K S P`; for each filter its
`C*K*K` weights (channel, kernel row, kernel column) followed by its bias; then `PK PS` (pool window and
stride, no padding).
`OH = (H + 2P - K) / S + 1`, `PH = (OH - PK) / PS + 1`, the same for widths; all are at least 1.
**Output:**

```
conv: F x OH x OW
pool: F x PH x PW
channel 0:
<PH rows of PW integers>
channel 1:
...
```

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int c, h, w;
    std::cin >> c >> h >> w;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    int c, h, w;
    std::cin >> c >> h >> w;
    std::vector<long long> img(c * h * w);
    for (auto& v : img) std::cin >> v;
    int f, k, s, p;
    std::cin >> f >> k >> s >> p;
    std::vector<long long> wt(f * c * k * k), bias(f);
    for (int o = 0; o < f; ++o) {
        for (int i = 0; i < c * k * k; ++i) std::cin >> wt[o * c * k * k + i];
        std::cin >> bias[o];
    }
    int pk, ps;
    std::cin >> pk >> ps;
    const int oh = (h + 2 * p - k) / s + 1, ow = (w + 2 * p - k) / s + 1;
    std::vector<long long> act(f * oh * ow);
    for (int o = 0; o < f; ++o)
        for (int y = 0; y < oh; ++y)
            for (int x = 0; x < ow; ++x) {
                long long sum = bias[o];
                for (int ci = 0; ci < c; ++ci)
                    for (int a = 0; a < k; ++a)
                        for (int b = 0; b < k; ++b) {
                            int iy = y * s - p + a, ix = x * s - p + b;
                            if (iy >= 0 && iy < h && ix >= 0 && ix < w)
                                sum += img[(ci * h + iy) * w + ix] * wt[((o * c + ci) * k + a) * k + b];
                        }
                act[(o * oh + y) * ow + x] = std::max(sum, 0LL);
            }
    const int ph = (oh - pk) / ps + 1, pw = (ow - pk) / ps + 1;
    std::cout << "conv: " << f << " x " << oh << " x " << ow << '\n';
    std::cout << "pool: " << f << " x " << ph << " x " << pw << '\n';
    for (int o = 0; o < f; ++o) {
        std::cout << "channel " << o << ":\n";
        for (int y = 0; y < ph; ++y) {
            for (int x = 0; x < pw; ++x) {
                long long best = act[(o * oh + y * ps) * ow + x * ps];
                for (int a = 0; a < pk; ++a)
                    for (int b = 0; b < pk; ++b) best = std::max(best, act[(o * oh + y * ps + a) * ow + x * ps + b]);
                std::cout << (x ? " " : "") << best;
            }
            std::cout << '\n';
        }
    }
}
```

```hint
Store the conv output as an `F x OH x OW` tensor, apply ReLU as you write it, then pool each channel
of that tensor. Keep the two stages separate; fusing them is an optimization for later.
```

```hint
The conv window of output `(y, x)` starts at input `(y*S - P, x*S - P)`; the pool window of pooled
output `(y, x)` starts at `(y*PS, x*PS)` in the conv output.
```

```stdin
1 4 4
1 2 0 1
0 1 3 1
2 0 1 2
1 1 0 0
1 3 1 1
1 0 -1 1 0 -1 1 0 -1 0
2 2
```

```expected
conv: 1 x 4 x 4
pool: 1 x 2 x 2
channel 0:
0 4
2 4
```

```stdin
2 3 3
1 2 3 4 5 6 7 8 9
-1 -1 -1 0 0 0 1 1 1
2 2 1 0
1 0 0 0 0 0 0 1 0
0 0 0 -1 1 0 0 0 5
2 1
```

```expected
conv: 2 x 2 x 2
pool: 2 x 1 x 1
channel 0:
6
channel 1:
0
```

```stdin
1 5 5
3 1 4 1 5
9 2 6 5 3
5 8 9 7 9
3 2 3 8 4
6 2 6 4 3
2 3 2 1
1 1 1 1 1 1 1 1 1 -30
-1 0 1 -2 0 2 -1 0 1 0
2 1
```

```expected hidden
conv: 2 x 3 x 3
pool: 2 x 2 x 2
channel 0:
20 20
20 20
channel 1:
20 7
20 10
```

```stdin
1 1 1
5
1 1 1 0
-2 3
1 1
```

```expected hidden
conv: 1 x 1 x 1
pool: 1 x 1 x 1
channel 0:
0
```
:::

:::exercise Tiny CNN classifier {hard}
Run a complete (pre-trained) CNN on several images and report its predictions.

**Architecture:** input `1 x H x W` (`H`, `W` even) → conv with `F` filters `3 x 3`, stride 1, padding 1,
bias → ReLU → max pool `2 x 2`, stride 2 → flatten in channel-major order (channel 0's `H/2 * W/2` values
first, each channel row by row) → dense layer to `Kc` classes (`logit_c = bias_c + sum_i w[c][i] * feat_i`)
→ softmax.

**Input:** `H W F Kc`; then `F` lines of 9 weights and a bias (one filter per line, row-major `3 x 3`);
then `Kc` lines of `F*(H/2)*(W/2)` weights and a bias; then `n` and `n` images of `H*W` reals.
**Output:** for each image, `image i: class c probs p0 p1 ...` with the probabilities to 4 decimals. The
class is the largest **logit**; logits within `1e-9` of each other count as equal, and then the
smaller class index wins. Compute the softmax stably (subtract the largest logit).

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int h, w, f, kc;
    std::cin >> h >> w >> f >> kc;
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
    int h, w, f, kc;
    std::cin >> h >> w >> f >> kc;
    std::vector<double> cw(f * 9), cb(f);
    for (int o = 0; o < f; ++o) {
        for (int i = 0; i < 9; ++i) std::cin >> cw[o * 9 + i];
        std::cin >> cb[o];
    }
    const int ph = h / 2, pw = w / 2, nfeat = f * ph * pw;
    std::vector<double> dw(kc * nfeat), db(kc);
    for (int c = 0; c < kc; ++c) {
        for (int i = 0; i < nfeat; ++i) std::cin >> dw[c * nfeat + i];
        std::cin >> db[c];
    }
    const double kTie = 1e-9;
    int n;
    std::cin >> n;
    for (int img_i = 0; img_i < n; ++img_i) {
        std::vector<double> img(h * w);
        for (auto& v : img) std::cin >> v;
        // conv + relu
        std::vector<double> act(f * h * w);
        for (int o = 0; o < f; ++o)
            for (int y = 0; y < h; ++y)
                for (int x = 0; x < w; ++x) {
                    double s = cb[o];
                    for (int a = 0; a < 3; ++a)
                        for (int b = 0; b < 3; ++b) {
                            int iy = y - 1 + a, ix = x - 1 + b;
                            if (iy >= 0 && iy < h && ix >= 0 && ix < w) s += img[iy * w + ix] * cw[o * 9 + a * 3 + b];
                        }
                    act[(o * h + y) * w + x] = std::max(s, 0.0);
                }
        // pool + flatten
        std::vector<double> feat(nfeat);
        for (int o = 0; o < f; ++o)
            for (int y = 0; y < ph; ++y)
                for (int x = 0; x < pw; ++x) {
                    auto at = [&](int yy, int xx) { return act[(o * h + yy) * w + xx]; };
                    feat[(o * ph + y) * pw + x] = std::max({at(2 * y, 2 * x), at(2 * y, 2 * x + 1),
                                                            at(2 * y + 1, 2 * x), at(2 * y + 1, 2 * x + 1)});
                }
        // dense
        std::vector<double> logit(kc);
        for (int c = 0; c < kc; ++c) {
            double s = db[c];
            for (int i = 0; i < nfeat; ++i) s += dw[c * nfeat + i] * feat[i];
            logit[c] = s;
        }
        int best = 0;
        for (int c = 1; c < kc; ++c)
            if (logit[c] > logit[best] + kTie) best = c;
        double mx = logit[best], sum = 0;
        for (int c = 0; c < kc; ++c) mx = std::max(mx, logit[c]);
        std::vector<double> prob(kc);
        for (int c = 0; c < kc; ++c) sum += prob[c] = std::exp(logit[c] - mx);
        std::cout << "image " << img_i << ": class " << best << " probs";
        for (int c = 0; c < kc; ++c) std::cout << ' ' << fmt(prob[c] / sum, 4);
        std::cout << '\n';
    }
}
```

```hint
Write one function per layer (`conv3x3_same`, `relu`, `maxpool2`, `dense`) operating on flat vectors with
explicit shapes. Each is a few loops; the bugs are almost always in the index arithmetic, so test each
layer on its own.
```

```hint
The flatten order must match the dense weights: feature `(o*(H/2) + y)*(W/2) + x` is channel `o`,
pooled row `y`, pooled column `x`.
```

```hint
Pick the class from the logits, not the probabilities: `exp` can round two different logits to equal
probabilities, while the logits themselves are exact sums.
```

```stdin
4 4 2 2
-1 0 1 -1 0 1 -1 0 1 0
-1 -1 -1 0 0 0 1 1 1 0
1 1 1 1 0 0 0 0 0
0 0 0 0 1 1 1 1 0
3
0 0 1 1 0 0 1 1 0 0 1 1 0 0 1 1
0 0 0 0 0 0 0 0 1 1 1 1 1 1 1 1
0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0
```

```expected
image 0: class 0 probs 0.9999 0.0001
image 1: class 1 probs 0.0001 0.9999
image 2: class 0 probs 0.5000 0.5000
```

```stdin
2 2 1 3
0 0 0 0 1 0 0 0 0 0.1
2 -1
-1 0.5
0.5 0
2
1 0 0 0
0.2 0.4 0.6 0.8
```

```expected
image 0: class 0 probs 0.5926 0.0980 0.3094
image 1: class 0 probs 0.4985 0.1502 0.3513
```

```stdin
4 2 1 2
0.5 -0.25 0.1 0 1 0 -0.3 0.2 0.4 -0.05
1.5 -0.7 0.2
-1.1 0.9 -0.1
2
0.3 -0.6 1.2 0.8 -0.4 0.05 0.9 -1.3
1 1 1 1 1 1 1 1
```

```expected hidden
image 0: class 0 probs 0.8629 0.1371
image 1: class 0 probs 0.8899 0.1101
```
:::

:::exercise Convolution backward pass {hard}
Compute all gradients of a multi-channel convolution layer with stride `S` and zero padding `P`:
`dW` (same shape as the weights), `db` (one per filter) and `dX` (same shape as the input), given the
upstream gradient `dY`.

**Input:** `C H W` and `X` (`C*H*W` integers); `F K S P`; the weights (`F*C*K*K` integers, filter, channel,
kernel row, kernel column); then `dY` (`F*OH*OW` integers, filter by filter, rows in order).
`OH = (H + 2P - K) / S + 1` and `OW` likewise.
**Output:**

```
dW:
filter f channel c:     (for every f, c in order)
<K rows of K integers>
db: <F integers>
dX:
channel c:              (for every c)
<H rows of W integers>
```

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int c, h, w;
    std::cin >> c >> h >> w;
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    int c, h, w;
    std::cin >> c >> h >> w;
    std::vector<long long> x(c * h * w);
    for (auto& v : x) std::cin >> v;
    int f, k, s, p;
    std::cin >> f >> k >> s >> p;
    std::vector<long long> wt(f * c * k * k);
    for (auto& v : wt) std::cin >> v;
    const int oh = (h + 2 * p - k) / s + 1, ow = (w + 2 * p - k) / s + 1;
    std::vector<long long> dy(f * oh * ow);
    for (auto& v : dy) std::cin >> v;

    std::vector<long long> dw(wt.size(), 0), db(f, 0), dx(x.size(), 0);
    for (int o = 0; o < f; ++o)
        for (int i = 0; i < oh; ++i)
            for (int j = 0; j < ow; ++j) {
                long long g = dy[(o * oh + i) * ow + j];
                db[o] += g;
                for (int ci = 0; ci < c; ++ci)
                    for (int a = 0; a < k; ++a)
                        for (int b = 0; b < k; ++b) {
                            int iy = i * s - p + a, ix = j * s - p + b;
                            if (iy < 0 || iy >= h || ix < 0 || ix >= w) continue;   // padding: no gradient
                            int wi = ((o * c + ci) * k + a) * k + b, xi = (ci * h + iy) * w + ix;
                            dw[wi] += g * x[xi];
                            dx[xi] += g * wt[wi];
                        }
            }

    std::cout << "dW:\n";
    for (int o = 0; o < f; ++o)
        for (int ci = 0; ci < c; ++ci) {
            std::cout << "filter " << o << " channel " << ci << ":\n";
            for (int a = 0; a < k; ++a) {
                for (int b = 0; b < k; ++b) std::cout << (b ? " " : "") << dw[((o * c + ci) * k + a) * k + b];
                std::cout << '\n';
            }
        }
    std::cout << "db:";
    for (long long v : db) std::cout << ' ' << v;
    std::cout << "\ndX:\n";
    for (int ci = 0; ci < c; ++ci) {
        std::cout << "channel " << ci << ":\n";
        for (int y = 0; y < h; ++y) {
            for (int xx = 0; xx < w; ++xx) std::cout << (xx ? " " : "") << dx[(ci * h + y) * w + xx];
            std::cout << '\n';
        }
    }
}
```

```hint
Copy the forward loops exactly, including the bounds check for padding. Wherever the forward pass did
`out += x * w`, do `dW += dY * x` and `dX += dY * w`.
```

```hint
With stride greater than 1, some input pixels are never under any window and their gradient is 0. With
`S > K` the windows don't even touch. Your loops handle both without special cases.
```

```stdin
1 3 3
1 2 3 4 5 6 7 8 9
1 2 1 0
1 0 0 -1
1 0 0 0
```

```expected
dW:
filter 0 channel 0:
1 2
4 5
db: 1
dX:
channel 0:
1 0 0
0 -1 0
0 0 0
```

```stdin
1 4 4
1 0 2 1 0 3 1 0 2 1 0 4 1 1 1 1
1 2 2 0
1 -1 2 0
1 2 3 4
```

```expected
dW:
filter 0 channel 0:
11 21
9 10
db: 10
dX:
channel 0:
1 -1 2 -2
2 0 4 0
3 -3 4 -4
6 0 8 0
```

```stdin
2 3 3
1 2 3 4 5 6 7 8 9
-1 0 1 0 2 0 1 0 -1
2 3 2 1
1 0 1 0 1 0 1 0 1 0 0 0 0 1 0 0 0 0
-1 -1 -1 0 0 0 1 1 1 2 0 0 0 0 0 0 0 -2
1 -2 0 3
2 0 -1 1
```

```expected hidden
dW:
filter 0 channel 0:
15 18 0
20 22 2
-10 -8 5
filter 0 channel 1:
6 0 0
0 -6 0
-4 0 2
filter 1 channel 0:
5 2 -5
8 4 -4
0 8 10
filter 1 channel 1:
2 0 -2
0 -4 0
0 0 4
db: 2 2
dX:
channel 0:
1 0 -2
3 4 -1
0 0 3
channel 1:
1 0 -2
0 -2 0
0 0 3
```

```stdin
1 5 5
1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25
1 1 3 0
2
1 -1 2 4
```

```expected hidden
dW:
filter 0 channel 0:
105
db: 6
dX:
channel 0:
2 0 0 -2 0
0 0 0 0 0
0 0 0 0 0
4 0 0 8 0
0 0 0 0 0
```
:::

:::exercise BPE tokenizer: train, encode, decode {hard}
Build a complete byte-pair-encoding tokenizer with the **course BPE rules** from the tokenization
lesson: weighted pair counts at every position, highest count first, ties by the smaller left symbol then
the smaller right symbol (`std::string` comparison), stop at `M` merges or when the best count is below 2;
merges replace occurrences left to right without overlap. Encoding repeatedly applies the lowest-ranked
merge present in the word.

**Vocabulary:** ID 0 is `<unk>`; IDs 1, 2, ... are the distinct characters of the corpus in increasing
`char` order; then one ID per merge, in merge order. A token's ID is the **first** ID whose string equals
it. A character that is not in the corpus encodes as `<unk>` (it never takes part in a merge).

**Input:** `M`; `n` and the `n` corpus words; `q` and `q` words to encode; `r` and `r` lines `k id1 ... idk`
to decode (every ID valid).
**Output:**

```
merge i: a b -> ab (count N)       (one line per merge)
vocab size: V
encode <word>: id id ... | tok tok ...
decode: <string>                    (<unk> decodes to ?)
```

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <utility>
#include <vector>

int main() {
    int m;
    std::cin >> m;
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <utility>
#include <vector>

using Pair = std::pair<std::string, std::string>;

std::vector<std::string> apply_merge(const std::vector<std::string>& sym, const Pair& pr) {
    std::vector<std::string> out;
    for (std::size_t i = 0; i < sym.size(); ++i) {
        if (i + 1 < sym.size() && sym[i] == pr.first && sym[i + 1] == pr.second) {
            out.push_back(sym[i] + sym[i + 1]);
            ++i;
        } else {
            out.push_back(sym[i]);
        }
    }
    return out;
}

int main() {
    int m, n;
    std::cin >> m >> n;
    std::map<std::string, long long> freq;
    std::set<char> chars;
    for (int i = 0; i < n; ++i) {
        std::string w;
        std::cin >> w;
        ++freq[w];
        chars.insert(w.begin(), w.end());
    }
    // words as symbol sequences, in sorted order of the distinct words
    std::vector<std::pair<std::vector<std::string>, long long>> words;
    for (const auto& [w, f] : freq) {
        std::vector<std::string> sym;
        for (char c : w) sym.emplace_back(1, c);
        words.push_back({sym, f});
    }

    std::vector<std::string> vocab{"<unk>"};
    for (char c : chars) vocab.emplace_back(1, c);
    std::vector<Pair> merges;
    for (int step = 0; step < m; ++step) {
        std::map<Pair, long long> counts;              // sorted by (a, b): ties resolve to the first
        for (const auto& [sym, f] : words)
            for (std::size_t i = 0; i + 1 < sym.size(); ++i) counts[{sym[i], sym[i + 1]}] += f;
        const Pair* best = nullptr;
        long long best_count = 0;
        for (const auto& [pr, c] : counts)
            if (c > best_count) best = &pr, best_count = c;
        if (!best || best_count < 2) break;
        Pair pr = *best;
        std::cout << "merge " << step << ": " << pr.first << ' ' << pr.second << " -> " << pr.first + pr.second
                  << " (count " << best_count << ")\n";
        merges.push_back(pr);
        vocab.push_back(pr.first + pr.second);
        for (auto& [sym, f] : words) sym = apply_merge(sym, pr);
    }
    std::cout << "vocab size: " << vocab.size() << '\n';

    std::map<std::string, int> id_of;
    for (std::size_t i = 0; i < vocab.size(); ++i) id_of.emplace(vocab[i], static_cast<int>(i));   // first id wins
    std::map<Pair, int> rank;
    for (std::size_t i = 0; i < merges.size(); ++i) rank.emplace(merges[i], static_cast<int>(i));

    int q;
    std::cin >> q;
    while (q--) {
        std::string w;
        std::cin >> w;
        std::vector<std::string> sym;
        for (char c : w) sym.emplace_back(1, c);
        while (true) {
            int best = -1;
            Pair pr;
            for (std::size_t i = 0; i + 1 < sym.size(); ++i) {
                auto it = rank.find({sym[i], sym[i + 1]});
                if (it != rank.end() && (best < 0 || it->second < best)) best = it->second, pr = it->first;
            }
            if (best < 0) break;
            sym = apply_merge(sym, pr);
        }
        std::cout << "encode " << w << ':';
        for (const auto& t : sym) {
            auto it = id_of.find(t);
            std::cout << ' ' << (it == id_of.end() ? 0 : it->second);
        }
        std::cout << " |";
        for (const auto& t : sym) std::cout << ' ' << (id_of.count(t) ? t : "<unk>");
        std::cout << '\n';
    }
    int r;
    std::cin >> r;
    while (r--) {
        int k;
        std::cin >> k;
        std::string out;
        for (int i = 0; i < k; ++i) {
            int id;
            std::cin >> id;
            out += id == 0 ? "?" : vocab[static_cast<std::size_t>(id)];
        }
        std::cout << "decode: " << out << '\n';
    }
}
```

```hint
Store the corpus as distinct words with counts, each as a `std::vector<std::string>` of symbols. Each
training step recounts all pairs (fine for small corpora; real trainers update counts incrementally).
```

```hint
A `std::map<std::pair<std::string, std::string>, long long>` iterates pairs in exactly the tie-break
order, so "the first pair with the strictly highest count" is the right one.
```

```hint
Encoding only ever merges pairs that have a rank, and every merge's symbols come from corpus
characters, so an unknown character simply stays a single symbol: map it to ID 0.
```

```stdin
10
36
hug hug hug hug hug hug hug hug hug hug
pug pug pug pug pug
pun pun pun pun pun pun pun pun pun pun pun pun
bun bun bun bun
hugs hugs hugs hugs hugs
4
bugs
hug
mug
unhug
2
3 9 12 7
2 0 11
```

```expected
merge 0: u g -> ug (count 20)
merge 1: u n -> un (count 16)
merge 2: h ug -> hug (count 15)
merge 3: p un -> pun (count 12)
merge 4: hug s -> hugs (count 5)
merge 5: p ug -> pug (count 5)
merge 6: b un -> bun (count 4)
vocab size: 15
encode bugs: 1 8 6 | b ug s
encode hug: 10 | hug
encode mug: 0 8 | <unk> ug
encode unhug: 9 10 | un hug
decode: unhugsu
decode: ?pun
```

```stdin
5
4
ab ab ba ba
3
abab
baba
abc
1
3 1 2 0
```

```expected
merge 0: a b -> ab (count 2)
merge 1: b a -> ba (count 2)
vocab size: 5
encode abab: 3 3 | ab ab
encode baba: 2 3 1 | b ab a
encode abc: 3 0 | ab <unk>
decode: ab?
```

```stdin
3
1
aaaaa
2
aaaaaa
a
1
2 3 1
```

```expected hidden
merge 0: a a -> aa (count 4)
vocab size: 3
encode aaaaaa: 2 2 2 | aa aa aa
encode a: 1 | a
decode: aa
```

```stdin
20
9
low low low low lower lower newest newest widest
5
lowest
newer
wide
slow
x
2
1 0
2 10 11
```

```expected hidden
merge 0: l o -> lo (count 6)
merge 1: lo w -> low (count 6)
merge 2: e s -> es (count 3)
merge 3: es t -> est (count 3)
merge 4: e r -> er (count 2)
merge 5: e w -> ew (count 2)
merge 6: ew est -> ewest (count 2)
merge 7: low er -> lower (count 2)
merge 8: n ewest -> newest (count 2)
vocab size: 20
encode lowest: 12 14 | low est
encode newer: 5 16 15 | n ew er
encode wide: 10 3 1 2 | w i d e
encode slow: 8 12 | s low
encode x: 0 | <unk>
decode: ?
decode: wlo
```
:::

:::exercise Semantic search with embeddings {hard}
Build a tiny semantic search engine. Each document is represented by the **mean** of the embeddings of
its known words (unknown words are ignored); a query likewise. Documents are ranked by cosine similarity
to the query.

**Input:** `V D`, then `V` lines `word x1 ... xD`. Then `n` documents, each a line `k w1 ... wk`. Then `q`
queries, each `t k w1 ... wk` (return the top `t` documents).
**Rules:** a document or query with no known words, or whose mean vector is exactly zero, is **empty**:
empty documents are never returned, and an empty query prints `query i: empty`. Similarities within
`1e-9` count as equal and the smaller document index wins. If fewer than `t` documents are non-empty,
list them all.
**Output:** `query i:` followed by ` d<index>:<similarity>` (4 decimals) for each result, best first.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    int v, d;
    std::cin >> v >> d;
}
```

```cpp solution
#include <cmath>
#include <format>
#include <iostream>
#include <map>
#include <string>
#include <vector>

// x with d decimals; never prints "-0.000"
std::string fmt(double x, int d) {
    std::string s = std::format("{:.{}f}", x, d);
    if (s[0] == '-' && s.find_first_of("123456789") == std::string::npos) s.erase(0, 1);
    return s;
}

using Vec = std::vector<double>;

int main() {
    int v, d;
    std::cin >> v >> d;
    std::map<std::string, Vec> emb;
    for (int i = 0; i < v; ++i) {
        std::string w;
        std::cin >> w;
        Vec e(d);
        for (auto& x : e) std::cin >> x;
        emb[w] = e;
    }
    // mean of known words; returns false if empty
    auto embed = [&](Vec& out) {
        int k;
        std::cin >> k;
        out.assign(d, 0.0);
        int known = 0;
        for (int i = 0; i < k; ++i) {
            std::string w;
            std::cin >> w;
            auto it = emb.find(w);
            if (it == emb.end()) continue;
            ++known;
            for (int j = 0; j < d; ++j) out[j] += it->second[j];
        }
        if (!known) return false;
        bool nonzero = false;
        for (auto& x : out) {
            x /= known;
            nonzero = nonzero || x != 0.0;
        }
        return nonzero;
    };
    auto norm = [&](const Vec& a) {
        double s = 0;
        for (double x : a) s += x * x;
        return std::sqrt(s);
    };

    int n;
    std::cin >> n;
    std::vector<Vec> docs(n);
    std::vector<bool> ok(n);
    for (int i = 0; i < n; ++i) ok[i] = embed(docs[i]);

    const double kTie = 1e-9;
    int q;
    std::cin >> q;
    for (int qi = 0; qi < q; ++qi) {
        int t;
        std::cin >> t;
        Vec qv;
        bool qok = embed(qv);
        std::cout << "query " << qi << ':';
        if (!qok) {
            std::cout << " empty\n";
            continue;
        }
        std::vector<double> sim(n, 0.0);
        for (int i = 0; i < n; ++i) {
            if (!ok[i]) continue;
            double dot = 0;
            for (int j = 0; j < d; ++j) dot += qv[j] * docs[i][j];
            sim[i] = dot / (norm(qv) * norm(docs[i]));
        }
        std::vector<bool> used(n, false);
        for (int r = 0; r < t; ++r) {
            int best = -1;
            for (int i = 0; i < n; ++i) {
                if (!ok[i] || used[i]) continue;
                if (best < 0 || sim[i] > sim[best] + kTie) best = i;
            }
            if (best < 0) break;
            used[best] = true;
            std::cout << " d" << best << ':' << fmt(sim[best], 4);
        }
        std::cout << '\n';
    }
}
```

```hint
Write one helper that reads `k` words and returns their mean embedding plus an "empty" flag, and use it
for both documents and queries.
```

```hint
Ranking: pick the best remaining document `t` times, replacing the candidate only when a similarity is
more than `1e-9` larger. Scanning documents in index order then gives the smaller index on ties.
```

```stdin
6 3
cat 0.9 0.1 0.0
dog 0.8 0.3 0.1
pet 0.7 0.2 0.1
car 0.0 0.9 0.2
road 0.1 0.8 0.4
cheese 0.1 0.1 0.9
4
3 cat dog pet
2 car road
3 the cat sat
2 cheese pizza
3
2 2 kitten dog
3 2 car pet
1 1 pizza
```

```expected
query 0: d0:0.9930 d2:0.9628
query 1: d1:0.8776 d0:0.7228 d2:0.6108
query 2: empty
```

```stdin
3 2
up 0 1
down 0 -1
right 1 0
3
2 up down
1 up
1 right
2
3 1 up
3 2 right up
```

```expected
query 0: d1:1.0000 d2:0.0000
query 1: d1:0.7071 d2:0.7071
```

```stdin
4 2
a 1 1
b 2 2
c -1 1
d 3 -3
4
1 a
1 b
2 a c
1 d
2
4 1 a
2 2 c d
```

```expected hidden
query 0: d0:1.0000 d1:1.0000 d2:0.7071 d3:0.0000
query 1: d3:1.0000 d0:0.0000
```
:::

:::exercise Masked GRU encoder {hard}
Encode a padded batch of variable-length sequences with a GRU (PyTorch's equations from the lesson),
using a mask so that padding never changes a sequence's state.

```
r = sigmoid(W_ir x + b_ir + W_hr h + b_hr)
z = sigmoid(W_iz x + b_iz + W_hz h + b_hz)
n = tanh(W_in x + b_in + r * (W_hn h + b_hn))
h_new = (1 - z) * n + z * h
```

All sequences start from `h = 0` and are run for `T` steps (the longest length), the shorter ones on
zero padding. At step `t` a sequence of length `len` updates `h = h_new` only if `t < len`, and keeps `h`
otherwise. For each sequence report its final `h` and the **masked mean** of its states over its real
steps (the "mean pooling" sentence encoders use).

**Input:** `D H`; then `W_ir`, `W_iz`, `W_in` (each `H` rows of `D` reals); `W_hr`, `W_hz`, `W_hn` (each `H`
rows of `H` reals); then `b_ir`, `b_iz`, `b_in`, `b_hr`, `b_hz`, `b_hn` (each `H` reals). Then `B`, and for
each sequence `len` (at least 1) followed by `len * D` reals (step by step).
**Output:** for each sequence `seq i: final h1 ... hH | mean m1 ... mH` (4 decimals), then
`padded steps skipped: P`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int d, h;
    std::cin >> d >> h;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstddef>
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

using Vec = std::vector<double>;
using Mat = std::vector<Vec>;

Mat read_mat(int r, int c) {
    Mat m(r, Vec(c));
    for (auto& row : m)
        for (auto& x : row) std::cin >> x;
    return m;
}
Vec read_vec(int n) {
    Vec v(n);
    for (auto& x : v) std::cin >> x;
    return v;
}
Vec matvec(const Mat& m, const Vec& v) {
    Vec out(m.size(), 0.0);
    for (std::size_t i = 0; i < m.size(); ++i)
        for (std::size_t j = 0; j < v.size(); ++j) out[i] += m[i][j] * v[j];
    return out;
}
double sigmoid(double z) { return 1.0 / (1.0 + std::exp(-z)); }

int main() {
    int d, h;
    std::cin >> d >> h;
    Mat wir = read_mat(h, d), wiz = read_mat(h, d), win = read_mat(h, d);
    Mat whr = read_mat(h, h), whz = read_mat(h, h), whn = read_mat(h, h);
    Vec bir = read_vec(h), biz = read_vec(h), bin = read_vec(h), bhr = read_vec(h), bhz = read_vec(h), bhn = read_vec(h);
    int b;
    std::cin >> b;
    std::vector<std::vector<Vec>> seqs(b);
    std::size_t tmax = 0;
    for (auto& s : seqs) {
        int len;
        std::cin >> len;
        s.resize(len);
        for (auto& x : s) x = read_vec(d);
        tmax = std::max(tmax, s.size());
    }
    int skipped = 0;
    for (int i = 0; i < b; ++i) {
        Vec state(h, 0.0), sum(h, 0.0);
        for (std::size_t t = 0; t < tmax; ++t) {
            Vec x = t < seqs[i].size() ? seqs[i][t] : Vec(d, 0.0);   // zero padding
            Vec a_r = matvec(wir, x), a_z = matvec(wiz, x), a_n = matvec(win, x);
            Vec h_r = matvec(whr, state), h_z = matvec(whz, state), h_n = matvec(whn, state);
            Vec next(h);
            for (int k = 0; k < h; ++k) {
                double r = sigmoid(a_r[k] + bir[k] + h_r[k] + bhr[k]);
                double z = sigmoid(a_z[k] + biz[k] + h_z[k] + bhz[k]);
                double n = std::tanh(a_n[k] + bin[k] + r * (h_n[k] + bhn[k]));
                next[k] = (1 - z) * n + z * state[k];
            }
            if (t < seqs[i].size()) {                                    // mask
                state = next;
                for (int k = 0; k < h; ++k) sum[k] += state[k];
            } else {
                ++skipped;
            }
        }
        std::cout << "seq " << i << ": final";
        for (double v : state) std::cout << ' ' << fmt(v, 4);
        std::cout << " | mean";
        for (double v : sum) std::cout << ' ' << fmt(v / static_cast<double>(seqs[i].size()), 4);
        std::cout << '\n';
    }
    std::cout << "padded steps skipped: " << skipped << '\n';
}
```

```hint
Compute `r`, `z` and `n` from the **old** state for all `H` components before overwriting the state.
Note that `r` multiplies `(W_hn h + b_hn)`, the recurrent part only, not the input part.
```

```hint
The mask makes the padded steps no-ops, so the final state equals the state after the sequence's own
last token, exactly as if it had been run alone. A good self-test: run each sequence alone and compare.
```

```stdin
1 1
0.5
1.0
1.5
-0.5
0.8
0.6
0 0 0 0 0 0
3
3 1 0.5 -1
1 2
2 -0.5 0.25
```

```expected
seq 0: final -0.4627 | mean 0.0564
seq 1: final 0.1186 | mean 0.1186
seq 2: final -0.0707 | mean -0.2330
padded steps skipped: 3
```

```stdin
2 2
0.1 0.2
-0.3 0.4
0.5 -0.6
0.7 0.1
1.0 -1.0
0.25 0.5
0.2 0
0 0.2
-0.4 0.1
0.3 -0.2
0.6 0.6
-0.5 0.9
0.1 -0.1
0 0.05
0.2 0.2
-0.1 0
0.05 0.05
0 0.1
2
2 1 0 0 1
4 0.5 0.5 -1 0.2 0.3 -0.7 1.2 0
```

```expected
seq 0: final -0.2720 0.3539 | mean 0.0165 0.2474
seq 1: final 0.2686 0.2683 | mean -0.0268 0.2072
padded steps skipped: 2
```

```stdin
1 2
1.2
-0.8
0.4
0.9
1.5
-1.1
0.3 -0.2
0.1 0.4
-0.6 0.5
0.2 0.1
0.7 -0.3
0.4 0.4
0 0
0.1 -0.1
0.2 0
0 0.3
-0.2 0.2
0.1 0.1
3
1 -2.5
5 0.1 0.2 0.3 0.4 0.5
2 3 -3
```

```expected hidden
seq 0: final -0.7490 0.8896 | mean -0.7490 0.8896
seq 1: final 0.8208 -0.2505 | mean 0.5413 -0.1301
seq 2: final -0.7677 0.9220 | mean -0.2590 0.4324
padded steps skipped: 7
```
:::
