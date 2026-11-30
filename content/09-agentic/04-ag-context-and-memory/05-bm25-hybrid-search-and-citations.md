---
title: BM25, Hybrid Search and Citations
summary: Lexical retrieval with an inverted index and BM25 implemented from scratch, combining it with embedding search through reciprocal rank fusion, and making answers verifiable with chunk ids, citations and citation checks.
---

Embedding search understands meaning but fumbles exact strings: an error code like `E1042`, a function
name, a part number. Classic **lexical** search is the opposite. Production retrieval usually runs both
and fuses the results: **hybrid search**. This lesson builds the lexical half from scratch, fuses it, and
then makes the final answer checkable with citations.

## Tokenizing and the inverted index

Lexical search starts by turning text into **terms**. A simple, common rule: lowercase everything, and
treat every maximal run of letters and digits as a term (everything else separates terms). Real systems
add stemming (`refunds` → `refund`) and stop-word lists; we keep it simple.

An **inverted index** maps each term to the documents containing it, with counts:

```
refund  -> d1 (2 times), d3 (1 time)
shipping -> d2 (1 time)
```

A query then only touches the documents that share at least one term with it, instead of scanning
everything.

## BM25

**BM25** (Best Matching 25) scores a document `D` for a query `Q` by summing a contribution for each
query term `q`:

```
score(D, Q) = sum over distinct q in Q of
              IDF(q) * f(q, D) * (k1 + 1) / ( f(q, D) + k1 * (1 - b + b * |D| / avgdl) )

IDF(q) = ln( (N - n(q) + 0.5) / (n(q) + 0.5) + 1 )
```

| Symbol | Meaning |
| --- | --- |
| `f(q, D)` | how often `q` occurs in `D` |
| `|D|`, `avgdl` | the length of `D` in terms, and the average length over all documents |
| `N`, `n(q)` | the number of documents, and how many contain `q` |
| `k1` (often 1.2) | term-frequency saturation: the 10th occurrence adds much less than the 2nd |
| `b` (often 0.75) | length normalization: matches in long documents count a bit less |

Rare terms get a high **IDF** and dominate the score, which is exactly what makes BM25 good at error
codes and names. The `+ 1` inside the logarithm keeps IDF positive even for terms in most documents.

## Hybrid search with reciprocal rank fusion

BM25 scores and cosine similarities live on different scales, so adding them directly is meaningless.
**Reciprocal rank fusion** (RRF) only uses each list's **ranks**:

```
RRF(d) = sum over result lists L containing d of  1 / (k + rank_L(d))      (ranks from 1, k usually 60)
```

A document ranked well by both searches beats one ranked first by only one of them, and nothing needs
calibration. A common pipeline: take the top 50 from each search, fuse with RRF, optionally **rerank** the
top candidates with a stronger (slower) model, and pass the best few chunks to the LLM.

## Citations

Retrieved chunks go into the prompt with **ids**, and the model is asked to cite them:

```
<documents>
  <document id="3" source="billing-faq.md">Refunds are issued within five business days...</document>
  <document id="7" source="shipping.md">Orders over 50 EUR ship free...</document>
</documents>

Answer using only the documents above. After each claim, cite the supporting document ids in
square brackets, like [3] or [3,7]. If the documents don't contain the answer, say so.
```

Citations make answers **verifiable**, and your harness can check them: every cited id must exist, and
claims without citations are suspicious. Claude's API also has a built-in **citations** feature: send
sources as `document` content blocks with `"citations": {"enabled": true}` (or return `search_result`
blocks from a retrieval tool), and the response's text blocks carry `citations` pointing to the exact
passages used, so they can't reference text that isn't there. (Citations can't be combined with
structured outputs, and on the current API version a text block that carries citations can't be sent
back inside a `user` message.)

:::quiz
A user searches for `E1042 timeout`. Why does BM25 rank a chunk containing `E1042` highly even though an
embedding search might not?

- [ ] BM25 understands what error codes mean
- [x] `E1042` is rare across the corpus, so its IDF is high and an exact match dominates the score
- [ ] BM25 prefers short documents
- [ ] Embeddings can't represent digits

Lexical scoring rewards exact matches of rare terms. Embeddings capture meaning and can blur an opaque
code into "some error".
:::

:::quiz
Why does reciprocal rank fusion use ranks instead of the raw scores?

- [ ] Ranks are faster to compute
- [x] Scores from different retrievers are on incomparable scales; ranks need no calibration
- [ ] Raw scores are secret
- [ ] Because BM25 scores can be negative

A cosine of 0.83 and a BM25 score of 12.4 can't be meaningfully added; first place and third place can be
combined.
:::

:::exercise Build an inverted index {easy}
Tokenize documents (lowercase; maximal runs of ASCII letters and digits are terms) and build an inverted
index.

**Input:** lines `ID TEXT`.
**Output:** one line per term in alphabetical order, `TERM: ID(TF) ID(TF) ...` with the documents in input
order and `TF` the term's count in that document; then a line `lengths: ID=N ID=N ...` (each document's
number of terms, in input order).

```cpp starter
#include <cctype>
#include <iostream>
#include <map>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "lengths:\n";
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <map>
#include <string>
#include <utility>
#include <vector>

std::vector<std::string> tokenize(const std::string& text) {
    std::vector<std::string> terms;
    std::string cur;
    for (char ch : text + " ") {
        unsigned char c = static_cast<unsigned char>(ch);
        if (c < 128 && std::isalnum(c)) {
            cur += static_cast<char>(std::tolower(c));
        } else if (!cur.empty()) {
            terms.push_back(cur);
            cur.clear();
        }
    }
    return terms;
}

int main() {
    std::map<std::string, std::vector<std::pair<std::string, int>>> index;   // term -> (doc, tf)
    std::vector<std::pair<std::string, std::size_t>> lengths;
    std::string line;
    while (std::getline(std::cin, line)) {
        auto space = line.find(' ');
        if (line.empty()) continue;
        std::string id = line.substr(0, space);
        auto terms = tokenize(space == std::string::npos ? "" : line.substr(space + 1));
        lengths.emplace_back(id, terms.size());
        std::map<std::string, int> tf;
        for (const auto& t : terms) ++tf[t];
        for (const auto& [t, count] : tf) index[t].emplace_back(id, count);
    }
    for (const auto& [term, postings] : index) {
        std::cout << term << ':';
        for (const auto& [id, tf] : postings) std::cout << ' ' << id << '(' << tf << ')';
        std::cout << '\n';
    }
    std::cout << "lengths:";
    for (const auto& [id, n] : lengths) std::cout << ' ' << id << '=' << n;
    std::cout << '\n';
}
```

```hint
Tokenize with a single pass: append lowercase alphanumeric characters to the current term, and finish the
term at any other character (appending a space to the text finishes the last one).
```

```hint
Count terms per document in a small `std::map<std::string, int>` first, then append one posting per term
to the global index; documents are processed in input order, so postings come out in input order.
```

```stdin
d1 Refunds: we refund within 5 days. Refund requests need an order ID.
d2 Shipping is free over 50 EUR.
d3 To request a refund, contact support.
```

```expected
5: d1(1)
50: d2(1)
a: d3(1)
an: d1(1)
contact: d3(1)
days: d1(1)
eur: d2(1)
free: d2(1)
id: d1(1)
is: d2(1)
need: d1(1)
order: d1(1)
over: d2(1)
refund: d1(2) d3(1)
refunds: d1(1)
request: d3(1)
requests: d1(1)
shipping: d2(1)
support: d3(1)
to: d3(1)
we: d1(1)
within: d1(1)
lengths: d1=12 d2=6 d3=6
```

```stdin
a E1042 e1042 E-1042!
b ...
```

```expected hidden
1042: a(1)
e: a(1)
e1042: a(2)
lengths: a=4 b=0
```
:::

:::exercise Score with BM25 {medium}
Implement BM25 with `k1 = 1.2` and `b = 0.75`, the IDF formula from the lesson (natural logarithm), and
the tokenizer from the previous exercise. Each **distinct** query term counts once.

**Input:** document lines `doc ID TEXT`, then query lines `query TEXT`.
**Output:** for each query, `query N:` followed by up to 5 lines `  ID SCORE` for documents with a score
above 0, sorted by score (highest first) then id (alphabetically), with 4 digits after the decimal point;
or `  (no matches)`.

```cpp starter
#include <cctype>
#include <cmath>
#include <iomanip>
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <cmath>
#include <iomanip>
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <utility>
#include <vector>

std::vector<std::string> tokenize(const std::string& text) {
    std::vector<std::string> terms;
    std::string cur;
    for (char ch : text + " ") {
        unsigned char c = static_cast<unsigned char>(ch);
        if (c < 128 && std::isalnum(c)) cur += static_cast<char>(std::tolower(c));
        else if (!cur.empty()) {
            terms.push_back(cur);
            cur.clear();
        }
    }
    return terms;
}

struct Doc {
    std::string id;
    std::map<std::string, int> tf;
    double length = 0;
};

int main() {
    const double k1 = 1.2, b = 0.75;
    std::vector<Doc> docs;
    std::map<std::string, int> df;   // term -> number of documents containing it
    std::vector<std::string> queries;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.rfind("doc ", 0) == 0) {
            std::string rest = line.substr(4);
            auto space = rest.find(' ');
            Doc d;
            d.id = rest.substr(0, space);
            auto terms = tokenize(space == std::string::npos ? "" : rest.substr(space + 1));
            for (const auto& t : terms) ++d.tf[t];
            d.length = static_cast<double>(terms.size());
            for (const auto& [t, c] : d.tf) ++df[t];
            docs.push_back(d);
        } else if (line.rfind("query ", 0) == 0) {
            queries.push_back(line.substr(6));
        }
    }
    double avgdl = 0;
    for (const auto& d : docs) avgdl += d.length;
    if (!docs.empty()) avgdl /= static_cast<double>(docs.size());
    const double n = static_cast<double>(docs.size());

    std::cout << std::fixed << std::setprecision(4);
    for (std::size_t qi = 0; qi < queries.size(); ++qi) {
        auto terms = tokenize(queries[qi]);
        std::set<std::string> distinct(terms.begin(), terms.end());
        std::vector<std::pair<std::string, double>> results;
        for (const auto& d : docs) {
            double score = 0;
            for (const auto& q : distinct) {
                auto it = d.tf.find(q);
                if (it == d.tf.end()) continue;
                double nq = df[q], f = it->second;
                double idf = std::log((n - nq + 0.5) / (nq + 0.5) + 1);
                score += idf * f * (k1 + 1) / (f + k1 * (1 - b + b * d.length / avgdl));
            }
            if (score > 0) results.emplace_back(d.id, score);
        }
        std::sort(results.begin(), results.end(), [](const auto& x, const auto& y) {
            if (x.second != y.second) return x.second > y.second;
            return x.first < y.first;
        });
        std::cout << "query " << qi + 1 << ":\n";
        if (results.empty()) std::cout << "  (no matches)\n";
        for (std::size_t i = 0; i < results.size() && i < 5; ++i)
            std::cout << "  " << results[i].first << ' ' << results[i].second << '\n';
    }
}
```

```hint
Precompute, for every document, its term counts and length, and globally the document frequency of each
term and the average length. A query then loops over documents and over the distinct query terms.
```

```hint
Use `double` everywhere in the formula: `f * (k1 + 1) / (f + k1 * (1 - b + b * len / avgdl))` with integer
types would silently truncate.
```

```stdin
doc d1 Refunds are issued within five business days of the request.
doc d2 Shipping is free for orders over 50 EUR. Express shipping costs extra.
doc d3 To request a refund, contact support with your order number.
doc d4 Error E1042 means the payment provider timed out. Retry the payment.
query refund request
query E1042 timeout
query shipping shipping cost
query warranty
```

```expected
query 1:
  d3 1.9529
  d1 0.7135
query 2:
  d4 1.1926
query 3:
  d2 1.6030
query 4:
  (no matches)
```

```stdin
doc a the cat sat on the mat
doc b the dog sat
doc c cat cat cat cat cat cat cat cat cat cat
query cat
query the sat
```

```expected hidden
query 1:
  c 0.8822
  a 0.4803
query 2:
  b 1.1979
  a 1.1363
```
:::

:::exercise Reciprocal rank fusion {medium}
Fuse several ranked result lists with reciprocal rank fusion. A document's score is the sum, over the
lists that contain it, of `1 / (k + rank)` (ranks start at 1). To make equal scores come out exactly
equal, add each document's contributions in order of increasing rank (its best rank first).

**Input:** a line `k N`, then lines `list NAME ID ID ...` (best first; an id appears at most once per
list).
**Output:** the top `N` documents, `ID SCORE (NAME:RANK, NAME:RANK)` with the score to 6 digits after the
decimal point and the contributing lists in input order; sorted by score (highest first), then id
(alphabetically).

```cpp starter
#include <iomanip>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

int main() {
    double k;
    std::size_t n;
    std::cin >> k >> n;
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <algorithm>
#include <iomanip>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

int main() {
    double k;
    std::size_t n;
    std::cin >> k >> n;
    std::string line;
    std::getline(std::cin, line);
    std::map<std::string, std::vector<std::pair<std::string, int>>> hits;   // id -> (list name, rank)
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string word, name, id;
        if (!(in >> word >> name) || word != "list") continue;
        int rank = 0;
        while (in >> id) hits[id].emplace_back(name, ++rank);
    }
    std::vector<std::pair<std::string, double>> fused;
    for (const auto& [id, h] : hits) {
        std::vector<int> ranks;
        for (const auto& [name, r] : h) ranks.push_back(r);
        std::sort(ranks.begin(), ranks.end());   // best rank first: identical rank sets sum identically
        double score = 0;
        for (int r : ranks) score += 1.0 / (k + r);
        fused.emplace_back(id, score);
    }
    std::sort(fused.begin(), fused.end(), [](const auto& a, const auto& b) {
        if (a.second != b.second) return a.second > b.second;
        return a.first < b.first;
    });
    std::cout << std::fixed << std::setprecision(6);
    for (std::size_t i = 0; i < fused.size() && i < n; ++i) {
        std::cout << fused[i].first << ' ' << fused[i].second << " (";
        const auto& h = hits[fused[i].first];
        for (std::size_t j = 0; j < h.size(); ++j) std::cout << (j ? ", " : "") << h[j].first << ':' << h[j].second;
        std::cout << ")\n";
    }
}
```

```hint
Collect, per document, the (list, rank) pairs it got. A `std::map` keyed by id is enough; the list names
come out in input order because the lists are read in input order.
```

```hint
Floating-point addition isn't associative: `(a + b) + c` can differ from `(a + c) + b` in the last bit.
Sorting the ranks before summing guarantees that two documents with the same ranks get bit-identical
scores, so the id tie-break applies.
```

```stdin
60 4
list bm25 d4 d1 d3
list vector d1 d2 d4 d3
```

```expected
d1 0.032522 (bm25:2, vector:1)
d4 0.032266 (bm25:1, vector:3)
d3 0.031498 (bm25:3, vector:4)
d2 0.016129 (vector:2)
```

```stdin
1 10
list a x y z
list b y z x
list c z x y
```

```expected
x 1.083333 (a:1, b:3, c:2)
y 1.083333 (a:2, b:1, c:3)
z 1.083333 (a:3, b:2, c:1)
```

```stdin
60 2
list only solo
list other duo solo
list third trio
```

```expected hidden
solo 0.032522 (only:1, other:2)
duo 0.016393 (other:1)
```
:::

:::exercise Check the citations {medium}
Verify an answer's citations against the chunks that were actually provided.

**Input:** lines `chunk ID SOURCE`, a line `---`, then the answer (one or more lines, joined with single
spaces into one text).
**Citations** are written `[N]` or `[N,M,...]` (non-negative integers separated by commas, optionally with
spaces). **Sentences** end at a `.`, `!` or `?` that is followed by a space or the end of the text; text
after the last such mark is a final sentence if it isn't blank.
**Output:** per sentence, `sentence S: OK (cites I,J)` (all cited ids in the order written, repeats
included), `sentence S: no citation`, or, if it cites an id
that is not a chunk, `sentence S: unknown chunk I` (the first unknown one); then
`sources: SOURCE, SOURCE` (distinct sources of the valid citations, in order of first citation) or
`sources: none`; then `coverage: C/S` (sentences whose citations are all valid and non-empty).

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line) && line != "---") {
    }
    std::string text;
    while (std::getline(std::cin, line)) text += (text.empty() ? "" : " ") + line;
    std::cout << "sources: none\n";
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

// extracts the ids of every [..] citation group in a sentence; malformed groups are ignored
std::vector<long long> citations(const std::string& s) {
    std::vector<long long> ids;
    for (std::size_t i = 0; i < s.size(); ++i) {
        if (s[i] != '[') continue;
        std::size_t close = s.find(']', i);
        if (close == std::string::npos) break;
        std::string inside = s.substr(i + 1, close - i - 1);
        std::vector<long long> group;
        bool ok = !inside.empty();
        std::string num;
        for (char c : inside + ",") {
            if (c == ',') {
                if (num.empty()) ok = false;
                else group.push_back(std::stoll(num));
                num.clear();
            } else if (std::isdigit(static_cast<unsigned char>(c))) {
                num += c;
            } else if (c != ' ') {
                ok = false;
            }
        }
        if (ok) ids.insert(ids.end(), group.begin(), group.end());
        i = close;
    }
    return ids;
}

int main() {
    std::map<long long, std::string> chunks;
    std::string line;
    while (std::getline(std::cin, line) && line != "---") {
        std::istringstream in(line);
        std::string word, source;
        long long id;
        if (in >> word >> id >> source && word == "chunk") chunks[id] = source;
    }
    std::string text;
    while (std::getline(std::cin, line)) text += (text.empty() ? "" : " ") + line;

    std::vector<std::string> sentences;
    std::string cur;
    for (std::size_t i = 0; i < text.size(); ++i) {
        cur += text[i];
        bool end = (text[i] == '.' || text[i] == '!' || text[i] == '?') && (i + 1 == text.size() || text[i + 1] == ' ');
        if (end) {
            sentences.push_back(cur);
            cur.clear();
        }
    }
    if (cur.find_first_not_of(' ') != std::string::npos) sentences.push_back(cur);

    std::vector<std::string> sources;
    std::set<std::string> seenSources;
    int covered = 0;
    for (std::size_t s = 0; s < sentences.size(); ++s) {
        auto ids = citations(sentences[s]);
        std::cout << "sentence " << s + 1 << ": ";
        if (ids.empty()) {
            std::cout << "no citation\n";
            continue;
        }
        bool allValid = true;
        for (long long id : ids)
            if (!chunks.count(id)) {
                std::cout << "unknown chunk " << id << '\n';
                allValid = false;
                break;
            }
        for (long long id : ids)
            if (chunks.count(id) && seenSources.insert(chunks[id]).second) sources.push_back(chunks[id]);
        if (!allValid) continue;
        ++covered;
        std::cout << "OK (cites ";
        for (std::size_t i = 0; i < ids.size(); ++i) std::cout << (i ? "," : "") << ids[i];
        std::cout << ")\n";
    }
    std::cout << "sources: ";
    if (sources.empty()) std::cout << "none";
    for (std::size_t i = 0; i < sources.size(); ++i) std::cout << (i ? ", " : "") << sources[i];
    std::cout << "\ncoverage: " << covered << '/' << sentences.size() << '\n';
}
```

```hint
First split the text into sentences, then extract citation groups from each sentence. A sentence-ending
mark must be followed by a space or the end, so `5.5 days` and `e.g.,` don't end a sentence.
```

```hint
Parse a citation group by splitting the text between `[` and `]` at commas; skip groups that contain
anything other than digits, commas and spaces (like `[see above]`).
```

```stdin
chunk 3 billing-faq.md
chunk 7 shipping.md
chunk 9 billing-faq.md
---
Refunds are issued within five business days [3]. Orders over 50 EUR
ship free [7]. Partial refunds take 2.5 days [3, 9]!
```

```expected
sentence 1: OK (cites 3)
sentence 2: OK (cites 7)
sentence 3: OK (cites 3,9)
sources: billing-faq.md, shipping.md
coverage: 3/3
```

```stdin
chunk 1 a.md
---
The answer is 42 [1]. I also checked the archive [12]. No idea about the rest
```

```expected
sentence 1: OK (cites 1)
sentence 2: unknown chunk 12
sentence 3: no citation
sources: a.md
coverage: 1/3
```

```stdin
chunk 0 zero.md
chunk 5 five.md
---
Cites zero [0] and five [5,0]. Ignores [see above] this. Bad group [1,]. Mixed [5, 99]? e.g. this [5]
```

```expected hidden
sentence 1: OK (cites 0,5,0)
sentence 2: no citation
sentence 3: no citation
sentence 4: unknown chunk 99
sentence 5: no citation
sentence 6: OK (cites 5)
sources: zero.md, five.md
coverage: 2/6
```
:::
