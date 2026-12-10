---
title: "Challenges: The Final Round"
summary: A final onsite round of four hard problems - sliding-window median, alien dictionary, trapping rain water in 2D and an O(1) LFU cache - each with the follow-up an interviewer would ask next, then how to handle the behavioral questions and talk about your past C++ work.
---

## The round

This is the last round of a loop at a company that pulls hard problems from the whole interview canon.
**Budget: 90 minutes for all four problems**, about 20 minutes each with a few minutes left to discuss the
follow-ups. Treat it like the real thing:

- Before coding, say the approach and its complexity in two sentences, and name the edge cases.
- Code in one pass, then trace one example by hand before you press run.
- When you finish, answer the **Follow-up** below the problem out loud (or in a comment) before reading the
  hints: that is the part of the round where hire / strong-hire decisions are made.

Some inputs offer a `gen` mode that builds a large instance from a seed with splitmix64, to prove the
complexity.

:::exercise Sliding-window median {hard}
For every window of `k` consecutive numbers, report its median. For even `k` the median is the **lower**
middle element (the `k/2`-th smallest, 1-based).

**Input:** either `n k` followed by `n` integers (`|a_i| <= 10^9`), in which case print the `n - k + 1`
medians on one line separated by spaces; or `gen n k seed`, in which case the numbers are
`splitmix64(state) % 1000000000` (see the starter) and you print `sum S` where `S` is the sum of all
medians. `n <= 2 * 10^5`, `1 <= k <= n`.

Required: `O(n log k)`.

**Follow-up:** "The stream is unbounded and `k` is a million: what changes?" (Discuss: memory is still `O(k)`;
an order-statistics tree or a Fenwick tree over compressed values gives `O(log)` per step; if an
approximate median is acceptable, a t-digest or a histogram of buckets uses constant memory.)

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& s) {
    std::uint64_t z = (s += 0x9e3779b97f4a7c15ull);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ull;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebull;
    return z ^ (z >> 31);
}

int main() {
    std::string first;
    std::cin >> first;
    bool gen = first == "gen";
    std::size_t n = gen ? 0 : std::stoul(first), k;
    if (gen) std::cin >> n;
    std::cin >> k;
    std::vector<long long> a(n);
    if (gen) {
        std::uint64_t s;
        std::cin >> s;
        for (auto& x : a) x = static_cast<long long>(splitmix64(s) % 1000000000);
    } else {
        for (auto& x : a) std::cin >> x;
    }
    // TODO: medians. This prints the first element of each window.
    long long sum = 0;
    for (std::size_t i = 0; i + k <= n; ++i) {
        sum += a[i];
        if (!gen) std::cout << (i ? " " : "") << a[i];
    }
    if (gen) std::cout << "sum " << sum;
    std::cout << '\n';
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <iterator>
#include <set>
#include <string>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& s) {
    std::uint64_t z = (s += 0x9e3779b97f4a7c15ull);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ull;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebull;
    return z ^ (z >> 31);
}

// Two multisets: `low` holds the smallest (k+1)/2 elements of the window, `high` the rest.
// The lower median is then the largest element of `low`.
struct WindowMedian {
    std::multiset<long long> low, high;

    void rebalance() {
        while (low.size() > high.size() + 1) {
            high.insert(*std::prev(low.end()));
            low.erase(std::prev(low.end()));
        }
        while (low.size() < high.size()) {
            low.insert(*high.begin());
            high.erase(high.begin());
        }
    }
    void insert(long long x) {
        if (low.empty() || x <= *std::prev(low.end())) low.insert(x);
        else high.insert(x);
        rebalance();
    }
    void erase(long long x) {
        if (x <= *std::prev(low.end())) low.erase(low.find(x));   // find: erase ONE copy
        else high.erase(high.find(x));
        rebalance();
    }
    long long median() const { return *std::prev(low.end()); }
};

int main() {
    std::string first;
    std::cin >> first;
    bool gen = first == "gen";
    std::size_t n = gen ? 0 : std::stoul(first), k;
    if (gen) std::cin >> n;
    std::cin >> k;
    std::vector<long long> a(n);
    if (gen) {
        std::uint64_t s;
        std::cin >> s;
        for (auto& x : a) x = static_cast<long long>(splitmix64(s) % 1000000000);
    } else {
        for (auto& x : a) std::cin >> x;
    }
    WindowMedian w;
    long long sum = 0;
    for (std::size_t i = 0; i < n; ++i) {
        w.insert(a[i]);
        if (i >= k) w.erase(a[i - k]);
        if (i + 1 >= k) {
            long long m = w.median();
            sum += m;
            if (!gen) std::cout << (i + 1 > k ? " " : "") << m;
        }
    }
    if (gen) std::cout << "sum " << sum;
    std::cout << '\n';
}
```

```hint
The two-heap median from the streaming problem, but elements must also **leave**. `std::multiset` supports
erasing an arbitrary element in `O(log k)`, so use two multisets as the "heaps".
```

```hint
`ms.erase(value)` erases **every** copy of the value; erase a single one with `ms.erase(ms.find(value))`.
Decide which half the outgoing element lives in by comparing with the current lower median.
```

```stdin
8 3
1 3 -1 -3 5 3 6 7
```

```expected
1 -1 -1 3 5 6
```

```stdin
6 4
2 2 2 1 1 1
```

```expected hidden
2 1 1
```

```stdin
gen 20 5 42
```

```expected hidden
sum 8142927035
```

```stdin
gen 200000 1000 7
```

```expected hidden
sum 99432192231112
```
:::

:::exercise Alien dictionary {hard}
You are given words sorted in the lexicographic order of an unknown alphabet (a permutation of some
lowercase letters). Recover an order of the letters that appear in the words.

**Input:** `n`, then `n` words (`n <= 10^4`, total length `<= 2 * 10^5`).

**Output:** the letters that appear in the words, in an order consistent with the list. Several orders may
be consistent: print the one where, at every step, the **smallest** (in normal `a`-`z` order) letter that can
come next is chosen. Print `invalid` if no order is consistent, including when a word appears after a
longer word it is a prefix of.

**Follow-up:** "Now tell me whether the order is **unique**, and if not, give two different valid orders."
(Discuss: the order is unique exactly when Kahn's algorithm always has a single ready letter; otherwise
picking the smallest and then the largest ready letter at the first branch gives two different orders.)

```cpp starter
#include <iostream>
#include <set>
#include <string>

int main() {
    int n;
    std::cin >> n;
    std::set<char> letters;
    for (int i = 0; i < n; ++i) {
        std::string w;
        std::cin >> w;
        letters.insert(w.begin(), w.end());
    }
    for (char c : letters) std::cout << c;   // TODO: constraints between adjacent words
    std::cout << '\n';
}
```

```cpp solution
#include <array>
#include <functional>
#include <iostream>
#include <queue>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> words(n);
    for (auto& w : words) std::cin >> w;

    std::array<bool, 26> present{};
    for (const auto& w : words)
        for (char c : w) present[c - 'a'] = true;

    std::array<std::array<bool, 26>, 26> edge{};   // edge[a][b]: a comes before b (deduplicated)
    std::array<int, 26> indegree{};
    for (int i = 0; i + 1 < n; ++i) {
        const std::string& a = words[i];
        const std::string& b = words[i + 1];
        std::size_t j = 0;
        while (j < a.size() && j < b.size() && a[j] == b[j]) ++j;
        if (j == a.size() || j == b.size()) {
            if (a.size() > b.size()) {           // "abc" before "ab": impossible
                std::cout << "invalid\n";
                return 0;
            }
            continue;                            // a is a prefix of b: no information
        }
        int u = a[j] - 'a', v = b[j] - 'a';
        if (!edge[u][v]) {
            edge[u][v] = true;
            ++indegree[v];
        }
    }

    std::priority_queue<int, std::vector<int>, std::greater<>> ready;   // smallest letter first
    int total = 0;
    for (int c = 0; c < 26; ++c)
        if (present[c]) {
            ++total;
            if (indegree[c] == 0) ready.push(c);
        }
    std::string order;
    while (!ready.empty()) {
        int u = ready.top();
        ready.pop();
        order += static_cast<char>('a' + u);
        for (int v = 0; v < 26; ++v)
            if (edge[u][v] && --indegree[v] == 0) ready.push(v);
    }
    std::cout << (static_cast<int>(order.size()) == total ? order : "invalid") << '\n';
}
```

```hint
Only **adjacent** words carry information, and only their first differing letter: it gives one edge
`a[j] -> b[j]`. If one word is a prefix of the other, the shorter must come first.
```

```hint
Topological sort with Kahn's algorithm and a min-heap of ready letters gives the canonical order. If fewer
letters come out than are present, there is a cycle. Deduplicate edges, or count them consistently, so
in-degrees don't go wrong.
```

```stdin
5
wrt
wrf
er
ett
rftt
```

```expected
wertf
```

```stdin
3
z
x
z
```

```expected hidden
invalid
```

```stdin
2
abc
ab
```

```expected hidden
invalid
```

```stdin
4
ca
cb
d
a
```

```expected hidden
cdab
```
:::

:::exercise Trapping rain water in 2D {hard}
An `h x w` grid gives the height of each cell. After heavy rain, water collects in basins; water flows off
the outer border. How many units of water are trapped?

**Input:** `h w` followed by the grid (heights `0 .. 10^6`), or `gen h w seed` with heights
`splitmix64(state) % 1000` in row-major order. `h, w <= 300`.

**Output:** the total trapped water.

**Follow-up:** "Now water can also drain through some marked cells inside the grid (drains), and you
receive the heights row by row as a stream. What would you change?" (Discuss: drains are simply seeded into
the priority queue at their own height along with the border; for streaming rows, the answer for interior
cells is not final until enough rows have arrived, so you need either the whole grid or a bound on basin
size.)

```cpp starter
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    int h, w;
    std::cin >> h >> w;
    std::vector<std::vector<long long>> g(h, std::vector<long long>(w));
    for (auto& row : g)
        for (auto& x : row) std::cin >> x;
    // 1D idea applied to each row separately: wrong in 2D
    long long total = 0;
    for (auto& row : g) {
        std::vector<long long> left(w), right(w);
        for (int j = 0; j < w; ++j) left[j] = std::max(j ? left[j - 1] : 0, row[j]);
        for (int j = w - 1; j >= 0; --j) right[j] = std::max(j + 1 < w ? right[j + 1] : 0, row[j]);
        for (int j = 0; j < w; ++j) total += std::min(left[j], right[j]) - row[j];
    }
    std::cout << total << '\n';
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <functional>
#include <iostream>
#include <queue>
#include <string>
#include <tuple>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& s) {
    std::uint64_t z = (s += 0x9e3779b97f4a7c15ull);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ull;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebull;
    return z ^ (z >> 31);
}

int main() {
    std::string first;
    std::cin >> first;
    bool gen = first == "gen";
    int h, w;
    if (gen) std::cin >> h >> w;
    else {
        h = std::stoi(first);
        std::cin >> w;
    }
    std::vector<std::vector<long long>> g(h, std::vector<long long>(w));
    std::uint64_t s = 0;
    if (gen) std::cin >> s;
    for (auto& row : g)
        for (auto& x : row) {
            if (gen) x = static_cast<long long>(splitmix64(s) % 1000);
            else std::cin >> x;
        }

    // Grow inward from the border, always from the lowest point of the current boundary
    // (a Dijkstra-like flood). A cell reached from a boundary of level L fills up to max(L, height).
    using Item = std::tuple<long long, int, int>;   // level, row, col
    std::priority_queue<Item, std::vector<Item>, std::greater<>> pq;
    std::vector<std::vector<bool>> seen(h, std::vector<bool>(w, false));
    for (int i = 0; i < h; ++i)
        for (int j = 0; j < w; ++j)
            if (i == 0 || j == 0 || i == h - 1 || j == w - 1) {
                pq.push({g[i][j], i, j});
                seen[i][j] = true;
            }
    long long water = 0;
    const int dr[] = {1, -1, 0, 0}, dc[] = {0, 0, 1, -1};
    while (!pq.empty()) {
        auto [level, r, c] = pq.top();
        pq.pop();
        for (int d = 0; d < 4; ++d) {
            int nr = r + dr[d], nc = c + dc[d];
            if (nr < 0 || nc < 0 || nr >= h || nc >= w || seen[nr][nc]) continue;
            seen[nr][nc] = true;
            water += std::max(0LL, level - g[nr][nc]);
            pq.push({std::max(level, g[nr][nc]), nr, nc});
        }
    }
    std::cout << water << '\n';
}
```

```hint
In 1D the water above a cell is bounded by the lower of the two maxima around it. In 2D the bound is the
lowest "wall" on any escape path to the border: the minimax path height, which suggests Dijkstra.
```

```hint
Push every border cell into a min-heap. Repeatedly pop the lowest boundary cell; each unvisited neighbour
holds `max(0, level - height)` water and joins the boundary at `max(level, height)`.
```

```stdin
3 6
1 4 3 1 3 2
3 2 1 3 2 4
2 3 3 2 3 1
```

```expected
4
```

```stdin
5 5
3 3 3 3 3
3 2 2 2 3
3 2 1 2 3
3 2 2 2 3
3 3 3 3 3
```

```expected hidden
10
```

```stdin
gen 300 300 11
```

```expected hidden
14815167
```
:::

:::exercise LFU cache in O(1) {hard}
Implement a **least frequently used** cache. Each key has a use count (a `put` of a new key sets it to 1;
every `get` hit or `put` to an existing key increments it). When a `put` inserts a new key into a full
cache, evict the key with the lowest count; among those, the **least recently used** one. Print
`evict KEY` on eviction.

**Input:** the capacity `N` (possibly `0`: then every `put` is ignored), then commands `put KEY VALUE` and
`get KEY` (print the value or `miss`). Up to `2 * 10^5` commands; every operation must be `O(1)` on
average.

**Follow-up:** "Counts grow forever, so a key that was hot last week never leaves. How do you age them?"
(Discuss: periodically halve all counts, which with this structure means rebuilding the frequency lists;
or use a windowed policy like W-TinyLFU, which is what production caches such as Caffeine do.)

```cpp starter
#include <iostream>
#include <list>
#include <string>
#include <unordered_map>
#include <utility>

// An LRU cache, not LFU.
int main() {
    std::size_t cap;
    std::cin >> cap;
    std::list<std::pair<std::string, std::string>> order;
    std::unordered_map<std::string, std::list<std::pair<std::string, std::string>>::iterator> index;
    std::string cmd, key, value;
    while (std::cin >> cmd >> key) {
        if (cmd == "get") {
            auto it = index.find(key);
            if (it == index.end()) { std::cout << "miss\n"; continue; }
            order.splice(order.begin(), order, it->second);
            std::cout << it->second->second << '\n';
        } else {
            std::cin >> value;
            if (cap == 0) continue;
            if (auto it = index.find(key); it != index.end()) {
                it->second->second = value;
                order.splice(order.begin(), order, it->second);
                continue;
            }
            if (index.size() == cap) {
                std::cout << "evict " << order.back().first << '\n';
                index.erase(order.back().first);
                order.pop_back();
            }
            order.push_front({key, value});
            index[key] = order.begin();
        }
    }
}
```

```cpp solution
#include <iostream>
#include <list>
#include <string>
#include <unordered_map>

class LfuCache {
public:
    explicit LfuCache(std::size_t capacity) : capacity_(capacity) {}

    const std::string* get(const std::string& key) {
        auto it = index_.find(key);
        if (it == index_.end()) return nullptr;
        touch(it->second);
        return &it->second.value;
    }

    // Returns the evicted key, or an empty string.
    std::string put(const std::string& key, const std::string& value) {
        if (capacity_ == 0) return {};
        if (auto it = index_.find(key); it != index_.end()) {
            it->second.value = value;
            touch(it->second);
            return {};
        }
        std::string evicted;
        if (index_.size() == capacity_) {
            auto& victims = byFreq_[minFreq_];   // front = most recent, back = least recent
            evicted = victims.back();
            victims.pop_back();
            if (victims.empty()) byFreq_.erase(minFreq_);
            index_.erase(evicted);
        }
        auto& bucket = byFreq_[1];
        bucket.push_front(key);
        index_[key] = Node{value, 1, bucket.begin()};
        minFreq_ = 1;
        return evicted;
    }

private:
    struct Node {
        std::string value;
        long long freq;
        std::list<std::string>::iterator pos;   // position in byFreq_[freq]
    };

    void touch(Node& node) {
        auto& from = byFreq_[node.freq];
        auto& to = byFreq_[node.freq + 1];
        to.splice(to.begin(), from, node.pos);   // O(1); the iterator stays valid
        if (from.empty()) {
            byFreq_.erase(node.freq);
            if (minFreq_ == node.freq) ++minFreq_;
        }
        ++node.freq;
    }

    std::size_t capacity_;
    long long minFreq_ = 0;
    std::unordered_map<std::string, Node> index_;
    std::unordered_map<long long, std::list<std::string>> byFreq_;
};

int main() {
    std::size_t cap;
    std::cin >> cap;
    LfuCache cache(cap);
    std::string cmd, key, value;
    while (std::cin >> cmd >> key) {
        if (cmd == "get") {
            const std::string* v = cache.get(key);
            std::cout << (v ? *v : "miss") << '\n';
        } else {
            std::cin >> value;
            std::string evicted = cache.put(key, value);
            if (!evicted.empty()) std::cout << "evict " << evicted << '\n';
        }
    }
}
```

```hint
One recency list **per frequency** (`freq -> std::list<key>`), a map `key -> (value, freq, list iterator)`,
and the current minimum frequency. Touching a key splices its node from list `f` to the front of list
`f + 1`.
```

```hint
The minimum frequency only changes in two ways: it becomes `1` when a new key is inserted, and it
increases by one when touching a key empties the list at the minimum. That's what makes eviction `O(1)`.
Be careful with references into `byFreq_` when you insert into it: an `unordered_map` rehash invalidates
iterators but **not** references to elements, so the `from`/`to` references stay valid.
```

```stdin
2
put a 1
put b 2
get a
put c 3
get b
get c
put d 4
get a
get c
get d
```

```expected
1
evict b
miss
3
evict a
miss
3
4
```

```stdin
0
put a 1
get a
```

```expected hidden
miss
```

```stdin
3
put x 1
put y 2
put z 3
get x
get y
get z
put x 10
put w 4
get z
get w
put v 5
put w 40
get v
```

```expected hidden
1
2
3
evict y
3
4
evict w
evict v
miss
```
:::

:::quiz
In the LFU solution, `touch` takes `auto& from = byFreq_[f]` and then `auto& to = byFreq_[f + 1]`, which may
insert a new element and rehash the `unordered_map`. Is `from` still valid?

- [ ] No: a rehash invalidates references to all elements
- [x] Yes: a rehash invalidates iterators but not pointers or references to elements
- [ ] Only if `reserve` was called first
- [ ] Only with `std::map`

Node-based `unordered_map` keeps elements in place during a rehash; iterators are invalidated because the
bucket structure changes. The same code with a `std::vector` of lists would be a bug.
:::

:::quiz
The sliding-window median erases the outgoing value with `low.erase(low.find(x))`. What happens if the
code uses `low.erase(x)` instead on the window `2 2 2 1` with `k = 4`, when the first `2` leaves?

- [ ] Nothing different: `erase(x)` removes one element
- [x] All copies of `2` in that half are removed, so the window loses elements and later medians are wrong
- [ ] It throws `std::out_of_range`
- [ ] It does not compile for `std::multiset`

`erase(key)` removes every element equal to the key and returns how many it removed. With duplicates, that
is a classic silent bug.
:::

## The behavioral questions

Almost every loop includes behavioral questions, either as a separate round or in the first minutes of a
technical one. They are scored, sometimes as heavily as a coding round, and they are the easiest round to
prepare for.

**Use STAR.** For each story: **Situation** (one or two sentences of context), **Task** (what you were
responsible for), **Action** (what *you* did: most of the answer, in the first person, with technical
specifics), **Result** (measurable outcome, and what you learned). Aim for two minutes per story.

**Prepare six to eight stories** and map each to the common prompts:

- a hard bug you tracked down (a crash only in release builds, a race, memory corruption, a performance
  cliff)
- a technical decision you drove, and its trade-offs
- a disagreement with a colleague or reviewer, and how it was resolved
- a failure or a mistake you made, and what you changed afterwards
- a time you delivered under a deadline or with unclear requirements
- something you improved that nobody asked you to (tooling, build times, tests)

**Talking about past C++ work.** Interviewers for C++ roles use your past projects to probe depth, so pick
projects you can go two or three levels deep on:

- Be ready to explain the **architecture** in a minute, then zoom into the part you owned.
- Know the **numbers**: latency, throughput, memory, binary size, build time, crash rate: before and after.
- Expect "why" questions about C++ choices: why `std::shared_ptr` there, why a custom allocator, why
  exceptions (or not), which standard you targeted and why, how you found the bug (sanitizers, `perf`,
  core dumps, `gdb`, a minimized reproducer).
- Say "I" for your work and "we" for the team's; interviewers are listening for your contribution.
- If something was a mistake, say so and say what you would do now: maturity scores better than a
  flawless-sounding story.

**Close with your questions.** Ask about the codebase (which standard, build system, how code review and
testing work), the team's hardest current problem, and what success looks like in the first six months.

You have now worked through the whole interview track: patterns, data structures, the C++ knowledge round,
systems questions, full mock loops and a final round. Redo a few mock lessons under the stated time budget a
week before a real interview, and come back to the C++ knowledge round the evening before.
