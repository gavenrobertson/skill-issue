---
title: "Trees & Graphs: Challenges"
summary: A timed final-round set - deriving an alien alphabet with topological sort, the maximum path sum in a possibly degenerate binary tree, merging accounts with union-find, and the fewest buses between two stops with BFS over routes.
---

This is a mock **final-round coding interview: 90 minutes for four hard problems**. Each one is mostly
**modeling**: before writing code, state what the nodes and edges are, which algorithm applies, and its
complexity in terms of the input's real parameters (number of words and their total length, number of
routes and total stops...). The hidden tests include maximum-size inputs and degenerate shapes. Prepare an
answer to each **Follow-up**.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
std::vector<int> parent = {0, 0, 1, 2, 3};   // a chain 4 -> 3 -> 2 -> 1 -> 0
auto find = [&](int x) {
    while (parent[x] != x) x = parent[x] = parent[parent[x]];
    return x;
};
find(4);
for (int p : parent) std::cout << p << ' ';
```

- [ ] `0 0 1 2 3`
- [ ] `0 0 0 0 0`
- [x] `0 0 0 2 2`
- [ ] `0 0 1 1 2`

Path halving: at `x = 4`, the loop sets `parent[4] = parent[3] = 2` and jumps to 2; at `x = 2`, it sets
`parent[2] = parent[1] = 0` and jumps to 0, the root. Nodes 1 and 3 were skipped over, so their parents are
unchanged. Full path compression would give `0 0 0 0 0`; halving does about half the work per call and
gives the same amortized bound.
:::

:::quiz
Dijkstra runs on a graph with non-negative weights, but marks each vertex as finished the **first time it
is pushed** into the heap (and never relaxes it again). What can go wrong?

- [ ] Nothing, as in BFS
- [x] A vertex first reached through an expensive edge keeps that cost even if a cheaper path is found later
- [ ] It loops forever
- [ ] It only fails with negative weights

Unlike BFS, the first discovery in Dijkstra is not necessarily the shortest. Only the first **pop** is final.
:::

## Problems

:::exercise Alien dictionary {hard}
An alien language uses lowercase English letters in an unknown order. You are given a list of words
**sorted** according to that order. Derive an order of the letters.

**Input:** `n` (`1 ≤ n ≤ 10⁴`), then `n` words (total length at most 10⁵).

**Output:** the letters that appear in the words, in an order consistent with the list. If several orders
are consistent, print the one that is **smallest in English alphabetical order** (at each position, the
smallest letter allowed). If no order is consistent, print `INVALID`.

Two adjacent words give at most one constraint: the first position where they differ. A list is invalid if
the constraints contain a cycle, or if a word is followed by one of its own **proper prefixes** (`abc`
before `ab`).

**Examples:** `wrt wrf er ett rftt` prints `wertf`; `z x z` prints `INVALID`; `abc ab` prints `INVALID`;
`z z` prints `z`.

**Follow-up:** How would you report *all* consistent orders, or decide whether the order is unique?
(Unique exactly when Kahn's queue never holds more than one letter.)

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> words(n);
    for (auto& w : words) std::cin >> w;
    std::cout << "INVALID\n";
}
```

```cpp solution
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
    bool present[26] = {}, edge[26][26] = {};
    int indeg[26] = {};
    for (const auto& w : words)
        for (char c : w) present[c - 'a'] = true;
    for (int i = 0; i + 1 < n; ++i) {
        const std::string &a = words[i], &b = words[i + 1];
        std::size_t j = 0;
        while (j < a.size() && j < b.size() && a[j] == b[j]) ++j;
        if (j == a.size() || j == b.size()) {
            if (a.size() > b.size()) {                 // b is a proper prefix of a
                std::cout << "INVALID\n";
                return 0;
            }
            continue;
        }
        int u = a[j] - 'a', v = b[j] - 'a';
        if (!edge[u][v]) {                             // count each constraint once
            edge[u][v] = true;
            ++indeg[v];
        }
    }
    std::priority_queue<int, std::vector<int>, std::greater<>> ready;
    int total = 0;
    for (int c = 0; c < 26; ++c)
        if (present[c]) {
            ++total;
            if (indeg[c] == 0) ready.push(c);
        }
    std::string order;
    while (!ready.empty()) {
        int u = ready.top();
        ready.pop();
        order += static_cast<char>('a' + u);
        for (int v = 0; v < 26; ++v)
            if (edge[u][v] && --indeg[v] == 0) ready.push(v);
    }
    std::cout << (static_cast<int>(order.size()) == total ? order : "INVALID") << '\n';
}
```

```hint
Compare only **adjacent** words: if `w1 < w2 < w3` in the alien order, the constraints from `(w1, w3)` are
implied by the other two. Each adjacent pair yields one edge from its first differing position, or none.
```

```hint
Deduplicate edges (the same pair of letters can be constrained many times), and use a min-heap in Kahn's
algorithm for the alphabetically smallest order.
```

```stdin
5
wrt wrf er ett rftt
```

```expected
wertf
```

```stdin
3
z x z
```

```expected
INVALID
```

```stdin
2
abc ab
```

```expected
INVALID
```

```stdin
2
z z
```

```expected hidden
z
```

```stdin
4
ba bc ac cab
```

```expected hidden
bac
```

```stdin
3
qz qz qzy
```

```expected hidden
qyz
```

```stdin
6
ab adc b bad c cb
```

```expected hidden
abcd
```
:::

:::exercise Maximum path sum {hard}
A **path** in a binary tree is a sequence of nodes where consecutive nodes are parent and child, each node
used at most once; it does not need to pass through the root and has at least one node. Find the maximum
sum of node values over all paths.

**Input:** either a binary tree in level order on one line, or `gen n V seed`: the degenerate tree from the
"Downward paths with a target sum" exercise (values `next() % (2V + 1) - V` for all nodes first, then for
`i = 1..n-1` node `i` is the left child of node `i - 1` if `next() % 2 == 0`, else the right child).
`1 ≤ n ≤ 2·10⁵`, `|value| ≤ 10⁹`.

**Output:** the maximum path sum.

**Examples:** `1 2 3` prints `6`; `-10 9 20 null null 15 7` prints `42` (`15 → 20 → 7`); `-3` prints `-3`.

Bottom-up: each node returns the best **downward** path starting at it (never negative contributions from
children: use `max(0, child)`), and updates the global best with the path that **bends** at it. The hidden
`gen` trees are 2·10⁵ levels deep: a recursive solution overflows the stack, so compute the post-order
iteratively (for example, BFS order reversed). Sums reach 2·10¹⁴.

**Follow-up:** Return the path itself. Then: the maximum path sum between two **leaves**.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> tok;
    for (std::string t; std::cin >> t;) tok.push_back(t);
    std::cout << 0 << '\n';
}
```

```cpp solution
#include <algorithm>
#include <climits>
#include <cstdint>
#include <deque>
#include <iostream>
#include <queue>
#include <string>
#include <vector>

struct TreeNode {
    long long val;
    TreeNode* left = nullptr;
    TreeNode* right = nullptr;
    long long down = 0;            // best downward path starting here
    explicit TreeNode(long long v) : val(v) {}
};

TreeNode* buildLevelOrder(const std::vector<std::string>& tok, std::deque<TreeNode>& pool) {
    if (tok.empty() || tok[0] == "null") return nullptr;
    TreeNode* root = &pool.emplace_back(std::stoll(tok[0]));
    std::queue<TreeNode*> q;
    q.push(root);
    std::size_t i = 1;
    while (!q.empty() && i < tok.size()) {
        TreeNode* node = q.front();
        q.pop();
        if (i < tok.size() && tok[i] != "null") q.push(node->left = &pool.emplace_back(std::stoll(tok[i])));
        ++i;
        if (i < tok.size() && tok[i] != "null") q.push(node->right = &pool.emplace_back(std::stoll(tok[i])));
        ++i;
    }
    return root;
}

int main() {
    std::vector<std::string> tok;
    for (std::string t; std::cin >> t;) tok.push_back(t);
    std::deque<TreeNode> pool;
    TreeNode* root;
    if (tok[0] == "gen") {
        long long n = std::stoll(tok[1]), V = std::stoll(tok[2]);
        std::uint64_t state = std::stoull(tok[3]);
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (long long i = 0; i < n; ++i)
            pool.emplace_back(static_cast<long long>(next() % static_cast<std::uint64_t>(2 * V + 1)) - V);
        for (long long i = 1; i < n; ++i) {
            if (next() % 2 == 0) pool[i - 1].left = &pool[i];
            else pool[i - 1].right = &pool[i];
        }
        root = &pool[0];
    } else {
        root = buildLevelOrder(tok, pool);
    }
    // BFS order lists every parent before its children; reversed, children come first (a valid post-order).
    std::vector<TreeNode*> order = {root};
    for (std::size_t i = 0; i < order.size(); ++i) {
        if (order[i]->left) order.push_back(order[i]->left);
        if (order[i]->right) order.push_back(order[i]->right);
    }
    long long best = LLONG_MIN;
    for (auto it = order.rbegin(); it != order.rend(); ++it) {
        TreeNode* n = *it;
        long long l = n->left ? std::max(0LL, n->left->down) : 0;
        long long r = n->right ? std::max(0LL, n->right->down) : 0;
        best = std::max(best, n->val + l + r);    // the path that bends here
        n->down = n->val + std::max(l, r);        // the path a parent may extend
    }
    std::cout << best << '\n';
}
```

```hint
Initialize the global best with the smallest possible value, not 0: in an all-negative tree, the answer is
the largest single node.
```

```hint
Any order in which every node comes after its children works for the bottom-up pass. Reversing a BFS order
gives one without recursion.
```

```stdin
1 2 3
```

```expected
6
```

```stdin
-10 9 20 null null 15 7
```

```expected
42
```

```stdin
-3
```

```expected
-3
```

```stdin
-2 -1 -3
```

```expected hidden
-1
```

```stdin
5 4 8 11 null 13 4 7 2 null null null 1
```

```expected hidden
48
```

```stdin
gen 200000 1000000000 111
```

```expected hidden
162356426423
```

```stdin
gen 200000 5 112
```

```expected hidden
1473
```
:::

:::exercise Accounts merge {hard}
Each account is a name followed by email addresses. Two accounts belong to the same person if they share
**at least one** email (directly or through a chain of accounts). People with the same name may be
different people.

**Input:** `n` (`1 ≤ n ≤ 10⁴`), then `n` lines: `NAME K EMAIL1 ... EMAILK` (`1 ≤ K ≤ 10`; names and emails are
non-empty strings without spaces).

**Output:** one line per person: the name, then all their distinct emails in sorted (ASCII) order,
separated by spaces. Lines are sorted by the name, then by the first (smallest) email. (All accounts of
one person have the same name.)

**Example:**

```text
4
john 2 johnsmith@mail.com john_newyork@mail.com
john 2 johnsmith@mail.com john00@mail.com
mary 1 mary@mail.com
john 1 johnnybravo@mail.com
```

prints

```text
john john00@mail.com john_newyork@mail.com johnsmith@mail.com
john johnnybravo@mail.com
mary mary@mail.com
```

Union-find over **emails** (or over accounts, keyed by a map from email to its first account). Comparing
every pair of accounts is `O(n² K²)`.

**Follow-up:** The same with DFS on a bipartite graph of accounts and emails. Which do you prefer, and what
changes if accounts arrive as a stream?

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    for (int i = 0; i < n; ++i) {
        std::string name;
        int k;
        std::cin >> name >> k;
        std::vector<std::string> emails(k);
        for (auto& e : emails) std::cin >> e;
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <numeric>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

struct DSU {
    std::vector<int> parent, size;
    explicit DSU(int n) : parent(n), size(n, 1) { std::iota(parent.begin(), parent.end(), 0); }
    int find(int x) {
        while (parent[x] != x) x = parent[x] = parent[parent[x]];
        return x;
    }
    void unite(int a, int b) {
        a = find(a);
        b = find(b);
        if (a == b) return;
        if (size[a] < size[b]) std::swap(a, b);
        parent[b] = a;
        size[a] += size[b];
    }
};

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    int n;
    std::cin >> n;
    std::vector<std::string> names(n);
    std::vector<std::vector<std::string>> emails(n);
    std::unordered_map<std::string, int> owner;          // email -> first account that listed it
    DSU dsu(n);
    for (int i = 0; i < n; ++i) {
        int k;
        std::cin >> names[i] >> k;
        emails[i].resize(k);
        for (auto& e : emails[i]) {
            std::cin >> e;
            auto [it, inserted] = owner.emplace(e, i);
            if (!inserted) dsu.unite(i, it->second);       // shared email: same person
        }
    }
    std::map<int, std::vector<std::string>> groups;      // root account -> emails
    for (int i = 0; i < n; ++i) {
        auto& g = groups[dsu.find(i)];
        g.insert(g.end(), emails[i].begin(), emails[i].end());
    }
    std::vector<std::vector<std::string>> lines;
    for (auto& [root, list] : groups) {
        std::sort(list.begin(), list.end());
        list.erase(std::unique(list.begin(), list.end()), list.end());
        list.insert(list.begin(), names[root]);
        lines.push_back(std::move(list));
    }
    std::sort(lines.begin(), lines.end(), [](const auto& a, const auto& b) {
        return std::tie(a[0], a[1]) < std::tie(b[0], b[1]);
    });
    for (const auto& line : lines) {
        for (std::size_t i = 0; i < line.size(); ++i) std::cout << (i ? " " : "") << line[i];
        std::cout << '\n';
    }
}
```

```hint
Map each email to the first account where it appeared. When a later account lists the same email, unite the
two accounts. Afterwards, collect emails per root account, then sort and deduplicate.
```

```hint
The output order is part of the spec: sort each person's emails, then sort the lines by `(name, first
email)`. Two different people can share a name, so the name alone doesn't identify a group.
```

```stdin
4
john 2 johnsmith@mail.com john_newyork@mail.com
john 2 johnsmith@mail.com john00@mail.com
mary 1 mary@mail.com
john 1 johnnybravo@mail.com
```

```expected
john john00@mail.com john_newyork@mail.com johnsmith@mail.com
john johnnybravo@mail.com
mary mary@mail.com
```

```stdin
1
solo 3 c@x b@x c@x
```

```expected
solo b@x c@x
```

```stdin
5
gabe 2 g0@m g1@m
kevin 2 k3@m k4@m
ethan 2 e0@m e1@m
hanzo 2 h3@m h1@m
fern 2 f0@m f1@m
```

```expected hidden
ethan e0@m e1@m
fern f0@m f1@m
gabe g0@m g1@m
hanzo h1@m h3@m
kevin k3@m k4@m
```

```stdin
5
alex 2 a@1 b@1
alex 2 c@1 d@1
alex 2 e@1 f@1
alex 2 b@1 e@1
alex 1 z@1
```

```expected hidden
alex a@1 b@1 e@1 f@1
alex c@1 d@1
alex z@1
```
:::

:::exercise Bus routes {hard}
Each bus route is a loop that visits a list of stops. From any stop you can board any bus that visits it.
Find the **fewest buses** you must take to travel from `source` to `target`.

**Input:** either `R source target` followed by `R` lines `L s1 s2 ... sL`, or
`gen R L S seed`, in which case there are `R` routes of `L` stops each, the stops being `next() % S` in
order (route by route) with the track's splitmix64 `next()`; `source` is the first stop of the first route
and `target` the last stop of the last route. Stops are integers in
`[0, 10⁶)`; the total number of stops over all routes is at most 2·10⁵; a route may list a stop twice.

**Output:** the minimum number of buses, `0` if `source == target`, or `-1` if impossible.

**Example:** routes `1 2 7` and `3 6 7`, source `1`, target `6` prints `2`.

Model the **routes** as nodes, not the stops: connecting every pair of stops on a route costs `O(Σ L²)`,
which times out on the hidden `gen` tests where one route has 10⁵ stops. BFS from the routes through
`source`; for each route, scan its stops once and enqueue the unvisited routes through them; mark each
**stop** as expanded so it is never scanned twice. `O(Σ L)`.

**Follow-up:** Each bus ride now has a fare, and you want the cheapest trip: which algorithm, and what are
its nodes?

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string first;
    std::cin >> first;
    std::cout << -1 << '\n';
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <queue>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::string first;
    std::cin >> first;
    int R;
    long long source, target;
    std::vector<std::vector<long long>> routes;
    if (first == "gen") {
        long long L, S;
        std::uint64_t state;
        std::cin >> R >> L >> S >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        routes.assign(R, {});
        for (auto& route : routes)
            for (long long i = 0; i < L; ++i) route.push_back(static_cast<long long>(next() % static_cast<std::uint64_t>(S)));
        source = routes.front().front();
        target = routes.back().back();
    } else {
        R = std::stoi(first);
        std::cin >> source >> target;
        routes.resize(R);
        for (auto& route : routes) {
            int L;
            std::cin >> L;
            route.resize(L);
            for (auto& s : route) std::cin >> s;
        }
    }
    if (source == target) {
        std::cout << 0 << '\n';
        return 0;
    }
    std::unordered_map<long long, std::vector<int>> routesAt;   // stop -> routes visiting it
    for (int r = 0; r < R; ++r)
        for (long long s : routes[r]) routesAt[s].push_back(r);
    std::vector<int> buses(R, -1);
    std::unordered_set<long long> expandedStop;
    std::queue<int> q;
    for (int r : routesAt[source])
        if (buses[r] == -1) {
            buses[r] = 1;
            q.push(r);
        }
    expandedStop.insert(source);
    while (!q.empty()) {
        int r = q.front();
        q.pop();
        for (long long s : routes[r]) {
            if (s == target) {
                std::cout << buses[r] << '\n';
                return 0;
            }
            if (!expandedStop.insert(s).second) continue;          // this stop's routes were already queued
            for (int nr : routesAt[s])
                if (buses[nr] == -1) {
                    buses[nr] = buses[r] + 1;
                    q.push(nr);
                }
        }
    }
    std::cout << -1 << '\n';
}
```

```hint
Build `stop → list of routes` once. BFS over routes: the routes through `source` are at distance 1; from a
route, every stop on it leads to the routes through that stop, at distance + 1.
```

```hint
Without marking stops as expanded, a busy stop's route list is re-scanned from every route through it,
which can be quadratic. Mark both routes and stops.
```

```stdin
2 1 6
3 1 2 7
3 3 6 7
```

```expected
2
```

```stdin
5 15 12
3 7 12 13
2 4 5
3 6 15 19
2 9 12
2 13 15
```

```expected
2
```

```stdin
1 5 5
2 1 2
```

```expected hidden
0
```

```stdin
2 1 9
2 1 2
2 3 9
```

```expected hidden
-1
```

```stdin
gen 2 100000 50000 7
```

```expected hidden
1
```

```stdin
gen 400 500 30000 8
```

```expected hidden
2
```
:::
