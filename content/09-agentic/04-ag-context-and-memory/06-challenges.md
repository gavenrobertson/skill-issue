---
title: "Context & Memory: Challenges"
summary: Hard problems on context engineering and retrieval, from an optimal context packer and a hybrid BM25 + embedding retriever to a prompt-cache simulator with TTLs and lookback, a memory store with path normalization and quotas, and a retrieval scorecard.
---

These problems are **hard**. Each one is a precise model of something production agents do (pack a
context under a budget, retrieve with two signals, predict cache usage, keep a safe memory store, measure
retrieval quality), and each has edge cases the hidden tests probe. Several need ideas from earlier
modules: dynamic programming, careful floating-point tie-breaking, path handling.

## Warm-up

:::quiz
A conversation's requests share the prefix `tools, system, m1, m2`. Request 3 inserts a new message
between `m1` and `m2`. With automatic caching, which part of request 3 can be read from the cache?

- [ ] Everything except the new message
- [ ] Nothing, because the request changed
- [x] At most `tools, system, m1`, and only if an earlier request had a breakpoint there
- [ ] `tools` and `system` only, because messages are never cached

Caching is a prefix match, and reads land only where an earlier request wrote an entry. With automatic
caching the earlier entries ended at `m2` and later, which no longer match, so unless a breakpoint sat at
`m1` (or `system`), nothing is read.
:::

:::quiz
What does this print?

```cpp
double a = 1.0 / 61, b = 1.0 / 62, c = 1.0 / 63;
std::cout << ((a + b) + c == (a + c) + b) << ' ' << (a + b == b + a);
```

- [ ] `1 1`
- [ ] `0 0`
- [x] It may print `0 1` or `1 1`: regrouping can change the last bit, swapping two operands can't
- [ ] It doesn't compile

IEEE addition is commutative but not associative. That's why the RRF exercise fixes the order in which
contributions are added: equal rank sets must produce bit-identical sums for the tie-break to work.
:::

## Problems

:::exercise Context packer {hard}
Choose which messages to keep so a transcript fits a token budget while keeping **as many messages as
possible**.

**Input:** a line `B` (the budget, at most 20000), then a `system T` line, then up to 200 message lines
`ROLE T` or `ROLE T pinned`, where `ROLE` is `user`, `assistant`, `assistant+tool` (an assistant message
with tool calls) or `tool_result`. Messages are numbered from 1 (the system prompt isn't).

**Rules:**

- An `assistant+tool` message immediately followed by a `tool_result` message forms one **unit** that is
  kept or dropped as a whole; every other message is a unit by itself.
- The system prompt, every unit containing a `pinned` message, and the **last** unit are always kept.
- Keep a set of units whose total tokens (system included) is at most `B` and whose number of
  **messages** is as large as possible. Among the selections with that maximum, prefer newer units:
  compare selections from the newest unit backwards; at the first unit where two selections differ, the
  one that keeps it wins.

**Output:** `kept: I I ...` (message numbers in increasing order), `messages: K of N`, `tokens: T of B`; or
`impossible: needs X` if the mandatory content alone exceeds `B` (`X` is its total).

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    long long budget;
    std::cin >> budget;
    std::cout << "kept:\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Message {
    std::string role;
    long long tokens = 0;
    bool pinned = false;
};

struct Unit {
    std::vector<int> messages;   // message numbers
    long long tokens = 0;
    bool mandatory = false;
};

int main() {
    long long budget;
    std::cin >> budget;
    std::string line;
    std::getline(std::cin, line);
    long long system = 0;
    std::vector<Message> msgs;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        Message m;
        std::string flag;
        if (!(in >> m.role >> m.tokens)) continue;
        if (in >> flag) m.pinned = flag == "pinned";
        if (m.role == "system") system = m.tokens;
        else msgs.push_back(m);
    }
    const int n = static_cast<int>(msgs.size());

    std::vector<Unit> units;
    for (int i = 0; i < n; ++i) {
        Unit u;
        u.messages.push_back(i + 1);
        u.tokens = msgs[i].tokens;
        u.mandatory = msgs[i].pinned;
        if (msgs[i].role == "assistant+tool" && i + 1 < n && msgs[i + 1].role == "tool_result") {
            ++i;
            u.messages.push_back(i + 1);
            u.tokens += msgs[i].tokens;
            u.mandatory = u.mandatory || msgs[i].pinned;
        }
        units.push_back(u);
    }
    if (!units.empty()) units.back().mandatory = true;

    long long mandatory = system;
    std::vector<int> optional;   // indices into units, oldest first
    for (int u = 0; u < static_cast<int>(units.size()); ++u) {
        if (units[u].mandatory) mandatory += units[u].tokens;
        else optional.push_back(u);
    }
    if (mandatory > budget) {
        std::cout << "impossible: needs " << mandatory << '\n';
        return 0;
    }
    const int cap = static_cast<int>(budget - mandatory);
    const int k = static_cast<int>(optional.size());
    // pre[j][c]: the most messages keepable from the j oldest optional units within capacity c
    std::vector<int> pre(static_cast<std::size_t>(k + 1) * (cap + 1), 0);
    auto at = [&](int j, int c) -> int& { return pre[static_cast<std::size_t>(j) * (cap + 1) + c]; };
    for (int j = 1; j <= k; ++j) {
        const Unit& u = units[optional[j - 1]];
        int w = static_cast<int>(std::min<long long>(u.tokens, cap + 1));
        int v = static_cast<int>(u.messages.size());
        for (int c = 0; c <= cap; ++c) {
            at(j, c) = at(j - 1, c);
            if (w <= c) at(j, c) = std::max(at(j, c), at(j - 1, c - w) + v);
        }
    }
    // reconstruct, deciding from the newest optional unit backwards and keeping a unit whenever possible
    std::vector<bool> keep(units.size(), false);
    for (int u = 0; u < static_cast<int>(units.size()); ++u) keep[u] = units[u].mandatory;
    int c = cap, target = at(k, cap);
    for (int j = k; j >= 1; --j) {
        const Unit& u = units[optional[j - 1]];
        int v = static_cast<int>(u.messages.size());
        if (u.tokens <= c && at(j - 1, c - static_cast<int>(u.tokens)) + v == target) {
            keep[optional[j - 1]] = true;
            c -= static_cast<int>(u.tokens);
            target -= v;
        }
    }
    long long tokens = system;
    int kept = 0;
    std::cout << "kept:";
    for (int u = 0; u < static_cast<int>(units.size()); ++u) {
        if (!keep[u]) continue;
        tokens += units[u].tokens;
        for (int m : units[u].messages) {
            std::cout << ' ' << m;
            ++kept;
        }
    }
    std::cout << "\nmessages: " << kept << " of " << n << "\ntokens: " << tokens << " of " << budget << '\n';
}
```

```hint
After setting the mandatory units aside, this is a 0/1 knapsack: weight = tokens, value = number of
messages, capacity = what's left of the budget. Budget and message count are small enough for an
`O(units * capacity)` table.
```

```hint
The tie-break ("prefer newer units") comes from the reconstruction order. Build the table over the
optional units from oldest to newest, then decide from the **newest** backwards: keep a unit if keeping
it still allows the optimal total, i.e. `best(older units, c - w) + v == remaining target`.
```

```hint
An `assistant+tool` message counts as two messages together with its `tool_result`, so a pair can be
worth more than a single message of the same size.
```

```stdin
1000
system 200
user 100
assistant+tool 50
tool_result 400
assistant 80
user 120
assistant+tool 30
tool_result 300
user 60
```

```expected
kept: 1 4 5 6 7 8
messages: 6 of 8
tokens: 890 of 1000
```

```stdin
500
system 100
user 300 pinned
assistant 50
user 200
```

```expected
impossible: needs 600
```

```stdin
600
system 100
user 50
assistant 50
user 50
assistant 50
user 100
assistant+tool 100
tool_result 100
user 50
```

```expected hidden
kept: 2 3 4 5 6 7 8
messages: 7 of 8
tokens: 600 of 600
```

```stdin
300
system 100
user 60
assistant 60
user 60
assistant 60
user 60
```

```expected hidden
kept: 3 4 5
messages: 3 of 5
tokens: 280 of 300
```

```stdin
100
system 10
assistant+tool 20
user 5
tool_result 30
user 40
```

```expected hidden
kept: 2 3 4
messages: 3 of 4
tokens: 85 of 100
```

```stdin
50
system 60
user 1
```

```expected hidden
impossible: needs 61
```
:::

:::exercise Hybrid retriever {hard}
Build a hybrid retriever: BM25 over the text, cosine similarity over given embeddings, fused with
reciprocal rank fusion.

**Input:** a line `stopwords W W ...`, then document lines `doc ID | TEXT | V1 V2 ...`, then query lines
`query K | TEXT | V1 V2 ...` (all vectors have the same dimension).

**Pipeline** for each query:

1. **Terms:** lowercase, maximal runs of ASCII letters and digits, stop words removed (for documents and
   queries alike; a document's length is its number of remaining terms).
2. **BM25 list:** BM25 with `k1 = 1.2`, `b = 0.75` and `IDF = ln((N - n + 0.5) / (n + 0.5) + 1)` over the
   distinct query terms; documents with a score above 0, sorted by score (highest first), then id.
3. **Vector list:** cosine similarity (0 if a vector is all zeros); documents with a similarity above 0,
   sorted by similarity (highest first), then id.
4. **Fusion:** `RRF(d) = sum of 1 / (60 + rank)` over the lists containing `d`, adding contributions in
   increasing rank order; sorted by RRF score (highest first), then id.

**Output:** for each query, `query N:` then up to `K` lines `  ID rrf=S bm25=R1 vector=R2` (the score with 6
digits after the decimal point, `R1`/`R2` being the ranks in each list as `#R`, or `-`), or
`  (no results)`.

```cpp starter
#include <iostream>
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
#include <sstream>
#include <string>
#include <utility>
#include <vector>

std::set<std::string> stopwords;

std::vector<std::string> terms(const std::string& text) {
    std::vector<std::string> out;
    std::string cur;
    for (char ch : text + " ") {
        unsigned char c = static_cast<unsigned char>(ch);
        if (c < 128 && std::isalnum(c)) cur += static_cast<char>(std::tolower(c));
        else if (!cur.empty()) {
            if (!stopwords.count(cur)) out.push_back(cur);
            cur.clear();
        }
    }
    return out;
}

std::vector<double> vec(const std::string& s) {
    std::istringstream in(s);
    std::vector<double> v;
    double x;
    while (in >> x) v.push_back(x);
    return v;
}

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

// splits "A | B | C" into its three trimmed parts
std::vector<std::string> parts(const std::string& s) {
    std::vector<std::string> out{""};
    for (char c : s) {
        if (c == '|') out.emplace_back();
        else out.back() += c;
    }
    for (auto& p : out) {
        auto b = p.find_first_not_of(' ');
        p = b == std::string::npos ? "" : p.substr(b, p.find_last_not_of(' ') - b + 1);
    }
    return out;
}

struct Doc {
    std::string id;
    std::map<std::string, int> tf;
    double length = 0;
    std::vector<double> v;
};

using Ranked = std::vector<std::pair<std::string, double>>;

void sortRanked(Ranked& r) {
    std::sort(r.begin(), r.end(), [](const auto& a, const auto& b) {
        if (a.second != b.second) return a.second > b.second;
        return a.first < b.first;
    });
}

int main() {
    std::vector<Doc> docs;
    std::map<std::string, int> df;
    std::vector<std::string> queries;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.rfind("stopwords", 0) == 0) {
            std::istringstream in(line.substr(9));
            std::string w;
            while (in >> w) stopwords.insert(w);
        } else if (line.rfind("doc ", 0) == 0) {
            auto p = parts(line.substr(4));
            Doc d;
            d.id = p[0];
            auto t = terms(p.size() > 1 ? p[1] : "");
            for (const auto& w : t) ++d.tf[w];
            d.length = static_cast<double>(t.size());
            d.v = vec(p.size() > 2 ? p[2] : "");
            for (const auto& [w, c] : d.tf) ++df[w];
            docs.push_back(d);
        } else if (line.rfind("query ", 0) == 0) {
            queries.push_back(line.substr(6));
        }
    }
    double avgdl = 0;
    for (const auto& d : docs) avgdl += d.length;
    if (!docs.empty()) avgdl /= static_cast<double>(docs.size());
    const double n = static_cast<double>(docs.size());

    for (std::size_t qi = 0; qi < queries.size(); ++qi) {
        auto p = parts(queries[qi]);
        std::size_t k = static_cast<std::size_t>(std::stoul(p[0]));
        auto qt = terms(p.size() > 1 ? p[1] : "");
        std::set<std::string> distinct(qt.begin(), qt.end());
        auto qv = vec(p.size() > 2 ? p[2] : "");

        Ranked bm25, vector;
        for (const auto& d : docs) {
            double s = 0;
            for (const auto& q : distinct) {
                auto it = d.tf.find(q);
                if (it == d.tf.end()) continue;
                double nq = df[q], f = it->second;
                s += std::log((n - nq + 0.5) / (nq + 0.5) + 1) * f * 2.2 / (f + 1.2 * (0.25 + 0.75 * d.length / avgdl));
            }
            if (s > 0) bm25.emplace_back(d.id, s);
            double c = cosine(qv, d.v);
            if (c > 0) vector.emplace_back(d.id, c);
        }
        sortRanked(bm25);
        sortRanked(vector);
        std::map<std::string, std::pair<int, int>> ranks;   // id -> (bm25 rank, vector rank), 0 = absent
        for (std::size_t i = 0; i < bm25.size(); ++i) ranks[bm25[i].first].first = static_cast<int>(i + 1);
        for (std::size_t i = 0; i < vector.size(); ++i) ranks[vector[i].first].second = static_cast<int>(i + 1);
        Ranked fused;
        for (const auto& [id, r] : ranks) {
            std::vector<int> rs;
            if (r.first) rs.push_back(r.first);
            if (r.second) rs.push_back(r.second);
            std::sort(rs.begin(), rs.end());
            double s = 0;
            for (int x : rs) s += 1.0 / (60 + x);
            fused.emplace_back(id, s);
        }
        sortRanked(fused);
        std::cout << "query " << qi + 1 << ":\n";
        if (fused.empty()) std::cout << "  (no results)\n";
        for (std::size_t i = 0; i < fused.size() && i < k; ++i) {
            const auto& r = ranks[fused[i].first];
            std::cout << "  " << fused[i].first << " rrf=" << std::fixed << std::setprecision(6) << fused[i].second
                      << " bm25=" << (r.first ? "#" + std::to_string(r.first) : "-")
                      << " vector=" << (r.second ? "#" + std::to_string(r.second) : "-") << '\n';
        }
    }
}
```

```hint
Keep three independent pieces: a BM25 scorer, a cosine scorer, and a fusion step that only sees the two
**ranked id lists**. Fusion never looks at the raw scores.
```

```hint
Remove stop words during tokenization, so document lengths, document frequencies and query terms all
agree on what a term is.
```

```hint
Both lists exclude non-positive scores, so a document can be missing from one list, from both (then it
isn't a result at all), or present in both.
```

```stdin
stopwords the a an is of to for
doc refunds | Refunds are issued within five business days of the request. | 0.9 0.1 0.0
doc shipping | Shipping is free for orders over 50 EUR. | 0.1 0.9 0.2
doc errors | Error E1042 means the payment provider timed out. | 0.2 0.1 0.9
doc returns | To return an item, request a return label and a refund. | 0.7 0.3 0.1
query 3 | how do I get a refund | 0.85 0.2 0.05
query 2 | E1042 | 0.1 0.2 0.3
query 5 | the of a | 0 0 0
```

```expected
query 1:
  returns rrf=0.032522 bm25=#1 vector=#2
  refunds rrf=0.016393 bm25=- vector=#1
  shipping rrf=0.015873 bm25=- vector=#3
query 2:
  errors rrf=0.032787 bm25=#1 vector=#1
  shipping rrf=0.016129 bm25=- vector=#2
query 3:
  (no results)
```

```stdin
stopwords
doc a | alpha beta | 1 0
doc b | beta gamma | 0 1
doc c | gamma delta | -1 0
query 3 | beta | 1 1
query 2 | delta | 0 -1
```

```expected
query 1:
  a rrf=0.032787 bm25=#1 vector=#1
  b rrf=0.032258 bm25=#2 vector=#2
query 2:
  c rrf=0.016393 bm25=#1 vector=-
```

```stdin
stopwords x
doc d1 | cat cat cat | 0.5 0.5
doc d2 | cat dog | 0.5 0.5
doc d3 | dog | 0.5 0.5
doc d4 | x x x | 0 0
query 4 | cat dog | 1 1
query 1 | fish | -1 -1
```

```expected hidden
query 1:
  d1 rrf=0.032522 bm25=#2 vector=#1
  d2 rrf=0.032522 bm25=#1 vector=#2
  d3 rrf=0.031746 bm25=#3 vector=#3
query 2:
  (no results)
```
:::

:::exercise Prompt cache simulator {hard}
Predict the `usage` of a sequence of requests with explicit cache breakpoints, TTLs and the lookback
window, using this model of prompt caching:

- A request is a list of blocks; a block may carry a breakpoint, written ` [cache]` (5-minute TTL) or
  ` [cache 1h]` (60-minute TTL) at the end of its line.
- A request with more than 4 breakpoints, or with a 1h breakpoint **after** a 5m one, is rejected:
  `request N (t=T): error: too many breakpoints` / `error: 1h after 5m` (checked in that order). A
  rejected request changes nothing and costs nothing.
- **Expiry:** before each request, entries with `t - lastUsed >= ttl` are removed.
- **Read:** for each breakpoint at block `p` (0-based), look for an entry at positions `p, p-1, ...,
  p-20` (not below 0); the first (largest) position whose prefix (the texts of blocks `0..q`) has an
  entry is that breakpoint's candidate. The read point `q*` is the largest candidate over all breakpoints;
  `cache_read` is the token total of blocks `0..q*`, and that entry's `lastUsed` becomes `t`.
- **Write:** then, for each breakpoint `p > q*` in order whose prefix has at least `MIN` tokens: store an
  entry at `p` with the breakpoint's TTL and `lastUsed = t`, and count the tokens of blocks after the
  previous written position (or after `q*`) up to `p` as written at that breakpoint's TTL.
- `input = total - cache_read - write_5m - write_1h`.

Costs, in hundredths of a base input token: reads `10`, 5-minute writes `125`, 1-hour writes `200`,
uncached input `100` per token.

**Input:** a line `MIN`, then requests: a line `request T` (minutes) followed by block lines `TOKENS TEXT`.
**Output:** per request, `request N (t=T): input=I read=R write_5m=A write_1h=B` (or the error line); at
the end, `cost: C vs U uncached`, both in tokens with 2 digits after the decimal point (`U` counts the
accepted requests only).

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    long long minTokens;
    std::cin >> minTokens;
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
    }
    std::cout << "cost: 0.00 vs 0.00 uncached\n";
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Block {
    std::string text;
    long long tokens = 0;
    long long ttl = 0;   // 0 = no breakpoint, else 5 or 60
};
struct Request {
    long long t = 0;
    std::vector<Block> blocks;
};
struct Entry {
    long long ttl = 0, lastUsed = 0;
};

std::string fmt(long long hundredths) {
    std::ostringstream s;
    s << hundredths / 100 << '.' << std::setw(2) << std::setfill('0') << hundredths % 100;
    return s.str();
}

int main() {
    long long minTokens;
    std::cin >> minTokens;
    std::string line;
    std::getline(std::cin, line);
    std::vector<Request> reqs;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        if (line.rfind("request ", 0) == 0) {
            reqs.emplace_back();
            reqs.back().t = std::stoll(line.substr(8));
            continue;
        }
        if (reqs.empty()) continue;
        Block b;
        for (const auto& [marker, ttl] : {std::pair<std::string, long long>{" [cache 1h]", 60}, {" [cache]", 5}}) {
            if (line.size() >= marker.size() && line.compare(line.size() - marker.size(), marker.size(), marker) == 0) {
                line.erase(line.size() - marker.size());
                b.ttl = ttl;
                break;
            }
        }
        auto space = line.find(' ');
        b.tokens = std::stoll(line.substr(0, space));
        b.text = space == std::string::npos ? "" : line.substr(space + 1);
        reqs.back().blocks.push_back(b);
    }

    std::map<std::vector<std::string>, Entry> cache;   // prefix texts -> entry
    long long cost = 0, uncached = 0;
    for (std::size_t n = 0; n < reqs.size(); ++n) {
        const Request& r = reqs[n];
        std::cout << "request " << n + 1 << " (t=" << r.t << "): ";
        std::vector<int> bps;
        bool saw5m = false, order = true;
        for (int i = 0; i < static_cast<int>(r.blocks.size()); ++i) {
            if (!r.blocks[i].ttl) continue;
            bps.push_back(i);
            if (r.blocks[i].ttl == 5) saw5m = true;
            else if (saw5m) order = false;
        }
        if (bps.size() > 4) { std::cout << "error: too many breakpoints\n"; continue; }
        if (!order) { std::cout << "error: 1h after 5m\n"; continue; }

        for (auto it = cache.begin(); it != cache.end();)
            it = r.t - it->second.lastUsed >= it->second.ttl ? cache.erase(it) : std::next(it);

        std::vector<long long> prefix(r.blocks.size());
        std::vector<std::vector<std::string>> keys(r.blocks.size());
        long long total = 0;
        std::vector<std::string> texts;
        for (std::size_t i = 0; i < r.blocks.size(); ++i) {
            total += r.blocks[i].tokens;
            prefix[i] = total;
            texts.push_back(r.blocks[i].text);
            keys[i] = texts;
        }
        uncached += total;

        int readPoint = -1;
        for (int p : bps)
            for (int q = p; q >= 0 && q >= p - 20; --q)
                if (cache.count(keys[q])) {
                    readPoint = std::max(readPoint, q);
                    break;
                }
        long long read = readPoint >= 0 ? prefix[readPoint] : 0, w5 = 0, w60 = 0;
        if (readPoint >= 0) cache[keys[readPoint]].lastUsed = r.t;
        int prev = readPoint;
        for (int p : bps) {
            if (p <= readPoint || prefix[p] < minTokens) continue;
            long long seg = prefix[p] - (prev >= 0 ? prefix[prev] : 0);
            (r.blocks[p].ttl == 60 ? w60 : w5) += seg;
            cache[keys[p]] = {r.blocks[p].ttl, r.t};
            prev = p;
        }
        long long input = total - read - w5 - w60;
        cost += 10 * read + 125 * w5 + 200 * w60 + 100 * input;
        std::cout << "input=" << input << " read=" << read << " write_5m=" << w5 << " write_1h=" << w60 << '\n';
    }
    std::cout << "cost: " << fmt(cost) << " vs " << fmt(uncached * 100) << " uncached\n";
}
```

```hint
Key the cache by the **vector of block texts** up to the entry's position: `std::map<std::vector<std::string>, Entry>`
works because vectors compare lexicographically.
```

```hint
Do the steps in a strict order for each request: validate, expire, read (finding the single best read
point and refreshing it), then write. Writes start counting from the read point, so tokens already read
are never written again.
```

```hint
A breakpoint whose prefix is below `MIN` writes nothing; the tokens before it are then counted by the next
breakpoint that does write (or stay uncached input).
```

```stdin
1000
request 0
2000 [tools]
3000 [system] instructions [cache 1h]
100 [user] task
50 [assistant] reply [cache]
request 3
2000 [tools]
3000 [system] instructions [cache 1h]
100 [user] task
50 [assistant] reply
70 [user] follow-up [cache]
request 30
2000 [tools]
3000 [system] instructions [cache 1h]
100 [user] different task [cache]
```

```expected
request 1 (t=0): input=0 read=0 write_5m=150 write_1h=5000
request 2 (t=3): input=0 read=5150 write_5m=70 write_1h=0
request 3 (t=30): input=0 read=5000 write_5m=100 write_1h=0
cost: 11415.00 vs 15470.00 uncached
```

```stdin
500
request 0
600 a [cache]
10 b [cache 1h]
request 1
1 x [cache]
1 x [cache]
1 x [cache]
1 x [cache]
1 x [cache]
request 2
600 a
10 b [cache]
```

```expected
request 1 (t=0): error: 1h after 5m
request 2 (t=1): error: too many breakpoints
request 3 (t=2): input=0 read=0 write_5m=610 write_1h=0
cost: 762.50 vs 610.00 uncached
```

```stdin
100
request 0
50 s1 [cache]
60 s2 [cache]
request 4
50 s1
60 s2
5 m1
5 m2
5 m3
5 m4
5 m5
5 m6
5 m7
5 m8
5 m9
5 m10
5 m11
5 m12
5 m13
5 m14
5 m15
5 m16
5 m17
5 m18
5 m19
5 m20 [cache]
request 9
50 s1
60 s2 [cache]
request 14
50 s1
60 s2 [cache]
```

```expected hidden
request 1 (t=0): input=0 read=0 write_5m=110 write_1h=0
request 2 (t=4): input=0 read=110 write_5m=100 write_1h=0
request 3 (t=9): input=0 read=0 write_5m=110 write_1h=0
request 4 (t=14): input=0 read=0 write_5m=110 write_1h=0
cost: 548.50 vs 540.00 uncached
```

```stdin
10
request 0
20 only [cache 1h]
request 59
20 only [cache 1h]
request 119
20 only [cache 1h]
request 120
20 only
```

```expected hidden
request 1 (t=0): input=0 read=0 write_5m=0 write_1h=20
request 2 (t=59): input=0 read=20 write_5m=0 write_1h=0
request 3 (t=119): input=0 read=0 write_5m=0 write_1h=20
request 4 (t=120): input=20 read=0 write_5m=0 write_1h=0
cost: 102.00 vs 80.00 uncached
```
:::

:::exercise Safe memory store {hard}
Implement a memory-tool backend that normalizes paths, enforces a storage quota and supports
directories. Commands use `|` as separator; `\n` inside an argument is a newline.

**Paths:** a path must start with `/`. Normalize it: split at `/`, drop empty and `.` segments, and let
`..` remove the previous segment. If a `..` has nothing to remove, or the result isn't `/memories` or
inside it, print `error: path outside /memories: ORIGINAL`. All output uses the **normalized** path.
A path is a **directory** if it is `/memories` or some file lies under it; files implicitly create their
parent directories.

| Command | Effect and output |
| --- | --- |
| `view|PATH` | file: its lines as `%6d: line`; directory: `directory PATH` then its **immediate** children sorted by name, `- NAME/` for subdirectories and `- NAME (N bytes)` for files |
| `view|PATH|A|B` | lines `A` to `B` of a file (1-based, inclusive; `B = -1` means to the end); `error: invalid range` unless `1 <= A <= B' <= lines`, where `B'` is the effective end |
| `create|PATH|TEXT` | `created PATH`; `error: PATH is a directory` |
| `str_replace|PATH|OLD|NEW` | `edited PATH`; `error: OLD not found in PATH`; `error: OLD appears K times in PATH` |
| `delete|PATH` | file: `deleted PATH`; directory: `deleted PATH (N files)`; `error: cannot delete /memories` |
| `rename|OLD|NEW` | `renamed OLD to NEW`; works for files and directories (moving everything under it); `error: NEW already exists` if `NEW` is an existing file or directory; `error: cannot move a directory into itself` |

Missing paths give `error: no such file or directory PATH` (for `str_replace`, a directory also counts as
missing). The **quota** (first input line) limits the total bytes of all files: a `create` or
`str_replace` that would exceed it prints `error: quota exceeded (U/Q bytes)` with the usage it would
have caused, and changes nothing. Errors are checked in this order: path validity (all path
arguments), then existence and type, then quota.

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::string line;
    std::getline(std::cin, line);
    std::map<std::string, std::string> files;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <cstdio>
#include <iostream>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>

std::vector<std::string> split(const std::string& s, char sep) {
    std::vector<std::string> out{""};
    for (char c : s) {
        if (c == sep) out.emplace_back();
        else out.back() += c;
    }
    return out;
}

std::string unescape(const std::string& s) {
    std::string out;
    for (std::size_t i = 0; i < s.size(); ++i) {
        if (s[i] == '\\' && i + 1 < s.size() && s[i + 1] == 'n') {
            out += '\n';
            ++i;
        } else out += s[i];
    }
    return out;
}

std::optional<std::string> normalize(const std::string& p) {
    if (p.empty() || p[0] != '/') return std::nullopt;
    std::vector<std::string> stack;
    for (const auto& seg : split(p, '/')) {
        if (seg.empty() || seg == ".") continue;
        if (seg == "..") {
            if (stack.empty()) return std::nullopt;
            stack.pop_back();
        } else stack.push_back(seg);
    }
    if (stack.empty() || stack[0] != "memories") return std::nullopt;
    std::string out;
    for (const auto& s : stack) out += "/" + s;
    return out;
}

class Store {
public:
    explicit Store(long long quota) : quota_(quota) {}

    bool isFile(const std::string& p) const { return files_.count(p) > 0; }
    bool isDir(const std::string& p) const {
        if (p == "/memories") return true;
        auto it = files_.lower_bound(p + "/");
        return it != files_.end() && it->first.rfind(p + "/", 0) == 0;
    }
    long long used() const {
        long long u = 0;
        for (const auto& [p, c] : files_) u += static_cast<long long>(c.size());
        return u;
    }
    std::vector<std::string> under(const std::string& dir) const {
        std::vector<std::string> out;
        for (const auto& [p, c] : files_)
            if (p.rfind(dir + "/", 0) == 0) out.push_back(p);
        return out;
    }

    void view(const std::string& p, const std::vector<std::string>& range) const {
        if (isFile(p)) {
            auto lines = split(files_.at(p), '\n');
            long long n = static_cast<long long>(lines.size()), a = 1, b = n;
            if (range.size() >= 2) {
                a = std::stoll(range[0]);
                b = std::stoll(range[1]);
                if (b == -1) b = n;
                if (a < 1 || a > b || b > n) { std::cout << "error: invalid range\n"; return; }
            }
            for (long long i = a; i <= b; ++i) {
                char buf[32];
                std::snprintf(buf, sizeof buf, "%6lld: ", i);
                std::cout << buf << lines[static_cast<std::size_t>(i - 1)] << '\n';
            }
            return;
        }
        if (!isDir(p)) { std::cout << "error: no such file or directory " << p << '\n'; return; }
        std::cout << "directory " << p << '\n';
        std::set<std::string> dirs;
        std::map<std::string, std::size_t> direct;
        for (const auto& f : under(p)) {
            std::string rest = f.substr(p.size() + 1);
            auto slash = rest.find('/');
            if (slash == std::string::npos) direct[rest] = files_.at(f).size();
            else dirs.insert(rest.substr(0, slash));
        }
        std::set<std::string> names(dirs);
        for (const auto& [name, size] : direct) names.insert(name);
        for (const auto& name : names) {
            if (dirs.count(name)) std::cout << "- " << name << "/\n";
            else std::cout << "- " << name << " (" << direct[name] << " bytes)\n";
        }
    }

    void create(const std::string& p, const std::string& text) {
        if (isDir(p)) { std::cout << "error: " << p << " is a directory\n"; return; }
        long long after = used() - (isFile(p) ? static_cast<long long>(files_[p].size()) : 0) + static_cast<long long>(text.size());
        if (after > quota_) { std::cout << "error: quota exceeded (" << after << '/' << quota_ << " bytes)\n"; return; }
        files_[p] = text;
        std::cout << "created " << p << '\n';
    }

    void strReplace(const std::string& p, const std::string& from, const std::string& to) {
        if (!isFile(p)) { std::cout << "error: no such file or directory " << p << '\n'; return; }
        std::string& content = files_[p];
        int k = 0;
        if (!from.empty())
            for (std::size_t pos = content.find(from); pos != std::string::npos; pos = content.find(from, pos + from.size())) ++k;
        if (k == 0) { std::cout << "error: " << from << " not found in " << p << '\n'; return; }
        if (k > 1) { std::cout << "error: " << from << " appears " << k << " times in " << p << '\n'; return; }
        long long after = used() - static_cast<long long>(from.size()) + static_cast<long long>(to.size());
        if (after > quota_) { std::cout << "error: quota exceeded (" << after << '/' << quota_ << " bytes)\n"; return; }
        content.replace(content.find(from), from.size(), to);
        std::cout << "edited " << p << '\n';
    }

    void remove(const std::string& p) {
        if (p == "/memories") { std::cout << "error: cannot delete /memories\n"; return; }
        if (isFile(p)) {
            files_.erase(p);
            std::cout << "deleted " << p << '\n';
            return;
        }
        if (!isDir(p)) { std::cout << "error: no such file or directory " << p << '\n'; return; }
        auto list = under(p);
        for (const auto& f : list) files_.erase(f);
        std::cout << "deleted " << p << " (" << list.size() << " files)\n";
    }

    void rename(const std::string& from, const std::string& to) {
        bool file = isFile(from), dir = !file && isDir(from);
        if (!file && !dir) { std::cout << "error: no such file or directory " << from << '\n'; return; }
        if (isFile(to) || isDir(to)) { std::cout << "error: " << to << " already exists\n"; return; }
        if (dir && (to == from || to.rfind(from + "/", 0) == 0)) {
            std::cout << "error: cannot move a directory into itself\n";
            return;
        }
        if (file) {
            files_[to] = files_[from];
            files_.erase(from);
        } else {
            for (const auto& f : under(from)) {
                files_[to + f.substr(from.size())] = files_[f];
                files_.erase(f);
            }
        }
        std::cout << "renamed " << from << " to " << to << '\n';
    }

private:
    long long quota_;
    std::map<std::string, std::string> files_;
};

int main() {
    std::string line;
    std::getline(std::cin, line);
    Store store(std::stoll(line.substr(line.find(' ') + 1)));
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        auto a = split(line, '|');
        for (auto& x : a) x = unescape(x);
        const std::string& cmd = a[0];
        std::size_t pathCount = cmd == "rename" ? 2 : 1;
        std::vector<std::string> paths;
        bool ok = true;
        for (std::size_t i = 1; i <= pathCount && ok; ++i) {
            auto norm = normalize(i < a.size() ? a[i] : "");
            if (!norm) {
                std::cout << "error: path outside /memories: " << (i < a.size() ? a[i] : "") << '\n';
                ok = false;
            } else paths.push_back(*norm);
        }
        if (!ok) continue;
        auto arg = [&](std::size_t i) { return i < a.size() ? a[i] : std::string(); };
        if (cmd == "view") store.view(paths[0], std::vector<std::string>(a.begin() + std::min<std::ptrdiff_t>(2, static_cast<std::ptrdiff_t>(a.size())), a.end()));
        else if (cmd == "create") store.create(paths[0], arg(2));
        else if (cmd == "str_replace") store.strReplace(paths[0], arg(2), arg(3));
        else if (cmd == "delete") store.remove(paths[0]);
        else if (cmd == "rename") store.rename(paths[0], paths[1]);
    }
}
```

```hint
Normalize with a stack of segments: push names, pop on `..` (failing if the stack is empty), ignore `.`
and empty segments. Only then check that the first segment is `memories`.
```

```hint
Store only files, in a `std::map` from normalized path to content. A directory exists if any key starts
with `DIR/`; its immediate children are the next path segment of those keys.
```

```hint
For the quota, compute the usage the operation **would** produce (current total, minus the bytes it
removes, plus the bytes it adds) and refuse before changing anything.
```

```stdin
quota 100
view|/memories
create|/memories/notes/./prefs.md|units: metric\nlang: de
create|/memories/notes/../todo.md|buy milk
view|/memories
view|/memories/notes
view|/memories/notes/prefs.md|2|-1
create|/memories/../../etc/passwd|x
create|memories/x|x
```

```expected
directory /memories
created /memories/notes/prefs.md
created /memories/todo.md
directory /memories
- notes/
- todo.md (8 bytes)
directory /memories/notes
- prefs.md (22 bytes)
     2: lang: de
error: path outside /memories: /memories/../../etc/passwd
error: path outside /memories: memories/x
```

```stdin
quota 30
create|/memories/a.txt|0123456789
create|/memories/b.txt|0123456789
create|/memories/c.txt|01234567890
create|/memories/a.txt|01234567890123456789
str_replace|/memories/b.txt|0|xx
str_replace|/memories/b.txt|89|abcdefghijk
str_replace|/memories/b.txt|zz|y
str_replace|/memories/b.txt|89|!
view|/memories/b.txt
```

```expected
created /memories/a.txt
created /memories/b.txt
error: quota exceeded (31/30 bytes)
created /memories/a.txt
error: quota exceeded (31/30 bytes)
error: quota exceeded (39/30 bytes)
error: zz not found in /memories/b.txt
edited /memories/b.txt
     1: 01234567!
```

```stdin
quota 1000
create|/memories/p/q/r.md|deep
create|/memories/p/s.md|shallow
rename|/memories/p|/memories/p/inner
rename|/memories/p|/memories/z
view|/memories
view|/memories/z
rename|/memories/z/s.md|/memories/z/q
create|/memories/z|file?
delete|/memories/z/q
view|/memories/z/q/r.md
delete|/memories
delete|/memories/nothing
view|/memories/z/s.md|1|2
view|/memories/z/s.md|0|1
view|/memories/z/s.md|1|1
str_replace|/memories/z|a|b
rename|/memories/z/s.md|/memories/../s.md
```

```expected hidden
created /memories/p/q/r.md
created /memories/p/s.md
error: cannot move a directory into itself
renamed /memories/p to /memories/z
directory /memories
- z/
directory /memories/z
- q/
- s.md (7 bytes)
error: /memories/z/q already exists
error: /memories/z is a directory
deleted /memories/z/q (1 files)
error: no such file or directory /memories/z/q/r.md
error: cannot delete /memories
error: no such file or directory /memories/nothing
error: invalid range
error: invalid range
     1: shallow
error: no such file or directory /memories/z
error: path outside /memories: /memories/../s.md
```
:::

:::exercise Retrieval scorecard {hard}
Before tuning prompts, measure retrieval. Compute standard metrics for several retrieval systems against
relevance judgments.

**Input:** a line `K`, then lines `qrel QID DOC GRADE` (document `DOC` is relevant to query `QID` with
grade `GRADE >= 1`), and lines `run SYSTEM QID DOC DOC ...` (the system's ranking for that query, best
first). The **queries** are the ids that have at least one `qrel`; a system with no run for a query has an
empty ranking for it. In a ranking, a repeated document is removed (only its first occurrence counts).

**Metrics** per query, using the top `K` documents of the ranking:

- `recall@K` = relevant documents in the top `K` / all relevant documents of the query
- `RR@K` = `1 / rank` of the first relevant document in the top `K`, or 0
- `nDCG@K` = `DCG / IDCG`, with `DCG = sum over positions i = 1..K of (2^g - 1) / log2(i + 1)`, `g` the
  grade of the document at position `i` (0 if not relevant), and `IDCG` the same sum for the best
  possible ranking (all relevant documents sorted by grade, highest first)

**Output:** for each system, the mean of each metric over all queries (0 if there are no queries), as
`SYSTEM: recall@K=R mrr@K=M ndcg@K=N` (4 digits after the decimal point), with systems sorted by nDCG
(highest first), then mean recall (highest first), then name. Then `best: SYSTEM`. Systems are the names
that appear in `run` lines; if there are none, print only `no systems`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int k;
    std::cin >> k;
    std::cout << "no systems\n";
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <iomanip>
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <tuple>
#include <vector>

int main() {
    std::size_t k;
    std::cin >> k;
    std::string line;
    std::getline(std::cin, line);
    std::map<std::string, std::map<std::string, int>> qrels;                   // query -> doc -> grade
    std::map<std::string, std::map<std::string, std::vector<std::string>>> runs;   // system -> query -> ranking
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "qrel") {
            std::string q, d;
            int g;
            in >> q >> d >> g;
            qrels[q][d] = g;
        } else if (kind == "run") {
            std::string sys, q, d;
            in >> sys >> q;
            auto& ranking = runs[sys][q];
            std::set<std::string> seen(ranking.begin(), ranking.end());
            while (in >> d)
                if (seen.insert(d).second) ranking.push_back(d);
        }
    }
    if (runs.empty()) {
        std::cout << "no systems\n";
        return 0;
    }
    struct Score {
        std::string name;
        double recall, mrr, ndcg;
    };
    std::vector<Score> scores;
    for (const auto& [sys, byQuery] : runs) {
        double recall = 0, mrr = 0, ndcg = 0;
        for (const auto& [q, rel] : qrels) {
            auto it = byQuery.find(q);
            std::vector<std::string> ranking = it == byQuery.end() ? std::vector<std::string>{} : it->second;
            if (ranking.size() > k) ranking.resize(k);
            int found = 0;
            double rr = 0, dcg = 0;
            for (std::size_t i = 0; i < ranking.size(); ++i) {
                auto g = rel.find(ranking[i]);
                if (g == rel.end()) continue;
                ++found;
                if (rr == 0) rr = 1.0 / static_cast<double>(i + 1);
                dcg += (std::pow(2.0, g->second) - 1) / std::log2(static_cast<double>(i + 2));
            }
            std::vector<int> grades;
            for (const auto& [d, g] : rel) grades.push_back(g);
            std::sort(grades.rbegin(), grades.rend());
            double idcg = 0;
            for (std::size_t i = 0; i < grades.size() && i < k; ++i)
                idcg += (std::pow(2.0, grades[i]) - 1) / std::log2(static_cast<double>(i + 2));
            recall += static_cast<double>(found) / static_cast<double>(rel.size());
            mrr += rr;
            ndcg += idcg > 0 ? dcg / idcg : 0;
        }
        double nq = static_cast<double>(qrels.size());
        if (nq > 0) {
            recall /= nq;
            mrr /= nq;
            ndcg /= nq;
        }
        scores.push_back({sys, recall, mrr, ndcg});
    }
    std::sort(scores.begin(), scores.end(), [](const Score& a, const Score& b) {
        if (a.ndcg != b.ndcg) return a.ndcg > b.ndcg;
        if (a.recall != b.recall) return a.recall > b.recall;
        return a.name < b.name;
    });
    std::cout << std::fixed << std::setprecision(4);
    for (const auto& s : scores)
        std::cout << s.name << ": recall@" << k << '=' << s.recall << " mrr@" << k << '=' << s.mrr << " ndcg@" << k << '='
                  << s.ndcg << '\n';
    std::cout << "best: " << scores.front().name << '\n';
}
```

```hint
Store the judgments as `query -> (doc -> grade)` and the runs as `system -> query -> ranking`. Then each
metric is a loop over the queries in the judgments, so a missing run naturally scores 0.
```

```hint
The ideal DCG uses **all** relevant documents of the query (sorted by grade) but still only the first `K`
positions.
```

```hint
Remove duplicate documents from a ranking when you read it, before cutting it to the top `K`.
```

```stdin
3
qrel q1 d1 3
qrel q1 d4 1
qrel q2 d7 2
run bm25 q1 d4 d2 d1
run bm25 q2 d9 d8 d6
run hybrid q1 d1 d4 d3
run hybrid q2 d7 d1 d2
```

```expected
hybrid: recall@3=1.0000 mrr@3=1.0000 ndcg@3=1.0000
bm25: recall@3=0.5000 mrr@3=0.5000 ndcg@3=0.2949
best: hybrid
```

```stdin
2
qrel a x 1
qrel a y 1
qrel a z 1
qrel b w 2
run s1 a x x y
run s2 a z q
run s2 b w
```

```expected
s2: recall@2=0.6667 mrr@2=1.0000 ndcg@2=0.8066
s1: recall@2=0.3333 mrr@2=0.5000 ndcg@2=0.5000
best: s2
```

```stdin
5
qrel q d1 1
run only_other other d1
run dupes q d2 d2 d2 d2 d1
```

```expected hidden
dupes: recall@5=1.0000 mrr@5=0.5000 ndcg@5=0.6309
only_other: recall@5=0.0000 mrr@5=0.0000 ndcg@5=0.0000
best: dupes
```

```stdin
4
run lonely q1 d1
```

```expected hidden
lonely: recall@4=0.0000 mrr@4=0.0000 ndcg@4=0.0000
best: lonely
```

```stdin
1
qrel q1 d1 1
```

```expected hidden
no systems
```
:::
