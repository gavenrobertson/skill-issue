---
title: Tokenization, from Characters to BPE
summary: Turn text into integer IDs with a character-level vocabulary, then learn subword tokens with byte-pair encoding, using exact counting and tie-breaking rules so training and encoding are fully deterministic.
---

A language model never sees text. It sees a sequence of integers, **token IDs**, each indexing a row of
its embedding table. The **tokenizer** that turns text into IDs (and back) is a separate, fixed program
trained before the model, and its choices matter more than they look: they decide how long sequences
are, which words the model can spell, and why some LLMs are bad at counting letters.

## Character-level tokenization

The simplest tokenizer uses one token per character:

1. Collect every distinct character in the training text and sort them. That's the **vocabulary**.
2. Assign IDs in that order. **Encode** maps each character to its ID; **decode** maps IDs back.
3. Reserve a special ID for characters never seen in training: `<unk>` (unknown).

```cpp run
#include <cstddef>
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>

int main() {
    std::string train = "hello world";
    std::set<char> chars(train.begin(), train.end());     // sorted, distinct
    std::vector<char> vocab{'?'};                          // id 0 = <unk>, decoded as '?'
    std::map<char, int> id_of;
    for (char c : chars) {
        id_of[c] = static_cast<int>(vocab.size());
        vocab.push_back(c);
    }
    std::cout << "vocab size " << vocab.size() << '\n';

    std::string text = "hold the door";
    std::vector<int> ids;
    for (char c : text) ids.push_back(id_of.count(c) ? id_of[c] : 0);
    for (int id : ids) std::cout << id << ' ';
    std::cout << '\n';
    std::string back;
    for (int id : ids) back += vocab[static_cast<std::size_t>(id)];
    std::cout << back << '\n';
}
```

```output
vocab size 9
4 6 5 2 1 0 4 3 1 2 6 6 7
hold ?he door
```

Character tokens never fail and need a tiny vocabulary, but sequences get long (attention cost grows
with the **square** of the sequence length, as the next module shows) and the model must learn to
assemble every word from letters. Word-level tokens are the opposite extreme: short sequences, but a
huge vocabulary and no way to handle new words. Every modern LLM sits in between, with **subword**
tokens: frequent words are a single token, rare words are split into pieces.

## Byte-pair encoding (BPE)

BPE (Sennrich et al., 2016, adapted from a 1994 compression algorithm) **learns** subwords from a corpus
by repeatedly merging the most frequent adjacent pair of symbols. GPT-2, GPT-4 (tiktoken), Llama 3 and
most other LLMs use a variant of it. Because the rules must be reproducible to the last tie, this
track fixes them exactly. **The course BPE rules:**

**Training**

1. Split the corpus on whitespace into words, and count how often each distinct word occurs.
2. Write each word as a sequence of single-character symbols.
3. Count every **adjacent pair** of symbols `(a, b)` in every word, weighted by the word's count. Pairs are
   counted at every position, so the word `aaa` contributes 2 to `(a, a)`.
4. Pick the pair with the **highest count**. Ties: the smallest `a` (by `std::string` comparison), then the
   smallest `b`.
5. Stop if that count is below 2, or if the requested number of merges is reached.
6. Otherwise record the **merge** `a b -> ab` (merges are numbered 0, 1, 2, ...: their **rank**), and in
   every word replace each occurrence of `a` followed by `b` by the new symbol `ab`, scanning left to right
   without overlaps (`a a a` with merge `(a, a)` becomes `aa a`). Go back to step 3.

**Encoding a word**

1. Start from its characters.
2. Among all adjacent pairs in the current sequence, find the one whose merge has the **lowest rank**. If
   no pair has a merge, stop.
3. Merge every occurrence of that pair, left to right without overlaps, and go back to step 2.

**Decoding** concatenates the tokens' strings.

Here is training on a corpus where `hug` appears 10 times, `pug` 5, `pun` 12, `bun` 4 and `hugs` 5:

| Step | Pair counts (top ones) | Merge | Words afterwards |
| --- | --- | --- | --- |
| 0 | `u g`: 20, `p u`: 17, `u n`: 16, `h u`: 15 | `u g -> ug` | `h ug`, `p ug`, `p u n`, `b u n`, `h ug s` |
| 1 | `u n`: 16, `h ug`: 15, `p u`: 12 | `u n -> un` | `h ug`, `p ug`, `p un`, `b un`, `h ug s` |
| 2 | `h ug`: 15, `p un`: 12, `p ug`: 5, `ug s`: 5 | `h ug -> hug` | `hug`, `p ug`, `p un`, `b un`, `hug s` |

Encoding the unseen word `bugs` with these three merges: start with `b u g s`; the pairs `b u`, `u g`, `g s`
have merges only for `u g` (rank 0), giving `b ug s`; now `b ug` and `ug s` have no merges, so the result
is the three tokens `b ug s`. No word can ever be "unknown" as long as its characters are in the base
vocabulary.

The vocabulary is the base characters followed by one new token per merge, and a token's ID is its
position in that list. Real tokenizers add details on top of this core:

- **Bytes instead of characters.** GPT-2's byte-level BPE starts from the 256 possible bytes of the
  UTF-8 encoding, so *any* string, emoji or binary garbage included, can be encoded without `<unk>`.
  SentencePiece (Llama 1 and 2, written in C++) works on Unicode characters and falls back to bytes.
- **Pre-tokenization.** A regular expression first splits text into chunks (words, numbers, punctuation,
  with the leading space attached: GPT-2's `"Ġworld"`), and merges never cross chunk boundaries.
- **Special tokens** like `<bos>`, `<eos>` and `<pad>` get reserved IDs and are never produced by
  merges.

llama.cpp implements these tokenizers in C++ (`llama-vocab.cpp`) and reads the vocabulary and merges
from the model file, because using the exact tokenizer the model was trained with is not optional: a
different split produces IDs the model has never seen in that order.

> **Pitfall:** Tokenization explains several LLM quirks. A model that sees `strawberry` as the tokens
> `str`, `aw`, `berry` never sees the letters, so counting the `r`s is genuinely hard for it. Numbers
> split inconsistently (`1234` might be `12` `34`, `12345` might be `123` `45`), which hurts arithmetic.

:::quiz
With the course rules, which pair is merged first in the corpus `ab ab ba ba`?

- [x] `a b`
- [ ] `b a`
- [ ] `a a`
- [ ] both at once

`a b` and `b a` each occur twice: a tie on count. The tie goes to the smaller first symbol, `a` < `b`.
:::

:::quiz
The corpus is a single word, `aaaa`, occurring once. What is the first merge and the word afterwards?

- [ ] `a a`, count 2; `aa aa`
- [x] `a a`, count 3; `aa aa`
- [ ] `a a`, count 3; `aa a a`
- [ ] no merge: the count is below 2

Pairs are counted at every position: `aa` occurs at positions 0, 1 and 2, count 3. The replacement scans
left to right without overlap: positions 0-1 become `aa`, then positions 2-3 become `aa`.
:::

:::exercise Character-level tokenizer {easy}
Build a character vocabulary from a training line and use it to encode and decode another line.

ID 0 is `<unk>`. The distinct characters of the training line (spaces included), sorted by their `char`
value, get IDs 1, 2, 3, ...

**Input:** two lines: the training text, then the text to encode (both non-empty).
**Output:**

```
vocab size: N            (including <unk>)
ids: i1 i2 ...
decoded: <text, with every <unk> shown as ?>
```

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string train, text;
    std::getline(std::cin, train);
    std::getline(std::cin, text);
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>

int main() {
    std::string train, text;
    std::getline(std::cin, train);
    std::getline(std::cin, text);
    std::set<char> chars(train.begin(), train.end());
    std::vector<char> vocab{'?'};
    std::map<char, int> id_of;
    for (char c : chars) {
        id_of[c] = static_cast<int>(vocab.size());
        vocab.push_back(c);
    }
    std::cout << "vocab size: " << vocab.size() << "\nids:";
    std::string decoded;
    for (char c : text) {
        auto it = id_of.find(c);
        int id = it == id_of.end() ? 0 : it->second;
        std::cout << ' ' << id;
        decoded += vocab[static_cast<std::size_t>(id)];
    }
    std::cout << "\ndecoded: " << decoded << '\n';
}
```

```hint
A `std::set<char>` built from the training string gives the distinct characters in sorted order.
```

```hint
Read with `std::getline`, not `>>`: the spaces are characters of the vocabulary too.
```

```stdin
hello world
hold the door
```

```expected
vocab size: 9
ids: 4 6 5 2 1 0 4 3 1 2 6 6 7
decoded: hold ?he door
```

```stdin
abcabc
cab
```

```expected
vocab size: 4
ids: 3 1 2
decoded: cab
```

```stdin
zzz
Zz z!
```

```expected hidden
vocab size: 2
ids: 0 1 0 1 0
decoded: ?z?z?
```
:::

:::exercise Most frequent pairs {medium}
Implement the counting step of BPE training: given a corpus, report the top pairs of adjacent characters.

**Input:** `n`, then `n` words (whitespace-separated, repetitions allowed).
**Output:** the (up to) 3 best pairs, one per line as `a b count`, ordered by count (highest first),
ties broken by the course rules (smaller first symbol, then smaller second symbol). If no word has two
characters, print `no pairs`.

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <utility>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <map>
#include <string>
#include <utility>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::map<std::pair<std::string, std::string>, long long> counts;
    for (int i = 0; i < n; ++i) {
        std::string w;
        std::cin >> w;
        for (std::size_t j = 0; j + 1 < w.size(); ++j) ++counts[{std::string(1, w[j]), std::string(1, w[j + 1])}];
    }
    if (counts.empty()) {
        std::cout << "no pairs\n";
        return 0;
    }
    std::vector<std::pair<std::pair<std::string, std::string>, long long>> v(counts.begin(), counts.end());
    // the map is already sorted by (a, b); a stable sort by count keeps that order among equal counts
    std::stable_sort(v.begin(), v.end(), [](const auto& x, const auto& y) { return x.second > y.second; });
    for (std::size_t i = 0; i < v.size() && i < 3; ++i)
        std::cout << v[i].first.first << ' ' << v[i].first.second << ' ' << v[i].second << '\n';
}
```

```hint
A `std::map` keyed by `std::pair<std::string, std::string>` keeps the pairs sorted by `(a, b)`, which is
exactly the tie-break order. Sort by count with `std::stable_sort` to keep that order among equal counts.
```

```hint
Count each word separately; a pair never spans two words.
```

```stdin
5
hug pug pun bun hugs
```

```expected
u g 3
h u 2
p u 2
```

```stdin
4
ab ab ba ba
```

```expected
a b 2
b a 2
```

```stdin
3
aaaa a b
```

```expected hidden
a a 3
```

```stdin
2
x y
```

```expected hidden
no pairs
```
:::

:::exercise Encode with BPE merges {medium}
Encode words with a list of learned merges using the course encoding rule: repeatedly merge the adjacent
pair with the **lowest rank** (all its occurrences, left to right, no overlaps) until no adjacent pair has
a merge.

**Input:** `m`, then `m` merges `a b` (rank 0 first; the new token is `ab`), then `q` and `q` words.
**Output:** for each word, its tokens separated by single spaces.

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
#include <string>
#include <utility>
#include <vector>

int main() {
    int m;
    std::cin >> m;
    std::map<std::pair<std::string, std::string>, int> rank;
    for (int i = 0; i < m; ++i) {
        std::string a, b;
        std::cin >> a >> b;
        rank.emplace(std::make_pair(a, b), i);      // keep the first rank if a merge repeats
    }
    int q;
    std::cin >> q;
    while (q--) {
        std::string w;
        std::cin >> w;
        std::vector<std::string> sym;
        for (char c : w) sym.emplace_back(1, c);
        while (true) {
            int best = -1;
            std::pair<std::string, std::string> pair;
            for (std::size_t i = 0; i + 1 < sym.size(); ++i) {
                auto it = rank.find({sym[i], sym[i + 1]});
                if (it != rank.end() && (best < 0 || it->second < best)) best = it->second, pair = it->first;
            }
            if (best < 0) break;
            std::vector<std::string> out;
            for (std::size_t i = 0; i < sym.size(); ++i) {
                if (i + 1 < sym.size() && sym[i] == pair.first && sym[i + 1] == pair.second) {
                    out.push_back(sym[i] + sym[i + 1]);
                    ++i;                                // skip the right half: no overlaps
                } else {
                    out.push_back(sym[i]);
                }
            }
            sym = std::move(out);
        }
        for (std::size_t i = 0; i < sym.size(); ++i) std::cout << (i ? " " : "") << sym[i];
        std::cout << '\n';
    }
}
```

```hint
Store the merges in a `std::map<std::pair<std::string, std::string>, int>` from pair to rank. Each round,
scan the current symbols for the pair with the smallest rank.
```

```hint
When merging, build a new vector: on a match push the concatenation and skip one extra symbol;
otherwise push the symbol unchanged.
```

```stdin
3
u g
u n
h ug
4
hugs
bugs
hun
hughug
```

```expected
hug s
b ug s
h un
hug hug
```

```stdin
2
a a
aa aa
3
aaaaa
aaa
b
```

```expected
aaaa a
aa a
b
```

```stdin
4
l o
lo w
e r
low er
3
lower
slower
owe
```

```expected hidden
lower
s lower
o w e
```
:::
