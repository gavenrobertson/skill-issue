---
title: "Mock Loop: Big-Tech Generalist"
summary: A mock coding loop for a large tech company's general software engineering role - what the rubric rewards, then three problems of increasing difficulty (grouping by a canonical key, grid connectivity, shortest transformation sequences), each followed by the follow-up the interviewer asks next.
---

## What this loop probes

Large tech companies run standardized loops: usually two to four 45-minute coding rounds, each with one or
two problems, scored against a written rubric by interviewers who may not know C++ deeply. The rubric
typically has four parts:

- **Problem solving:** did you clarify the input and edge cases, find an efficient approach, and analyze
  its complexity without being prompted?
- **Coding:** is the code correct, readable, and idiomatic? Using the standard library well (`std::sort`
  with a lambda, `unordered_map`, structured bindings) counts in your favour; clever macros don't.
- **Verification:** did you test your code by walking through an example, including an edge case, before
  declaring it done?
- **Communication:** could the interviewer follow your reasoning the whole time?

The problems are mostly standard data-structure and algorithm questions; the **follow-up** is where
strong and average candidates separate, because it changes one assumption (the data is a stream, the
input is huge, you must return the path, not just its length). Simulate the loop: give yourself **20
minutes per problem** including its follow-up, and talk out loud.

## Round 1: grouping by a canonical key

:::exercise Group anagrams {easy}
Group the words that are anagrams of each other.

**Input:** words separated by whitespace (lowercase, up to `10^5` words, each at most 30 letters).

**Output:** one group per line, the words of a group in alphabetical order separated by spaces (keep
duplicates); groups ordered by their first word. This canonical order makes the answer unique.

**Example:** `eat tea tan ate nat bat` prints `ate eat tea`, `bat`, `nat tan`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    while (std::cin >> w) std::cout << w << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <unordered_map>
#include <vector>

int main() {
    std::unordered_map<std::string, std::vector<std::string>> groups;
    for (std::string w; std::cin >> w;) {
        std::string key = w;
        std::sort(key.begin(), key.end());     // canonical form: the sorted letters
        groups[key].push_back(w);
    }
    std::vector<std::vector<std::string>> out;
    for (auto& [key, words] : groups) {
        std::sort(words.begin(), words.end());
        out.push_back(std::move(words));
    }
    std::sort(out.begin(), out.end(), [](const auto& a, const auto& b) { return a.front() < b.front(); });
    for (const auto& g : out) {
        for (std::size_t i = 0; i < g.size(); ++i) std::cout << (i ? " " : "") << g[i];
        std::cout << '\n';
    }
}
```

```hint
Two words are anagrams exactly when their **sorted** letters are equal. Use that as a hash map key. (A
26-count signature is an `O(L)` alternative to sorting each word.)
```

```hint
The hash map's iteration order is unspecified, so sort before printing: words inside each group, then
groups by their first word.
```

```stdin
eat tea tan ate nat bat
```

```expected
ate eat tea
bat
nat tan
```

```stdin
a b a ab ba abc cab bca
```

```expected hidden
a a
ab ba
abc bca cab
b
```
:::

:::exercise Follow-up: group shifted strings {easy}
"Now group strings that are **shifts** of each other: shifting every letter by the same amount, wrapping
`z` to `a`. `abc`, `bcd` and `xyz` are one group; `az` and `ba` are one group (`a+1 = b`, `z+1 = a`)."

**Input / output:** as in the previous problem (same canonical order).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string w;
    while (std::cin >> w) std::cout << w << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::map<std::string, std::vector<std::string>> groups;
    for (std::string w; std::cin >> w;) {
        // Canonical form: shift so that the first letter becomes 'a'.
        std::string key = w;
        int shift = w[0] - 'a';
        for (char& c : key) c = static_cast<char>('a' + (c - 'a' - shift + 26) % 26);
        groups[key].push_back(w);
    }
    std::vector<std::vector<std::string>> out;
    for (auto& [key, words] : groups) {
        std::sort(words.begin(), words.end());
        out.push_back(std::move(words));
    }
    std::sort(out.begin(), out.end(), [](const auto& a, const auto& b) { return a.front() < b.front(); });
    for (const auto& g : out) {
        for (std::size_t i = 0; i < g.size(); ++i) std::cout << (i ? " " : "") << g[i];
        std::cout << '\n';
    }
}
```

```hint
Same pattern, different canonical key: shift every word so that it starts with `a`. The differences
between consecutive letters (mod 26) are an equivalent key.
```

```stdin
abc bcd acef xyz az ba a z
```

```expected
a z
abc bcd xyz
acef
az ba
```

```stdin
zz aa yy zab abc
```

```expected hidden
aa yy zz
abc zab
```
:::

:::quiz
In the anagram solution, `groups[key].push_back(w)` is called with `std::unordered_map<std::string,
std::vector<std::string>> groups`. What does `groups[key]` do when the key is absent?

- [ ] Throws `std::out_of_range`
- [x] Inserts a value-initialized (empty) vector under `key` and returns a reference to it
- [ ] Returns a reference to a static empty vector
- [ ] It is undefined behavior

`operator[]` inserts a default value when the key is missing (which is why it can't be used on a `const`
map). `at()` throws instead, and `find()` / `contains()` only look.
:::

## Round 2: grid connectivity

:::exercise Number of islands {medium}
A grid has land `#` and water `.`. Land cells connected horizontally or vertically form an island. Print
the number of islands and the area of the largest one.

**Input:** `R C`, then `R` rows (`R, C <= 1000`).

**Output:** `islands N, largest A` (`largest 0` if there is no land).

Avoid recursion depth problems: a 1000x1000 grid of land is one island of a million cells.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int r, c;
    std::cin >> r >> c;
    std::vector<std::string> g(r);
    for (auto& row : g) std::cin >> row;
    std::cout << "islands 0, largest 0\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    int r, c;
    std::cin >> r >> c;
    std::vector<std::string> g(r);
    for (auto& row : g) std::cin >> row;
    int islands = 0;
    long long largest = 0;
    std::vector<std::pair<int, int>> stack;
    const int dr[] = {1, -1, 0, 0}, dc[] = {0, 0, 1, -1};
    for (int i = 0; i < r; ++i)
        for (int j = 0; j < c; ++j) {
            if (g[i][j] != '#') continue;
            ++islands;
            long long area = 0;
            g[i][j] = 'x';                       // mark when pushed, so nothing is pushed twice
            stack.push_back({i, j});
            while (!stack.empty()) {
                auto [y, x] = stack.back();
                stack.pop_back();
                ++area;
                for (int d = 0; d < 4; ++d) {
                    int ny = y + dr[d], nx = x + dc[d];
                    if (ny >= 0 && ny < r && nx >= 0 && nx < c && g[ny][nx] == '#') {
                        g[ny][nx] = 'x';
                        stack.push_back({ny, nx});
                    }
                }
            }
            largest = std::max(largest, area);
        }
    std::cout << "islands " << islands << ", largest " << largest << '\n';
}
```

```hint
Scan the grid; each unvisited land cell starts a new island, which you flood-fill to mark it visited and
measure its area.
```

```hint
Use an explicit stack (or queue) instead of recursion: a recursive DFS over a million cells can overflow
the default 8 MB stack. Mark cells when you **push** them, not when you pop, so no cell is pushed twice.
```

```stdin
4 5
##...
##..#
..#..
...##
```

```expected
islands 4, largest 4
```

```stdin
2 3
...
...
```

```expected
islands 0, largest 0
```

```stdin
3 3
#.#
.#.
#.#
```

```expected hidden
islands 5, largest 1
```
:::

:::exercise Follow-up: islands with land added online {hard}
"Now the grid starts as all water, and cells turn into land one at a time. After each addition, report the
number of islands." Recomputing with a flood fill each time is `O(R * C)` per step; the interviewer wants
near-constant time per addition.

**Input:** `R C K`, then `K` lines `row col` (0-based; a cell may be added more than once, which changes
nothing). `R * C <= 10^6`, `K <= 2 * 10^5`.

**Output:** the island count after each addition, separated by spaces, on one line.

```cpp starter
#include <iostream>

int main() {
    int r, c, k;
    std::cin >> r >> c >> k;
    for (int i = 0; i < k; ++i) {
        int y, x;
        std::cin >> y >> x;
        std::cout << (i ? " " : "") << i + 1;
    }
    std::cout << '\n';
}
```

```cpp solution
#include <iostream>
#include <numeric>
#include <vector>

struct DSU {
    std::vector<int> parent, size;
    explicit DSU(int n) : parent(n), size(n, 1) { std::iota(parent.begin(), parent.end(), 0); }
    int find(int x) {
        while (parent[x] != x) {
            parent[x] = parent[parent[x]];   // path halving
            x = parent[x];
        }
        return x;
    }
    bool unite(int a, int b) {
        a = find(a);
        b = find(b);
        if (a == b) return false;
        if (size[a] < size[b]) std::swap(a, b);
        parent[b] = a;
        size[a] += size[b];
        return true;
    }
};

int main() {
    int r, c, k;
    std::cin >> r >> c >> k;
    DSU dsu(r * c);
    std::vector<char> land(static_cast<std::size_t>(r) * c, 0);
    int islands = 0;
    const int dr[] = {1, -1, 0, 0}, dc[] = {0, 0, 1, -1};
    for (int i = 0; i < k; ++i) {
        int y, x;
        std::cin >> y >> x;
        int id = y * c + x;
        if (!land[id]) {
            land[id] = 1;
            ++islands;                                  // a new island of one cell...
            for (int d = 0; d < 4; ++d) {
                int ny = y + dr[d], nx = x + dc[d];
                if (ny >= 0 && ny < r && nx >= 0 && nx < c && land[ny * c + nx] && dsu.unite(id, ny * c + nx))
                    --islands;                          // ...merged with each distinct neighbouring island
            }
        }
        std::cout << (i ? " " : "") << islands;
    }
    std::cout << '\n';
}
```

```hint
Union-find (disjoint set union): each addition creates a new set (`islands + 1`), and each union with a
**different** neighbouring set merges two islands (`islands - 1`).
```

```hint
With union by size and path compression (or halving), each operation is effectively constant time
(inverse Ackermann). Don't forget the duplicate addition case.
```

```stdin
3 3 4
0 0
0 1
1 2
2 1
```

```expected
1 1 2 3
```

```stdin
3 3 6
0 0
0 2
2 0
2 2
1 1
1 1
```

```expected
1 2 3 4 5 5
```

```stdin
2 3 6
0 0
1 2
0 2
0 1
1 0
1 1
```

```expected hidden
1 2 2 1 1 1
```
:::

:::quiz
The flood fill pushes `{ny, nx}` into `std::vector<std::pair<int, int>> stack` while it holds the
reference `auto [y, x] = stack.back();` from earlier in the iteration. Is that a bug?

- [ ] Yes: `push_back` may reallocate and `y`, `x` dangle
- [x] No: `auto [y, x] = ...` copies the pair, and the code pops before pushing anyway
- [ ] Yes: structured bindings can't be used with `std::pair`
- [ ] No, because `std::vector` never reallocates on `push_back`

`auto [y, x] = stack.back();` declares a hidden **copy** of the pair, and `y`, `x` refer into that copy.
With `auto& [y, x]` it would be a reference into the vector, and a later `push_back` could invalidate it.
(The code also pops first, which would make the reference dangle immediately.)
:::

## Round 3: shortest transformation

:::exercise Word ladder {medium}
Transform `begin` into `end` by changing one letter at a time; every intermediate word (and `end`) must be
in the dictionary. Return the number of words in the shortest such sequence, counting both ends, or `0` if
impossible. `begin` need not be in the dictionary.

**Input:** `begin end`, then `n`, then `n` dictionary words (all words the same length `L <= 10`,
lowercase; `n <= 5000`).

**Output:** the length.

**Example:** `hit cog` with `hot dot dog lot log cog` gives `5` (`hit hot dot dog cog`).

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string begin, end;
    int n;
    std::cin >> begin >> end >> n;
    std::vector<std::string> dict(n);
    for (auto& w : dict) std::cin >> w;
    std::cout << 0 << '\n';
}
```

```cpp solution
#include <iostream>
#include <queue>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

int main() {
    std::string begin, end;
    int n;
    std::cin >> begin >> end >> n;
    std::unordered_set<std::string> dict;
    for (int i = 0; i < n; ++i) {
        std::string w;
        std::cin >> w;
        dict.insert(w);
    }
    if (!dict.count(end)) {
        std::cout << 0 << '\n';
        return 0;
    }
    std::unordered_map<std::string, int> dist{{begin, 1}};
    std::queue<std::string> q;
    q.push(begin);
    while (!q.empty()) {
        std::string w = q.front();
        q.pop();
        if (w == end) {
            std::cout << dist[w] << '\n';
            return 0;
        }
        int d = dist[w];
        for (std::size_t i = 0; i < w.size(); ++i) {
            std::string next = w;
            for (char ch = 'a'; ch <= 'z'; ++ch) {
                if (ch == w[i]) continue;
                next[i] = ch;
                if (dict.count(next) && !dist.count(next)) {
                    dist[next] = d + 1;
                    q.push(next);
                }
            }
        }
    }
    std::cout << 0 << '\n';
}
```

```hint
Words are vertices, one-letter changes are edges, all edges have the same cost: breadth-first search
from `begin` finds the shortest path.
```

```hint
Don't compare every pair of words (`O(n^2 L)`). Generate the `25 * L` neighbours of a word by changing one
letter at a time, and look each one up in a hash set.
```

```stdin
hit cog
6
hot dot dog lot log cog
```

```expected
5
```

```stdin
hit cog
5
hot dot dog lot log
```

```expected
0
```

```stdin
a c
3
a b c
```

```expected hidden
2
```

```stdin
abc abc
1
abc
```

```expected hidden
1
```
:::

:::exercise Follow-up: print the ladder {hard}
"Now return an actual shortest ladder. If there are several, return the lexicographically smallest one,
comparing the sequences word by word."

**Input:** as before. **Output:** the words of the ladder separated by spaces, or `none`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string begin, end;
    int n;
    std::cin >> begin >> end >> n;
    std::vector<std::string> dict(n);
    for (auto& w : dict) std::cin >> w;
    std::cout << "none\n";
}
```

```cpp solution
#include <iostream>
#include <queue>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

int main() {
    std::string begin, end;
    int n;
    std::cin >> begin >> end >> n;
    std::unordered_set<std::string> dict;
    for (int i = 0; i < n; ++i) {
        std::string w;
        std::cin >> w;
        dict.insert(w);
    }
    if (!dict.count(end)) {
        std::cout << "none\n";
        return 0;
    }
    dict.insert(begin);
    // BFS from the END, so that dist[w] = steps from w to end.
    std::unordered_map<std::string, int> dist{{end, 0}};
    std::queue<std::string> q;
    q.push(end);
    auto neighbours = [&](const std::string& w, auto&& visit) {
        for (std::size_t i = 0; i < w.size(); ++i) {
            std::string next = w;
            for (char ch = 'a'; ch <= 'z'; ++ch) {
                if (ch == w[i]) continue;
                next[i] = ch;
                if (dict.count(next)) visit(next);
            }
        }
    };
    while (!q.empty()) {
        std::string w = q.front();
        q.pop();
        neighbours(w, [&](const std::string& nb) {
            if (!dist.count(nb)) {
                dist[nb] = dist[w] + 1;
                q.push(nb);
            }
        });
    }
    if (!dist.count(begin)) {
        std::cout << "none\n";
        return 0;
    }
    // Walk forward, always taking the smallest neighbour that is one step closer to the end.
    std::string cur = begin;
    std::cout << cur;
    while (cur != end) {
        std::string best;
        neighbours(cur, [&](const std::string& nb) {
            auto it = dist.find(nb);
            if (it != dist.end() && it->second == dist[cur] - 1 && (best.empty() || nb < best)) best = nb;
        });
        cur = best;
        std::cout << ' ' << cur;
    }
    std::cout << '\n';
}
```

```hint
Run the BFS **backwards** from `end` to get, for every word, its distance to the end. A step from `w` to
`v` lies on some shortest ladder exactly when `dist[v] == dist[w] - 1`.
```

```hint
Then walk forward from `begin`, at each step choosing the alphabetically smallest neighbour that is one
step closer. Word-by-word lexicographic order is decided by the first differing word, so this greedy choice
is optimal.
```

```stdin
hit cog
6
hot dot dog lot log cog
```

```expected
hit hot dot dog cog
```

```stdin
red tax
6
ted tex red tax tad den
```

```expected
red ted tad tax
```

```stdin
hit cog
5
hot dot dog lot log
```

```expected hidden
none
```

```stdin
aaa ccc
7
aab abb bbb aca acc ccc bac
```

```expected hidden
aaa aca acc ccc
```
:::

:::quiz
Your BFS stores `std::unordered_map<std::string, int> dist` and you write `if (dist[next] == 0) ...` to
test "not visited yet". What goes wrong?

- [ ] Nothing: absent keys read as 0
- [x] Every lookup of an unvisited word **inserts** it with value 0, so the map fills with junk, and a
  real distance of 0 (the start) is indistinguishable from "unvisited"
- [ ] It doesn't compile, because `operator[]` returns a const reference
- [ ] It throws `std::out_of_range` for absent keys

Use `contains` / `count` / `find` for membership. Using a sentinel like `-1` in a vector indexed by word id
is the faster alternative.
:::
