---
title: Embeddings and Similarity Search
summary: Turn discrete tokens into learned vectors with an embedding table, see why its gradient is a sparse scatter-add, and compare vectors with cosine similarity for nearest-neighbor search and word analogies.
---

Neural networks compute with real-valued vectors, but text, product IDs, users and chess pieces are
**discrete**. An **embedding** maps each of `V` discrete items to a learned vector of `D` numbers.
Items the network should treat similarly end up with similar vectors, and "similar" becomes a geometric
question you can answer with a dot product. Embeddings are the first layer of every language model, the
heart of recommender systems, and what a "vector database" stores.

## The embedding table

An embedding layer is just a matrix `E` of shape `(V, D)`. The vector for item `i` is **row `i`**:

```
E = [ 0.1  0.3 ]   <- token 0
    [-0.5  0.2 ]   <- token 1
    [ 0.7 -0.1 ]   <- token 2

embed([2, 0, 2]) = [[0.7, -0.1], [0.1, 0.3], [0.7, -0.1]]      shape (3, D)
```

Mathematically this equals multiplying a **one-hot** vector (all zeros except a 1 at position `i`) by
`E`, so an embedding is a dense layer with one-hot input. But nobody computes it that way: a lookup is
`O(D)` instead of `O(V * D)`, and `V` is 50,000 to 250,000 for an LLM vocabulary. In PyTorch it's
`torch.nn.Embedding(V, D)`; in ONNX it is a `Gather` op; in llama.cpp it is `ggml_get_rows`, which also
dequantizes the selected rows.

To get one vector for a whole sequence (a bag of words, a user's history) the simplest method is to
**average** the embeddings of its items (`nn.EmbeddingBag` with `mode='mean'`).

## The gradient is a scatter-add

In the backward pass, the upstream gradient `dout` has one `D`-vector per position of the input. Row `i`
of `E` was used at every position holding token `i`, so its gradient is the **sum** of those positions'
gradients, and all other rows get exactly zero:

```
ids  = [2, 0, 2]
dout = [[1, 1], [5, 0], [2, -3]]
dE[0] = [5, 0]          dE[1] = [0, 0]          dE[2] = [1, 1] + [2, -3] = [3, -2]
```

Two practical consequences:

- **Sparse updates.** With a vocabulary of 100,000 and a batch touching 2,000 distinct tokens, 98% of
  the gradient is zero. PyTorch can produce a sparse gradient (`sparse=True`) and optimizers like
  `SparseAdam` update only the touched rows; recommender systems with billions of IDs depend on this.
- **Repeated IDs must accumulate.** A parallel implementation that writes `dE[id] = dout[pos]` for each
  position loses updates when an ID repeats. GPU kernels use atomic adds here, which is one of the
  nondeterministic operations behind `torch.use_deterministic_algorithms`.

## Cosine similarity

Two embeddings are compared by the **angle** between them, ignoring their lengths:

```
cos(a, b) = (a · b) / (|a| * |b|)          in [-1, 1]
```

`1` means the same direction, `0` orthogonal (unrelated), `-1` opposite. Length often encodes something
like frequency or confidence rather than meaning, which is why the angle works better than the
Euclidean distance. If you normalize every vector to length 1 once, cosine similarity becomes a plain
dot product, and searching a whole table becomes a matrix-vector product, which is what search systems do.

## Nearest neighbors and analogies

The `k` most similar items to a query are found by computing the similarity to every row and keeping
the top `k`. This brute-force search is `O(V * D)` per query and perfectly fine for thousands of items.
Vector databases and libraries like FAISS (C++), hnswlib (C++) and ScaNN use **approximate** indexes
(graphs, clustering, quantized vectors) to search billions of vectors in milliseconds, trading a little
recall for speed.

word2vec made embeddings famous with **analogies**: `vec(king) - vec(man) + vec(woman)` lands near
`vec(queen)`, because the "male to female" direction is roughly the same everywhere in the space. The
query word and the words used to build it are excluded from the answer, since they are usually the
nearest vectors themselves.

```cpp run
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

double cosine(const std::vector<double>& a, const std::vector<double>& b) {
    double dot = 0, na = 0, nb = 0;
    for (std::size_t i = 0; i < a.size(); ++i) dot += a[i] * b[i], na += a[i] * a[i], nb += b[i] * b[i];
    return dot / (std::sqrt(na) * std::sqrt(nb));
}

int main() {
    // hand-made 3-d "embeddings": dimensions roughly (royalty, maleness, fruitiness)
    std::vector<std::string> words{"king", "queen", "man", "woman", "prince", "apple"};
    std::vector<std::vector<double>> e{{0.9, 0.8, 0.0}, {0.9, -0.7, 0.1}, {0.1, 0.9, 0.0},
                                       {0.1, -0.8, 0.1}, {0.7, 0.6, 0.1}, {0.0, 0.1, 0.9}};
    std::vector<double> q(3);
    for (int i = 0; i < 3; ++i) q[i] = e[0][i] - e[2][i] + e[3][i];   // king - man + woman

    const double kTie = 1e-9;
    int best = -1;
    double best_sim = 0;
    for (std::size_t w = 0; w < words.size(); ++w) {
        if (w == 0 || w == 2 || w == 3) continue;           // exclude the query words
        double s = cosine(q, e[w]);
        std::cout << words[w] << ' ' << fmt(s, 4) << '\n';
        if (best < 0 || s > best_sim + kTie) best = static_cast<int>(w), best_sim = s;
    }
    std::cout << "king - man + woman = " << words[static_cast<std::size_t>(best)] << '\n';
}
```

```output
queen 0.9923
prince 0.0845
apple 0.0000
king - man + woman = queen
```

> **Note:** Comparing floating-point similarities for "the best" needs a tie rule. Two different
> computations of mathematically equal similarities can differ in the last bit, so robust code treats
> values within a tiny tolerance (here `1e-9`) as equal and then breaks the tie by a deterministic
> rule, such as the smaller index. The exercises in this track always specify that rule.

:::quiz
An embedding table has `V = 50,000` rows of `D = 768` floats. A batch contains 4,096 token positions
with 1,500 distinct token IDs. How many rows of the gradient `dE` can be nonzero?

- [ ] 4,096
- [x] 1,500
- [ ] 50,000
- [ ] 768

Only rows that were looked up receive gradient, and positions with the same ID add into the same row.
:::

:::quiz
What is the cosine similarity of `a = (1, 2)` and `b = (2, 4)`, and of `a` and `c = (-2, 1)`?

- [ ] `2` and `0`
- [x] `1` and `0`
- [ ] `1` and `-1`
- [ ] `0.5` and `0`

`b = 2a` points the same way, so the cosine is 1 regardless of the length. `a · c = -2 + 2 = 0`:
orthogonal.
:::

:::exercise Embedding lookup and mean pooling {easy}
Look up the embeddings of a sequence of token IDs and average them.

**Input:** `V D`, the table (`V` rows of `D` reals), then `n` and `n` token IDs (`0 <= id < V`).
**Output:** first the vectors of the tokens, one row per token, 4 decimals each, separated by
spaces. Last line: `mean:` followed by the mean vector (4 decimals).

```cpp starter
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int v, d;
    std::cin >> v >> d;
}
```

```cpp solution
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
    int v, d;
    std::cin >> v >> d;
    std::vector<std::vector<double>> table(v, std::vector<double>(d));
    for (auto& row : table)
        for (auto& x : row) std::cin >> x;
    int n;
    std::cin >> n;
    std::vector<double> mean(d, 0.0);
    for (int i = 0; i < n; ++i) {
        int id;
        std::cin >> id;
        for (int j = 0; j < d; ++j) {
            std::cout << (j ? " " : "") << fmt(table[id][j], 4);
            mean[j] += table[id][j];
        }
        std::cout << '\n';
    }
    std::cout << "mean:";
    for (int j = 0; j < d; ++j) std::cout << ' ' << fmt(mean[j] / n, 4);
    std::cout << '\n';
}
```

```hint
The lookup is just `table[id]`. Sum the looked-up rows component by component, then divide by `n`.
```

```stdin
3 2
0.1 0.3
-0.5 0.2
0.7 -0.1
3
2 0 2
```

```expected
0.7000 -0.1000
0.1000 0.3000
0.7000 -0.1000
mean: 0.5000 0.0333
```

```stdin
2 3
1 -1 0.25
-1 1 -0.25
2
0 1
```

```expected hidden
1.0000 -1.0000 0.2500
-1.0000 1.0000 -0.2500
mean: 0.0000 0.0000 0.0000
```
:::

:::exercise Nearest neighbors by cosine similarity {medium}
Given a small embedding table of named items, answer "which `k` items are most similar to this one?".

**Input:** `V D`, then `V` lines `word x1 ... xD` (no zero vectors, distinct words). Then `q` queries
`word k`.
**Output:** for each query, one line: the query word, `->`, then the `k` most similar **other** words as
`word:similarity` (4 decimals), most similar first. Two similarities within `1e-9` of each other count as
equal, and then the word that comes **earlier in the table** wins. If `k` exceeds `V - 1`, list all other
words. An unknown query word prints `word -> unknown`.

```cpp starter
#include <cmath>
#include <format>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int v, d;
    std::cin >> v >> d;
}
```

```cpp solution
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

int main() {
    int v, d;
    std::cin >> v >> d;
    std::vector<std::string> words(v);
    std::vector<std::vector<double>> e(v, std::vector<double>(d));
    for (int i = 0; i < v; ++i) {
        std::cin >> words[i];
        for (auto& x : e[i]) std::cin >> x;
    }
    auto cosine = [&](int a, int b) {
        double dot = 0, na = 0, nb = 0;
        for (int j = 0; j < d; ++j) dot += e[a][j] * e[b][j], na += e[a][j] * e[a][j], nb += e[b][j] * e[b][j];
        return dot / (std::sqrt(na) * std::sqrt(nb));
    };
    const double kTie = 1e-9;
    int q;
    std::cin >> q;
    while (q--) {
        std::string w;
        int k;
        std::cin >> w >> k;
        int qi = -1;
        for (int i = 0; i < v; ++i)
            if (words[i] == w) qi = i;
        std::cout << w << " ->";
        if (qi < 0) {
            std::cout << " unknown\n";
            continue;
        }
        std::vector<double> sim(v);
        for (int i = 0; i < v; ++i) sim[i] = cosine(qi, i);
        std::vector<bool> used(v, false);
        used[qi] = true;
        for (int r = 0; r < k && r < v - 1; ++r) {
            int best = -1;
            for (int i = 0; i < v; ++i) {
                if (used[i]) continue;
                if (best < 0 || sim[i] > sim[best] + kTie) best = i;
            }
            used[best] = true;
            std::cout << ' ' << words[best] << ':' << fmt(sim[best], 4);
        }
        std::cout << '\n';
    }
}
```

```hint
Compute all similarities first. Then pick the best unused word `k` times; scanning in table order and
replacing the current best only when a value is **more than `1e-9` larger** implements the tie rule.
```

```hint
Exclude the query word itself: its similarity to itself is 1, which would always come first.
```

```stdin
5 3
cat 0.9 0.1 0.2
dog 0.8 0.2 0.3
car 0.1 0.9 0.1
truck 0.2 0.8 0.2
kitten 0.95 0.05 0.1
3
cat 2
truck 1
plane 3
```

```expected
cat -> kitten:0.9920 dog:0.9831
truck -> car:0.9831
plane -> unknown
```

```stdin
4 2
a 1 0
b 0 1
c 1 0
d -1 0
2
a 3
b 5
```

```expected
a -> c:1.0000 b:0.0000 d:-1.0000
b -> a:0.0000 c:0.0000 d:0.0000
```

```stdin
3 4
x 1 2 3 4
y -1 -2 -3 -4
z 4 3 2 1
2
y 2
z 1
```

```expected hidden
y -> z:-0.6667 x:-1.0000
z -> x:0.6667
```
:::

:::exercise Embedding gradient {medium}
Compute the gradient of an embedding table from the upstream gradients of a batch of lookups. Rows that
were looked up get the **sum** of the gradients at all positions where their ID appears; all other rows
are zero.

**Input:** `V D n`, then `n` lines `id g1 ... gD` (one lookup position and its upstream gradient,
integers).
**Output:** each row of `dE` that is **not all zero**, in increasing ID order, as `id: g1 ... gD`. If
every row is zero, print `all zero`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int v, d, n;
    std::cin >> v >> d >> n;
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    int v, d, n;
    std::cin >> v >> d >> n;
    std::vector<std::vector<long long>> grad(v, std::vector<long long>(d, 0));
    for (int i = 0; i < n; ++i) {
        int id;
        std::cin >> id;
        for (int j = 0; j < d; ++j) {
            long long g;
            std::cin >> g;
            grad[id][j] += g;                     // scatter-add: repeated IDs accumulate
        }
    }
    bool any = false;
    for (int id = 0; id < v; ++id) {
        bool nonzero = false;
        for (long long g : grad[id]) nonzero = nonzero || g != 0;
        if (!nonzero) continue;
        any = true;
        std::cout << id << ':';
        for (long long g : grad[id]) std::cout << ' ' << g;
        std::cout << '\n';
    }
    if (!any) std::cout << "all zero\n";
}
```

```hint
Allocate a `V x D` gradient of zeros and add (`+=`) each position's gradient into the row of its ID.
```

```hint
A row can be looked up and still end with an all-zero gradient if its contributions cancel. It is then
not printed.
```

```stdin
3 2 3
2 1 1
0 5 0
2 2 -3
```

```expected
0: 5 0
2: 3 -2
```

```stdin
5 3 4
4 1 2 3
1 -1 0 0
4 -1 -2 -3
1 0 0 7
```

```expected
1: -1 0 7
```

```stdin
2 1 2
0 3
0 -3
```

```expected hidden
all zero
```
:::
