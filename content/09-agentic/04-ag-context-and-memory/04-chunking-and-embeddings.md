---
title: Retrieval, Chunking and Embeddings
summary: How retrieval-augmented generation works end to end, when it beats long context, how to chunk documents (fixed windows with overlap, by paragraph), and how embedding vectors and cosine similarity find relevant chunks.
---

An agent often needs knowledge that isn't in the model's weights or the conversation: your docs, your
tickets, your codebase. **Retrieval-augmented generation** (RAG) finds the relevant pieces at query time
and puts only those into the context. For agents, retrieval is usually just a tool (`search_docs`) that
the model calls when it needs to.

## The pipeline

```
ingest (offline):   documents -> chunks -> embeddings / index
query  (online):    question -> search -> top-k chunks -> prompt with chunk ids -> answer with citations
```

Every stage affects answer quality, and the most common failure isn't the model: it's that the right
chunk was never retrieved. So measure retrieval separately (is the needed chunk in the top `k`?) before
tuning prompts.

> **Tip:** First ask whether you need RAG at all. With 1M-token windows and prompt caching, a corpus of a
> few hundred pages can simply go into the (cached) prompt. Retrieval wins when the corpus is large,
> changes often, or most of it is irrelevant to any given question.

## Chunking

Documents are split into **chunks**, the units you index and retrieve. The trade-off: small chunks are
precise but lose context; big chunks keep context but dilute the match and cost more tokens when
retrieved.

| Strategy | How | Good for |
| --- | --- | --- |
| **Fixed size with overlap** | windows of `N` tokens (or words), each starting `N - O` after the previous | uniform text without structure |
| **By structure** | split at paragraphs, headings, list items, functions | most real documents and code |
| **Merge and split** | merge small paragraphs up to a size limit; split oversized ones | mixed paragraph lengths |

**Overlap** exists because an idea that straddles a chunk boundary would otherwise be cut in half and
match neither chunk well. Whatever you choose, store **metadata** with each chunk (document id, title,
position) so you can cite it, filter by it, and show the user where an answer came from. Prepending a
short context line to each chunk before embedding it ("From the 2026 billing FAQ, section Refunds: ...")
measurably improves retrieval, because a chunk on its own often lacks the words that identify its topic.

## Embeddings

An **embedding model** maps text to a vector of a few hundred to a few thousand numbers, trained so that
texts with similar meaning get nearby vectors. Anthropic doesn't offer an embedding model; its docs point
to third-party providers (such as Voyage AI), and many other providers and open models exist. In this
lesson's exercises the vectors are simply given.

Similarity is usually measured with **cosine similarity**, the cosine of the angle between two vectors:

```
cos(a, b) = (a . b) / (|a| * |b|)
```

It ranges from -1 to 1 and ignores vector length. If all vectors are normalized to length 1 at ingest
time, cosine is just the dot product.

```cpp run
#include <cmath>
#include <cstdio>
#include <vector>

double cosine(const std::vector<double>& a, const std::vector<double>& b) {
    double dot = 0, na = 0, nb = 0;
    for (std::size_t i = 0; i < a.size(); ++i) {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
    }
    if (na == 0 || nb == 0) return 0;   // a zero vector has no direction
    return dot / (std::sqrt(na) * std::sqrt(nb));
}

int main() {
    std::vector<double> query = {0.9, 0.1, 0.0};
    std::vector<double> refunds = {0.8, 0.2, 0.1}, shipping = {0.1, 0.9, 0.3}, scaled = {1.8, 0.2, 0.0};
    std::printf("refunds  %.4f\n", cosine(query, refunds));
    std::printf("shipping %.4f\n", cosine(query, shipping));
    std::printf("scaled   %.4f\n", cosine(query, scaled));   // same direction as the query: 1
}
```

```output
refunds  0.9838
shipping 0.2084
scaled   1.0000
```

Finding the top `k` of `n` chunks by brute force is `O(n * d)` per query, which is fine for thousands of
chunks. Beyond that, vector databases use approximate nearest-neighbor indexes (such as HNSW graphs) that
trade a little recall for orders of magnitude of speed. Use `std::partial_sort` or a heap of size `k`
rather than sorting everything.

Embeddings are great at meaning ("how do I get my money back" finds the refunds section) and weak at
exact tokens (an error code, a product SKU, a function name). The next lesson adds lexical search to
cover that gap.

:::quiz
Why do fixed-size chunkers usually overlap consecutive chunks?

- [ ] To make the index larger and therefore more accurate
- [x] So a passage that crosses a chunk boundary still appears whole in at least one chunk
- [ ] Because embedding models require overlapping input
- [ ] To make every chunk the same number of tokens

Without overlap, a sentence split across two chunks may match neither of them well.
:::

:::quiz
Two chunk vectors point in exactly the same direction, but one is twice as long. How do their cosine
similarities with a query compare?

- [x] They are equal
- [ ] The longer one scores twice as high
- [ ] The shorter one scores higher
- [ ] It depends on the query's length

Cosine similarity only depends on the angle, not on vector lengths.
:::

:::exercise Fixed-size chunks with overlap {easy}
Split a text into chunks of `SIZE` words, each starting `SIZE - OVERLAP` words after the previous one,
until a chunk reaches the end of the text.

**Input:** `SIZE OVERLAP` (`0 <= OVERLAP < SIZE`), then the text (any number of words over any number of
lines).
**Output:** one line per chunk, `chunk N [S, E): WORDS` with the word index range (from 0) and the words
separated by single spaces, or `no chunks` for an empty text.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t size, overlap;
    std::cin >> size >> overlap;
    std::vector<std::string> words;
    std::string w;
    while (std::cin >> w) words.push_back(w);
    std::cout << "no chunks\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t size, overlap;
    std::cin >> size >> overlap;
    std::vector<std::string> words;
    std::string w;
    while (std::cin >> w) words.push_back(w);
    if (words.empty()) {
        std::cout << "no chunks\n";
        return 0;
    }
    int n = 0;
    for (std::size_t start = 0;; start += size - overlap) {
        std::size_t end = std::min(start + size, words.size());
        std::cout << "chunk " << ++n << " [" << start << ", " << end << "):";
        for (std::size_t i = start; i < end; ++i) std::cout << ' ' << words[i];
        std::cout << '\n';
        if (end == words.size()) break;   // this chunk reached the end of the text
    }
}
```

```hint
The step between chunk starts is `SIZE - OVERLAP`. Stop right after the chunk whose end is the end of the
text, so the tail isn't repeated in a useless extra chunk.
```

```stdin
4 1
the quick brown fox jumps over the lazy dog
```

```expected
chunk 1 [0, 4): the quick brown fox
chunk 2 [3, 7): fox jumps over the
chunk 3 [6, 9): the lazy dog
```

```stdin
3 0
one two three four five six
```

```expected
chunk 1 [0, 3): one two three
chunk 2 [3, 6): four five six
```

```stdin
5 4
a b c
```

```expected hidden
chunk 1 [0, 3): a b c
```

```stdin
2 1
```

```expected hidden
no chunks
```

```stdin
3 2
w1 w2 w3
w4 w5
```

```expected hidden
chunk 1 [0, 3): w1 w2 w3
chunk 2 [1, 4): w2 w3 w4
chunk 3 [2, 5): w3 w4 w5
```
:::

:::exercise Paragraph chunks {medium}
Chunk a document by paragraphs: paragraphs are separated by one or more blank lines (a line with nothing
but spaces counts as blank). Go through the paragraphs in order:

- add the paragraph to the current chunk if the chunk's total word count stays at most `MAX`;
- otherwise emit the current chunk (if it has anything) and start a new chunk with this paragraph;
- a paragraph with more than `MAX` words on its own is emitted as consecutive chunks of `MAX` words (the
  last one may be shorter), after emitting the current chunk; nothing merges into those pieces.

**Input:** `MAX`, then the document.
**Output:** one line per chunk, `chunk N (W words): TEXT`, where `TEXT` is the chunk's paragraphs, each
with its words joined by single spaces, joined by ` / `.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::size_t maxWords;
    std::cin >> maxWords;
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

using Paragraph = std::vector<std::string>;

int main() {
    std::size_t maxWords;
    std::cin >> maxWords;
    std::string line;
    std::getline(std::cin, line);
    std::vector<Paragraph> paragraphs;
    bool inParagraph = false;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string w;
        bool any = false;
        while (in >> w) {
            if (!inParagraph) {
                paragraphs.emplace_back();
                inParagraph = true;
            }
            paragraphs.back().push_back(w);
            any = true;
        }
        if (!any) inParagraph = false;   // a blank line ends the paragraph
    }

    int n = 0;
    std::vector<Paragraph> current;
    std::size_t currentWords = 0;
    auto emit = [&](const std::vector<Paragraph>& parts, std::size_t words) {
        std::cout << "chunk " << ++n << " (" << words << " words): ";
        for (std::size_t p = 0; p < parts.size(); ++p) {
            if (p) std::cout << " / ";
            for (std::size_t i = 0; i < parts[p].size(); ++i) std::cout << (i ? " " : "") << parts[p][i];
        }
        std::cout << '\n';
    };
    for (const Paragraph& para : paragraphs) {
        if (para.size() > maxWords) {
            if (!current.empty()) emit(current, currentWords);
            current.clear();
            currentWords = 0;
            for (std::size_t s = 0; s < para.size(); s += maxWords) {
                Paragraph piece(para.begin() + static_cast<std::ptrdiff_t>(s),
                                para.begin() + static_cast<std::ptrdiff_t>(std::min(s + maxWords, para.size())));
                emit({piece}, piece.size());
            }
            continue;
        }
        if (currentWords + para.size() > maxWords) {
            emit(current, currentWords);
            current.clear();
            currentWords = 0;
        }
        current.push_back(para);
        currentWords += para.size();
    }
    if (!current.empty()) emit(current, currentWords);
}
```

```hint
Parse first: a list of paragraphs, each a list of words. A non-blank line either continues the current
paragraph or starts a new one after a blank line.
```

```hint
Handle the oversized paragraph as a special case **before** the normal merge rule.
```

```stdin
8
Refunds are issued within
five business days.

Contact support to start a refund.

Shipping is free for orders over 50 EUR.
```

```expected
chunk 1 (7 words): Refunds are issued within five business days.
chunk 2 (6 words): Contact support to start a refund.
chunk 3 (8 words): Shipping is free for orders over 50 EUR.
```

```stdin
3
one two three four five six seven


tail
```

```expected
chunk 1 (3 words): one two three
chunk 2 (3 words): four five six
chunk 3 (1 words): seven
chunk 4 (1 words): tail
```

```stdin
5
a b

c d e
   
f
g h i j k l
m
```

```expected hidden
chunk 1 (5 words): a b / c d e
chunk 2 (5 words): f g h i j
chunk 3 (3 words): k l m
```
:::

:::exercise Top-k by cosine similarity {medium}
Rank document chunks by cosine similarity to a query vector.

**Input:** a line `K`, a line `query V1 V2 ...`, then lines `doc ID V1 V2 ...` (all vectors have the same
dimension).
**Output:** the top `K` chunks (or all, if there are fewer), one per line, `ID SCORE` with the score to 4
digits after the decimal point, sorted by score (highest first) and then by id (alphabetically). A
similarity involving a zero vector is 0.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::size_t k;
    std::cin >> k;
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

double cosine(const std::vector<double>& a, const std::vector<double>& b) {
    double dot = 0, na = 0, nb = 0;
    for (std::size_t i = 0; i < a.size() && i < b.size(); ++i) {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
    }
    if (na == 0 || nb == 0) return 0;
    return dot / (std::sqrt(na) * std::sqrt(nb));
}

int main() {
    std::size_t k;
    std::cin >> k;
    std::string line;
    std::getline(std::cin, line);
    std::vector<double> query;
    std::vector<std::pair<std::string, double>> scored;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, id;
        if (!(in >> kind)) continue;
        if (kind == "doc") in >> id;
        std::vector<double> v;
        double x;
        while (in >> x) v.push_back(x);
        if (kind == "query") query = v;
        else if (kind == "doc") scored.emplace_back(id, cosine(query, v));
    }
    std::size_t top = std::min(k, scored.size());
    std::partial_sort(scored.begin(), scored.begin() + static_cast<std::ptrdiff_t>(top), scored.end(),
                      [](const auto& a, const auto& b) {
                          if (a.second != b.second) return a.second > b.second;
                          return a.first < b.first;
                      });
    std::cout << std::fixed << std::setprecision(4);
    for (std::size_t i = 0; i < top; ++i) std::cout << scored[i].first << ' ' << scored[i].second << '\n';
}
```

```hint
`std::partial_sort(begin, begin + k, end, cmp)` puts the `k` best elements, sorted, at the front without
sorting the rest.
```

```hint
Guard the division: a zero vector has norm 0, and `0 / 0` is `NaN`, which breaks sorting.
```

```stdin
2
query 0.9 0.1 0.0
doc refunds 0.8 0.2 0.1
doc shipping 0.1 0.9 0.3
doc returns 0.7 0.3 0.0
```

```expected
refunds 0.9838
returns 0.9570
```

```stdin
5
query 1 0
doc b 2 0
doc a 1 0
doc c 0 1
doc d -1 0
doc zero 0 0
```

```expected
a 1.0000
b 1.0000
c 0.0000
zero 0.0000
d -1.0000
```

```stdin
1
query 0 0 0
doc x 1 2 3
doc w 3 2 1
```

```expected hidden
w 0.0000
```

```stdin
3
query 0.3 -0.2 0.9 0.1
doc c1 0.2 -0.1 0.8 0.3
doc c2 0.9 0.1 0.1 0.0
doc c3 0.3 -0.2 0.9 0.1
doc c4 -0.3 0.2 -0.9 -0.1
```

```expected hidden
c3 1.0000
c1 0.9642
c2 0.3829
```
:::
