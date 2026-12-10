---
title: Tries
summary: Prefix trees for interview problems - an index-based trie in a vector (no pointers, no leaks), insert, search and prefix queries in O(length), storing extra data at nodes, and trie-guided backtracking for searching many words on a grid at once.
---

A **trie** (prefix tree) stores a set of strings so that every string's characters spell a path from the
root. All strings with a common prefix share that path, which makes "which words start with `p`?" and
"is any word a prefix of `s`?" cost `O(|p|)` regardless of how many words are stored. Interviews use tries
for autocomplete, dictionaries, word games and as a pruning structure for backtracking. (Aho-Corasick and
the string-algorithm side are in the **Algorithms** track, module 7.)

## An interview-grade trie in C++

The textbook node holds `TrieNode* children[26]` allocated with `new`, which raises the ownership question
again (and a recursive destructor). The cleanest C++ is a **vector of nodes** with integer child indices:
contiguous memory, no manual deletion, trivially copyable.

```cpp run
#include <array>
#include <iostream>
#include <string>
#include <vector>

class Trie {
public:
    Trie() : nodes_(1) {}                        // node 0 is the root

    void insert(const std::string& word) {
        int cur = 0;
        for (char c : word) {
            int& child = nodes_[cur].next[c - 'a'];
            if (child == 0) {                    // 0 doubles as "no child": the root is never a child
                child = static_cast<int>(nodes_.size());
                nodes_.emplace_back();           // may reallocate: `child` is used before this line only
            }
            cur = nodes_[cur].next[c - 'a'];
            ++nodes_[cur].passing;               // how many words go through this node
        }
        ++nodes_[cur].ending;
    }

    bool search(const std::string& word) const { int n = find(word); return n >= 0 && nodes_[n].ending > 0; }
    int countPrefix(const std::string& prefix) const {
        int n = find(prefix);
        return n < 0 ? 0 : (n == 0 ? total() : nodes_[n].passing);
    }

private:
    struct Node {
        std::array<int, 26> next{};
        int passing = 0, ending = 0;
    };
    std::vector<Node> nodes_;

    int find(const std::string& s) const {       // node index for s, or -1
        int cur = 0;
        for (char c : s) {
            cur = nodes_[cur].next[c - 'a'];
            if (cur == 0) return -1;
        }
        return cur;
    }
    int total() const {
        int t = 0;
        for (int child : nodes_[0].next) if (child) t += nodes_[child].passing;
        return t;
    }
};

int main() {
    Trie t;
    for (std::string w : {"apple", "app", "apply", "ape", "bat"}) t.insert(w);
    std::cout << std::boolalpha << t.search("app") << ' ' << t.search("appl") << '\n';
    std::cout << t.countPrefix("ap") << ' ' << t.countPrefix("appl") << ' ' << t.countPrefix("c") << '\n';
}
```

```output
true false
4 2 0
```

> **Pitfall:** In `insert`, `int& child` refers into `nodes_`. After `nodes_.emplace_back()` reallocates,
> that reference dangles. The code above only reads `nodes_[cur].next[...]` again **after** the
> `emplace_back`, through a fresh index. Mention this when you write it: it is exactly the iterator
> invalidation pitfall from module 1, and interviewers notice.

**Costs to state:** insert and search are `O(L)` for a word of length `L`; memory is `O(total characters ×
alphabet)` in the worst case (each node stores 26 integers). For large alphabets (Unicode, arbitrary
bytes), store children in a `std::map<char, int>` or a sorted small vector instead.

## Storing data at nodes

Most trie problems are solved by what you store at each node:

| Store | Answers |
| --- | --- |
| `ending` count | is this exact word present? how many times? |
| `passing` count | how many words start with this prefix? |
| the word itself (or its index) at the end node | which word ends here (used in word search) |
| the 3 smallest words in the subtree | autocomplete suggestions without a DFS |
| the minimum / maximum value below | prefix queries over weighted words |

## Tries as pruning: many words on a grid

*"Given a letter grid and a dictionary, find every dictionary word that can be traced through adjacent
cells without reusing a cell."* Searching each word separately repeats the same exploration for every
word with a shared prefix. Instead, build a trie of the dictionary and run **one** backtracking DFS from
every cell, walking the trie alongside the grid: the moment the current path isn't a prefix of any word, the
trie has no child and the DFS stops. Two refinements interviewers like: record a found word and clear its
end marker (so it is reported once), and prune trie leaves whose words were all found.

:::quiz
A trie holds 10⁵ words of total length 10⁶ over lowercase letters, with nodes as `std::array<int, 26>`. Which
bound on the number of nodes is correct?

- [ ] At most 26
- [ ] At most 10⁵
- [x] At most 10⁶ + 1
- [ ] At most 26¹⁰

Each inserted character creates at most one node, plus the root. Shared prefixes make it smaller in practice.
:::

:::quiz
Which question does a trie answer **more efficiently** than a sorted vector of the words with binary search?

- [ ] Is `w` in the set?
- [ ] How many words start with prefix `p`?
- [x] For a long text, which dictionary words are prefixes of the text starting at position `i`, for every `i`?
- [ ] Neither; they are always equivalent

A sorted vector answers membership and prefix counts in `O(L log n)` with two binary searches, which is fine.
Walking a trie along the text finds all dictionary prefixes at position `i` in one pass of length at most the
longest word, without a separate search per candidate length.
:::

## How to recognize this pattern

- "Prefix", "starts with", "autocomplete", "suggestions" → trie (or sorted vector + binary search; say
  both).
- "Replace each word by its shortest root", "longest word built one letter at a time" → walk the trie
  along each word.
- "Find all dictionary words in a grid / in a text" → trie-guided DFS, or Aho-Corasick for text.
- "Maximum XOR of two numbers" → a binary trie over the bits (**Algorithms** track).

## Exercises

:::exercise Replace with roots {easy}
**Input:** `n` and `n` lowercase **roots** on the first line(s), then one line with a sentence of lowercase
words separated by single spaces.

**Output:** the sentence with every word replaced by the **shortest** root that is a prefix of it (words
with no root prefix stay unchanged).

**Example:** roots `cat bat rat`, sentence `the cattle was rattled by the battery` prints
`the cat was rat by the bat`.

Build a trie of the roots; for each word, walk the trie and stop at the first node where a root ends.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> roots(n);
    for (auto& r : roots) std::cin >> r;
    std::string word;
    bool first = true;
    while (std::cin >> word) {
        std::cout << (first ? "" : " ") << word;
        first = false;
    }
    std::cout << '\n';
}
```

```cpp solution
#include <array>
#include <iostream>
#include <string>
#include <vector>

struct Node {
    std::array<int, 26> next{};
    bool end = false;
};

int main() {
    int n;
    std::cin >> n;
    std::vector<Node> trie(1);
    for (int i = 0; i < n; ++i) {
        std::string r;
        std::cin >> r;
        int cur = 0;
        for (char c : r) {
            if (trie[cur].next[c - 'a'] == 0) {
                trie[cur].next[c - 'a'] = static_cast<int>(trie.size());
                trie.emplace_back();
            }
            cur = trie[cur].next[c - 'a'];
        }
        trie[cur].end = true;
    }
    std::string word;
    bool first = true;
    while (std::cin >> word) {
        std::string out = word;
        int cur = 0;
        for (std::size_t i = 0; i < word.size(); ++i) {
            cur = trie[cur].next[word[i] - 'a'];
            if (cur == 0) break;
            if (trie[cur].end) {
                out = word.substr(0, i + 1);
                break;
            }
        }
        std::cout << (first ? "" : " ") << out;
        first = false;
    }
    std::cout << '\n';
}
```

```stdin
3 cat bat rat
the cattle was rattled by the battery
```

```expected
the cat was rat by the bat
```

```stdin
3 a b c
aadsfasf absbs bbab cadsfafs
```

```expected
a a b c
```

```stdin
2 catt cat
cattle cat ca dog
```

```expected hidden
cat cat ca dog
```
:::

:::exercise Search suggestions {medium}
A search box suggests products as the user types.

**Input:** `n` and `n` lowercase product names, then the search word on its own line.
(`1 ≤ n ≤ 10⁴`, names and the search word have at most 100 letters.)

**Output:** for each prefix of the search word (after typing 1 letter, 2 letters, ...), one line with the
**three lexicographically smallest** products that start with that prefix, separated by spaces (fewer if
there aren't three); `-` if there are none. Duplicate product names count separately.

**Example:** products `mobile mouse moneypot monitor mousepad`, search `mouse` prints

```text
mobile moneypot monitor
mobile moneypot monitor
mouse mousepad
mouse mousepad
mouse mousepad
```

Either store the three smallest words at every trie node, or sort the products and binary search
(`std::lower_bound`) for each prefix. Be ready to explain both.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> products(n);
    for (auto& p : products) std::cin >> p;
    std::string search;
    std::cin >> search;
    for (std::size_t i = 0; i < search.size(); ++i) std::cout << "-\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> products(n);
    for (auto& p : products) std::cin >> p;
    std::string search;
    std::cin >> search;
    std::sort(products.begin(), products.end());
    std::string prefix;
    for (char c : search) {
        prefix += c;
        auto it = std::lower_bound(products.begin(), products.end(), prefix);   // first product >= prefix
        std::vector<std::string> shown;
        for (; it != products.end() && shown.size() < 3 && it->compare(0, prefix.size(), prefix) == 0; ++it)
            shown.push_back(*it);
        if (shown.empty()) std::cout << "-";
        for (std::size_t i = 0; i < shown.size(); ++i) std::cout << (i ? " " : "") << shown[i];
        std::cout << '\n';
    }
}
```

```hint
In sorted order, all products with a given prefix are contiguous, and the first one is
`lower_bound(prefix)`. Take up to three while they still start with the prefix.
```

```stdin
5 mobile mouse moneypot monitor mousepad
mouse
```

```expected
mobile moneypot monitor
mobile moneypot monitor
mouse mousepad
mouse mousepad
mouse mousepad
```

```stdin
1 havana
tatiana
```

```expected
-
-
-
-
-
-
-
```

```stdin
6 bags baggage banner box cloths bag
bags
```

```expected hidden
bag baggage bags
bag baggage bags
bag baggage bags
bags
```

```stdin
4 aa aa ab aa
aab
```

```expected hidden
aa aa aa
aa aa aa
-
```
:::

:::exercise Word search on a board {hard}
Find every dictionary word that can be spelled on a letter grid by moving between horizontally or
vertically adjacent cells, using each cell at most once per word.

**Input:** `R C` (`1 ≤ R, C ≤ 12`), then `R` lines of `C` lowercase letters, then `n` (`1 ≤ n ≤ 3·10⁴`)
and `n` lowercase words of length 1 to 10 (words may repeat).

**Output:** the distinct words found, in lexicographic order, one per line; or `none`.

**Example:**

```text
4 4
oaan
etae
ihkr
iflv
4 oath pea eat rain
```

prints `eat` and `oath`.

Searching each word separately repeats work for every shared prefix; build a trie of the words and run one
backtracking DFS from each cell, following the trie. The hidden tests include a board full of one letter
with many words that share long prefixes.

**Follow-up:** Prune: remove a trie leaf once its word is found, so later searches skip dead branches. How
much does that save on the all-same-letter board?

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int R, C;
    std::cin >> R >> C;
    std::vector<std::string> board(R);
    for (auto& row : board) std::cin >> row;
    int n;
    std::cin >> n;
    std::vector<std::string> words(n);
    for (auto& w : words) std::cin >> w;
    std::cout << "none\n";
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <iostream>
#include <string>
#include <vector>

struct Node {
    std::array<int, 26> next{};
    int word = -1;                 // index of the word ending here, or -1
};

std::vector<Node> trie(1);
std::vector<std::string> board, words, found;
int R, C;

void dfs(int r, int c, int node) {
    char ch = board[r][c];
    int nxt = trie[node].next[ch - 'a'];
    if (nxt == 0) return;                          // no word continues this way: prune
    if (trie[nxt].word >= 0) {
        found.push_back(words[trie[nxt].word]);
        trie[nxt].word = -1;                       // report each word once
    }
    board[r][c] = '#';                             // mark the cell as used on this path
    const int dr[] = {1, -1, 0, 0}, dc[] = {0, 0, 1, -1};
    for (int d = 0; d < 4; ++d) {
        int nr = r + dr[d], nc = c + dc[d];
        if (nr >= 0 && nr < R && nc >= 0 && nc < C && board[nr][nc] != '#') dfs(nr, nc, nxt);
    }
    board[r][c] = ch;                              // backtrack
}

int main() {
    std::cin >> R >> C;
    board.resize(R);
    for (auto& row : board) std::cin >> row;
    int n;
    std::cin >> n;
    words.resize(n);
    for (int i = 0; i < n; ++i) {
        std::cin >> words[i];
        int cur = 0;
        for (char ch : words[i]) {
            if (trie[cur].next[ch - 'a'] == 0) {
                trie[cur].next[ch - 'a'] = static_cast<int>(trie.size());
                trie.emplace_back();
            }
            cur = trie[cur].next[ch - 'a'];
        }
        trie[cur].word = i;
    }
    for (int r = 0; r < R; ++r)
        for (int c = 0; c < C; ++c) dfs(r, c, 0);
    std::sort(found.begin(), found.end());
    if (found.empty()) std::cout << "none\n";
    for (const auto& w : found) std::cout << w << '\n';
}
```

```hint
Walk the trie **with** the DFS: the recursive call carries the trie node for the path so far. If the next
letter has no trie child, return immediately.
```

```hint
Temporarily overwrite the current cell (for example with `#`) to mark it as used, and restore it when the
call returns. Clear a word's marker when you find it, so duplicates aren't reported.
```

```stdin
4 4
oaan
etae
ihkr
iflv
4 oath pea eat rain
```

```expected
eat
oath
```

```stdin
2 2
ab
cd
3 abcb abdc acdb
```

```expected
abdc
acdb
```

```stdin
1 1
a
3 a a b
```

```expected hidden
a
```

```stdin
3 3
abc
aed
afg
6 abcdefg gfedcbaaa eaabcdgfa befa dgc ade
```

```expected hidden
abcdefg
befa
eaabcdgfa
gfedcbaaa
```

```stdin
12 12
aaaaaaaaaaaa
aaaaaaaaaaaa
aaaaaaaaaaaa
aaaaaaaaaaaa
aaaaaaaaaaaa
aaaaaaaaaaaa
aaaaaaaaaaaa
aaaaaaaaaaaa
aaaaaaaaaaaa
aaaaaaaaaaaa
aaaaaaaaaaaa
aaaaaaaaaaaa
3000
aaaaaaba aaabaa aaabba aaaabaa aaaabaa aaaabb aaaabaa aaaaaaaaba aaaaaaaaab aaaaaaaaaa aaaaaaaa aaaaaaaaaa aaaaaaaa aaaaaab aaaaaaaaaa aaaaaaaa aaaaaaba aaaaaabb aaabbb aaaaaaaaaa
aaaaaaaaaa aaabba aaaaab aaaaaaaa aaaaabba aaaaaaabaa aaaaaaab aaaaaaaaa aaaabb aaaaaaaaaa aaaaaaaab aaaaaaaa aaaaaaa aaaaaaa aaaaaaabb aaaabb aaaaaaaaaa aaaaaaabbb aaaaaaaaa aaaaaa
aaaaaaaaa aaaaaaaab aaaaaaaaaa aaaaaaabaa aaaaaaa aaaaaab aaaaaaaaab aaabbb aaaaaaaaa aaaabbb aaaaaba aaaaaaabab aaaaaaaaaa aaaaaaba aaaaaaaaab aaaaabb aaabbb aaaaaab aaaaaaaa aaaaaba
aaaaaaba aaaaaaaaa aaaaaa aaaaaaa aaaaaaa aaaaabbb aaaaaa aaaaba aaaaaaaaaa aaaaaaaa aaaaba aaaabab aaaaaaaabb aaaaaaaaaa aaaabbb aaaaaaaaaa aaaaaaaaa aaaaaba aaaaaaabba aaaaaaaaab
aaabaa aaaaaaaaa aaaaaaaa aaaaaaaaaa aaaaaaaaba aaaaaaaba aaaaaaaaa aaaaaaba aaaaaaa aaaaaaa aaaaaaba aaaaaa aaaaaaaaa aaaaaaaaa aaaaaaaa aaaaaab aaaaaa aaaaaaaa aaaaaabbb aaaaaaaaaa
aaaaab aaaaba aaaaaaaab aaaaaaa aaaaabaa aaaaaabaa aaaaaaab aaaaaa aaaaab aaaaaaaa aaaaba aaaaabb aaaaaaaabb aaaaaaaabb aaaaaa aaaaba aaaaaabbb aaaaaaaaaa aaaaaaa aaaaaaa
aaaaaaaa aaaaaaaa aaaaabb aaaaaaaaba aaaaaaaab aaaaaabbb aaaaaaaaaa aaaaaa aaaaaaab aaaaaabba aaaaaba aaaaaaa aaaaaaabab aaaaaaaa aaaaaaaaaa aaaaaaaa aaaaaaa aaaaaa aaaaaaaaaa aaaaab
aaaaaa aaaaaaaab aaaaabaa aaaaaaabba aaaaaaaa aaaaaaaaa aaaaaabba aaaaaaaaaa aaaaaaab aaaaaaaaab aaaaaa aaaaaabb aaaaaaaaab aaaaaaaaa aaaaba aaaaaabba aaaaaaaaaa aaaaaaaa aaaaaaa aaaaaab
aaaaaaa aaaaaabb aaaaaaaab aaaaaaaaa aaaaaabb aaaaaaaaa aaaaabbb aaaaab aaaaaaaa aaaaaaaaa aaaaaaabbb aaaaaa aaaaaa aaaaaab aaaaaaaaaa aaaaaaaa aaaaaa aaaaaaaaaa aaaaaaaaa aaaaaaaabb
aaaaab aaaaaaaab aaaaaaab aaaaaaabb aaaaaaaaaa aaaaaa aaaaaaa aaaaaaaabb aaaaaaaaa aaaaaaa aaaaaaa aaaaaabb aaaaaaaaab aaaaaaaaa aaaaaaaabb aaaaabbb aaaaaab aaaaaaa aaaaaaaaa aaaaaaaaa
aaaabbb aaabbb aaaaaaa aaaaaaabaa aaaaaa aaaaaabb aaaaba aaaaaaaaa aaaaaaaabb aaaaaaaa aaaaaaaaa aaaaaaaaa aaaabb aaaaaa aaaaaaaaa aaaaaabbb aaaaaaaab aaaaaaaaba aaaaaaab aaaaaab
aaaaaa aaaaaaaaab aaaaaaaba aaaaaba aaaabb aaaaaaab aaaaaba aaaaaaaa aaaaaaab aaaaaab aaaaab aaaabb aaaaaaaa aaabab aaaaaaaaaa aaaaaab aaaaaabab aaaaaa aaaaaa aaabaa
aaaaaaaaab aaaaaaaa aaaaaaab aaaaaaaa aaaaaa aaaaaaaaa aaaaaaaa aaaaaaaba aaaaaa aaaaaaaabb aaaaaaaaa aaaaaaaaba aaaaaaa aaabba aaaaaaaba aaaabbb aaaaaab aaaaaaaab aaaaaaab aaaaaaab
aaaaaaa aaaaaaa aaaaaaa aaaaabba aaaaaaaaab aaaaba aaaaaaaaa aaaaaaaa aaaaaab aaaaaaaabb aaabaa aaaaaaaa aaaaba aaaaaaaaab aaaaaaaaa aaaaaaaaaa aaaabba aaaaaabaa aaaaaaa aaaaaaaa
aaaaaaab aaaaab aaaaaaaaa aaaaaa aaaaaaaaa aaaabab aaabbb aaaaaaa aaaaaaaaba aaaaaaaaaa aaaaaab aaaaaaa aaaaaaaaa aaaaaaa aaaaaa aaaaabaa aaaaaaa aaaaaaaaba aaaaaaaaab aaaaaaaabb
aaaaaa aaabab aaaaaaaaaa aaaaaaaaab aaaaaabb aaaaaaaa aaaaaaaaaa aaaaabb aaaaaaa aaaaaaaaaa aaaaaaa aaaaaaaab aaaaaaaaa aaaaaaaaa aaaaaaba aaaaaa aaaaaaaaa aaaabba aaaaaaab aaaaaab
aaaaaaa aaaaaaaa aaaaaba aaaaaaab aaaaaaa aaaaaaabba aaaaaaaa aaaaaaab aaaaaabb aaaaaa aaaaaab aaaaaaaaab aaaaaaaaaa aaaaab aaaaaaaaaa aaaaaaaaa aaaaaaa aaaaaaa aaaaaaaaab aaaaaa
aaaaaaaaa aaaaaab aaaaaaa aaaaaaa aaaabb aaaaaabb aaaaaaaaaa aaaaaaa aaabaa aaaaaaa aaaaaaa aaaaaaa aaaaaaaaba aaaaabab aaaaaaaaa aaaaaa aaaaaab aaaaabb aaaaab aaaaaaaaab
aaaaaab aaaaaab aaaaaaa aaaaaabb aaaaaaaba aaaaaaaaaa aaaaaaaaa aaaaab aaaaaaa aaaaab aaaabaa aaaaaaa aaabba aaaaabb aaaaaaaa aaaaabbb aaaaab aaaaaaaaaa aaaaabab aaaaaaabba
aaaaaaaaab aaaaaaa aaaaba aaaaab aaaaaa aaaaaaa aaaaaaaaab aaaaaaaaba aaaaaaa aaaaaba aaaaaaaa aaaaaaaaa aaaaaa aaaaaa aaaaaaab aaaaaaaaba aaaaaaaab aaaaaaaaaa aaaaaaaaa aaaaaaaaa
aaaaaaab aaaaaaaab aaaaaaaa aaaaaaaa aaaaaaa aaaaaaaa aaaaaaaab aaaaaaaa aaaaaaaa aaaaaabb aaabba aaaaaaaaab aaaabb aaaabb aaaaaaa aaaaaaaaa aaaaaaaa aaaaaaaba aaaaaaaa aaaaaaaaa
aaaaaa aaaaaaaaba aaaaaaaaa aaabaa aaaaaaa aaaaaaaaaa aaaaaaaaba aaaaaaab aaaaaaaab aaaaaaabab aaaaaaaa aaaaaaaab aaaaaaaab aaaabb aaaaaaaabb aaaaaaa aaaaaaa aaaaaaaaab aaaaaaaaa aaaaaabb
aaaaaab aaaaaaaa aaaaaaa aaaaab aaaaaab aaaaaaaaa aaaaaabab aaaaaaaba aaaaaaaaaa aaaaab aaaaaaaa aaaaaaaaa aaaaaaa aaaaaaaaab aaaaaaa aaaabaa aaaaaaaa aaaaabb aaaaaaabba aaaaaaaba
aaaaaaaabb aaaaaaaaaa aaaaaaaa aaaaaaaa aaaaaaaba aaabab aaaaaaaaa aaaaaaaba aaaaaaab aaaaaaaabb aaaaaaaa aaaaabbb aaaaaaaaa aaaaaaab aaaaaaa aaaaaa aaaaaaaa aaaaaaaabb aaaaaaabba aaaaba
aaaaaaaaaa aaaaaaaaaa aaaaaa aaaaaab aaabab aaaaaaaaab aaaaaaa aaaaaa aaaaaabaa aaaaaaaaa aaaaaaaba aaaaaaaaa aaaaaaaaba aaaabaa aaaaaa aaaaaabab aaaabaa aaaaaaaa aaaaaaaaa aaaaaa
aaaaaaaab aaaaaaaaba aaaaaaab aaaaaaaaa aaaaaabb aaaaaaaaa aaaaaaab aaaaabaa aaaaaaaaab aaaaaaa aaaaaaaaa aaaaaaaabb aaaaab aaaaaaaa aaaabaa aaaaaaaa aaaaabba aaaaaaa aaaaaaaaa aaaaaaa
aaaaaaaaa aaaaaaabaa aaaaaaaab aaaaaaaaa aaaaabb aaaaaaaaab aaaaaaaaaa aaaaaaaaa aaaaaaaa aaaaba aaaaaaaa aaaaba aaaaaaab aaaaaa aaaaaaaaba aaaaaaab aaaaab aaaaaaaaa aaaaaa aaabba
aaaaaa aaaaaaa aaaaaaa aaaaaab aaaaaaab aaaaaaaaaa aaaaba aaaaaab aaaaaa aaaaaaab aaaaaabbb aaaaaaa aaaaaab aaaaaaa aaaaaaaaaa aaaaaabaa aaaaaaaab aaaaaaa aaaaaa aaaaaaaa
aaaaaaaba aaaaaaaa aaaaaaaaa aaaaaaab aaaaaab aaaaab aaaaaaaaa aaaaaaaaaa aaaaabab aaaaaaaaa aaaabbb aaaabaa aaaaaaaaa aaaaaabab aaaaaabab aaaaaaaaaa aaaaaaaaaa aaaaaaaabb aaaaaaa aaaaaaaaaa
aaabab aaaaaaab aaabba aaaaaaab aaaaba aaaaaaaa aaaaaaaaba aaaaaaaa aaaaaaabab aaaaaaaaa aaaaaa aaaaab aaaaaaaaaa aaaaabab aaaaaa aaaabab aaaaaaaaa aaabaa aaaaabb aaaabba
aaaaaabbb aaaaaab aaaaaaaaab aaaaaaabab aaaaaaa aaaaaa aaaaaaaaab aaaaaaaaa aaaaaaa aaaaaaaaa aaaabb aaaaaaaaba aaaaaaabaa aaaaabba aaabab aaaaaaaaba aaaaaaaabb aaaaaaaaab aaaabba aaaaaaabb
aaaaaaaaab aaaaaaaaa aaaaaaa aaaaaaa aaaaaaaaaa aaaaaa aaaaaab aaaaaaaab aaaaaaa aaaaab aaaaaabbb aaaaab aaaaaaaa aaaaaaa aaaaaaaaa aaaaaaaba aaaaaaaaa aaaaaaaabb aaaaaaabbb aaaaaaab
aaaaaaaa aaaaaaaaaa aaaaabbb aaaaaaba aaaaaaaaa aaaaaaaaab aaaaaaba aaaaaaaab aaaaaaaaaa aaaaaaab aaaaaaaaaa aaaaaaaaa aaaaabba aaaaab aaaaaaaa aaaaaaaaab aaaaaaaaa aaaaaaaaa aaaaaab aaaaabaa
aaaaaaab aaaaaaa aaaaaaaaba aaabab aaabab aaaaaaaaa aaaaaaa aaaaaaaaaa aaaaaaaaba aaaaaaa aaaabb aaaaaaaaaa aaabaa aaaaaaaa aaaaaa aaaaaaabab aaaaaaaaaa aaaaba aaaaaaaaa aaaaab
aaaaaa aaaaaaaa aaaaaaaaab aaaaba aaaaaaaab aaaaaaaaa aaaaaab aaaabbb aaaaab aaaaaaaa aaabba aaaaaaabb aaaaaaba aaaaabaa aaaaaba aaaaaaaaaa aaaaaaaab aaaaaabb aaaaaaaabb aaaaaaaaab
aaaaaab aaaaaaaaaa aaaaaaaaa aaaaaaabba aaaaaaaaba aaaaaaaab aaaaabb aaaabaa aaaaaabb aaaaaaaa aaaaaaaba aaaaab aaaaaabab aaaaaaba aaaaaaab aaaaba aaaaaaba aaaaaaaaaa aaaaaaaabb aaaaaaaaa
aaaaaa aaaaaaaaaa aaaaaaba aaaaaaaaa aaaaaaaaba aaaaaaaa aaaaaaaab aaaaaaaaba aaaaaaaab aaaaaab aaaaabb aaaaaaaba aaaaaaa aaaaaaaaa aaaaaaaaaa aaaaaab aaaaaab aaaaaa aaaaabb aaaabab
aaaaaaaaa aaaaaaaa aaaaab aaaabb aaaaaaaab aaaaaab aaaaaabba aaaaaaaaa aaaaaaaba aaaaabba aaaaaa aaaaaaabb aaaaaab aaaaaaaaab aaaaaab aaaaaaa aaaaaaaaab aaaaaab aaaabb aaaaaaaba
aaaaaaa aaaaaaaaa aaabba aaaaaaa aaaaaa aaaaaaa aaaaaa aaaaabaa aaaaaaa aaaaabba aaaaaabbb aaaaaaaaba aaaaab aaaaaaaaaa aaaaaaaa aaaaaab aaaaaaaaab aaaabb aaaaaabb aaaaaaaa
aaaaaaaaba aaaaaab aaaaaaa aaaaaba aaaaaaaaa aaaaaaaaa aaaaaaaaab aaaaba aaaaaaaab aaaabb aaaaba aaaaaaaaab aaaaaab aaaaaa aaaaaab aaaaaabab aaaaaaaaaa aaaabb aaaaaaa aaaaaa
aaabaa aaaaaaab aaaaaaabb aaaaaaaba aaaaaaaaa aaaaab aaaaaaabb aaaabba aaaaaaaa aaaaaab aaaaaaaa aaaaaaaab aaaaab aaaaaaaa aaaaaaaab aaaaaaaaa aaaaaaaaab aaaaaaaaaa aaaaaaa aaaaaaabba
aaaabbb aaaaaaaabb aaaaabbb aaaaaaaaaa aaaaaaa aaaaaab aaaaaaaaa aaaaaaaaa aaaaaaaabb aaaaaaaa aaaaabb aaaaaaaab aaaaaa aaaaaabb aaaaaaaaba aaaaab aaaaaaaba aaaaaaa aaaaaaaaab aaaaaba
aaaaaabb aaaaaa aaaaaaaaa aaaaaa aaabbb aaaaaaaa aaabba aaaaaaaaa aaaaaa aaaaaaabbb aaaaaaba aaaaaaaaab aaaaab aaaaaaaaab aaaaaaaaaa aaaaabab aaaaaba aaaaaa aaaaaaaaab aaaaaaaaaa
aaaaaab aaaaaaa aaaaaaabb aaaaaaaba aaaabb aaaabb aaaaaaaab aaaaab aaaaaba aaaaaaaa aaaaaaab aaaaabb aaaaaab aaaaaa aaaaaaaab aaaaaaaaaa aaaaaba aaaaaaaba aaaaaaaa aaaaaaa
aaaaaaaaaa aaaaaaa aaaaaabbb aaaaaaaa aaaaab aaaaba aaabab aaaaaa aaaaaaabba aaaaaaaa aaaaaaab aaaaaaaa aaaaaaaab aaaaaa aaaaaaaab aaaaaaaab aaaaaaaab aaaaaaabb aaaaaaaaa aaaaaaaaab
aaaaaaa aaaaaaaabb aaaaaaaab aaaaaaabbb aaaaaaaaaa aaaaaaa aaaaabbb aaaabb aaaaaaaab aaaaaaaaaa aaaaaaaaaa aaaaaaaaba aaaaaba aaaaab aaaaaaaa aaaaaa aaaaaab aaaaab aaaaaaaaab aaaaab
aaaaaaaa aaaaaa aaaaaaaaa aaaaaab aaaaaaaabb aaaaaaaaa aaaaaaaaab aaaabb aaaaaaaa aaaaaaaa aaaaaa aaaaab aaaaaaaa aaaaaaaaa aaaaabbb aaaaaaaaab aaaaaaa aaaaaaaaab aaaaba aaaaaa
aaaaaaaaa aaaaaaaaaa aaaaaaabb aaaaaaaaa aaaaaaaab aaaaaaaaa aaaaaab aaaaaaabbb aaaaaaaaa aaaaaaaaba aaaaaaa aaaabb aaaaaa aaaaaaaaba aaaaaab aaaaabb aaaaab aaaaaaab aaaaaaaaaa aaaaab
aaaaaaa aaaaaaaab aaaaaaa aaaaaaaaab aaaaaaabb aaaaaaa aaaaaaabaa aaaaaaaaa aaaaaabb aaaaabb aaaaaaaaa aaaaaaa aaaaab aaaaaba aaaaaaaa aaaabaa aaabab aaaaaaaaa aaaaaaa aaaaaaaaa
aaaaaaaaaa aaaaaaab aaaaaaaaaa aaaaaabba aaaaaaaa aaaaaaaab aaaaaaaa aaabaa aaaaaaabbb aaaaaa aaaabb aaaaaaab aaaaaaba aaaaaaaaba aaaaaaa aaaaaab aaaaaaaaa aaaaaab aaaabab aaaabb
aaaaab aaaaaaa aaaaaaaaaa aaaaaaba aaaaaa aaaaaaaaa aaaaaaaa aaaaaaa aaaaabba aaaabba aaaaaaaa aaaaaaaaaa aaaaaaaaaa aaabaa aaaaab aaaaaa aaaaaabaa aaaaaaaaaa aaaaaaaaab aaaaab
aaaaabaa aaaaaaaa aaaaaaaaa aaaaaaaaab aaaaaaa aaaaaaba aaaaaaaaa aaaaaaaaab aaaaaabab aaaaaaabb aaaaaa aaaaaaaabb aaaaaaaaaa aaaaaa aaaaaba aaaaaabbb aaaaaaaaa aaaabb aaaaabba aaaaaa
aaaaaaaaa aaaaaaaaab aaaaaaa aaaaab aaaaaabba aaaaaabb aaaaaaaaaa aaaaaa aaaaaaa aaaaaaaa aaaaaaab aaaaaaaaaa aaaaaaaa aaaaaaab aaaaaaaaaa aaaaaaa aaaaaaaaab aaaaaa aaaaaab aaaaab
aaaaaaab aaaaaaaa aaaaaaabbb aaaabb aaaaaaba aaaaaaaa aaaabaa aaaaaaabab aaaaaaa aaaaaaaaa aaaaaa aaaaaaaab aaaaaaba aaaaaaaaaa aaaaaba aaaaabbb aaaaaab aaaaaaabb aaaaaabbb aaaaaaaa
aaaaaaaaa aaaaaaa aaaaaaaaaa aaaaaaa aaaaaab aaaaaaaaaa aaaaab aaaaaaaa aaaaaaaaaa aaaaaaaa aaabbb aaaaaaaa aaaaaaaaaa aaaaaa aaaabbb aaaaaaaaa aaaaaaaab aaaaabb aaaaaba aaaaaaaab
aaaaaaaba aaaaaaa aaaaabba aaaaaaaaa aaaaaaaaaa aaaaaaa aaaaabaa aaaaaa aaaaaa aaaaaaa aaaaabaa aaaaaaaaaa aaaaaa aaaaaab aaaaaaaa aaaaaaaa aaaaaaaaab aaaaabaa aaaaaaaaa aaaaaaaaaa
aaaabbb aaaaaa aaaaaaaabb aaaaaaaaaa aaaaaaa aaaaaa aaaaaaa aaabaa aaaaaaba aaaaaaaaba aaaaaabba aaaaaaaaab aaaaaaab aaaaaabab aaaabb aaaaaabbb aaaabba aaaaaaaa aaaaaab aaaaaaaba
aaaaaab aaaaba aaaabbb aaaaaaaaa aaaaaab aaaaab aaaaaaaaa aaabab aaaaaaa aaaaaaaab aaaaaaaaaa aaaaaa aaaaaaaaa aaaaaa aaaaaabaa aaaaaa aaaaaaba aaaaaaaaa aaaaaaaaba aaaaaaaaaa
aaaaaa aaaaab aaaaaaaaa aaaaaaaaaa aaaaaba aaaaaaabaa aaaaabb aaaaaaab aaaaaaa aaaaaaaaaa aaaaaa aaaaaaaabb aaaaaaaaa aaaaba aaaaaab aaaaaabb aaaaabba aaaaaaa aaaaaaa aaaaaaaaab
aaaabab aaaaaab aaaaba aaaaaaaaaa aaaaaaaa aaaaaaaa aaaaaaabaa aaaaaaaaba aaaaaba aaaaaaaa aaaaba aaaaaaaa aaaaaab aaaaba aaabba aaaaab aaaaab aaaaaaaaab aaaabbb aaaaaaaba
aaaaaaaab aaaabaa aaaaaab aaaaaaaa aaaaaab aaaaaba aaaaaa aaaaaaaa aaaaabab aaaaaaab aaaaaaab aaaaaab aaaaaaaaa aaaaaaaaa aaaaaaaaa aaabba aaaaabbb aaabba aaaaaabba aaaaaaa
aaaaaaaaa aaaaaaab aaaaaaaba aaaaba aaaaaaaaaa aaabaa aaaaaaaaba aaabbb aaaaaaaab aaaaaabb aaabbb aaaaaba aaaaaaaaba aaaaaabb aaaaaa aaaabab aaaabba aaaaaab aaaaaaaaab aaaaab
aaaaaaaab aaaaaaaa aaaaaab aaaaaab aaaaaaba aaaaaaabb aaaaaa aaaaabb aaaaaaaaa aaaaaaa aaaaaaabba aaaaaba aaaaaba aaaaaa aaaaaaaaa aaaaaab aaabaa aaaaabaa aaaaaabba aaaaaaabb
aaaaaaaaba aaaaaaaaab aaaaaaa aaaaaaaab aaabab aaaaaa aaaaaaaaa aaaaaaaaa aaaaaaabb aaaaabb aaaaaaaaa aaaaaaaa aaaaaaab aaaaaaaaaa aaaaaa aaaaaaaaaa aaaaaaab aaaaaaaaa aaaaaaabb aaaaaa
aaaaabb aaaaaaab aaaaaaaaab aaaaaaaaaa aaaaaa aaaaaa aaaaaaaa aaaaaa aaaaaaaaa aaaaaaaaab aaaaaaaa aaaaaaaab aaabab aaaaba aaaaaaab aaaaaaa aaaaaaaaa aaaaaaba aaaaaaaaa aaaaaaaaa
aaaabba aaaaaa aaaaaaabb aaaaaaaaaa aaaaaa aaaaaaaaaa aaaaaaaaa aaaaaaaa aaaaabb aaaaaaaa aaaaaaaa aaaaaaaaaa aaaaabaa aaaaaba aaaaaaa aaaaaaaaab aaaaaaaaaa aaabbb aaaaaa aaaaaaaab
aaaaaaaab aaaaaaba aaaaaaaa aaaaaa aaaaaaabab aaaaaaaba aaabaa aaaaaa aaaaaaaaaa aaaaaab aaaaaaaab aaaaba aaaaab aaaaaaaab aaaaaaaaa aaaaaab aaaaaa aaaaab aaaaaab aaaaaaa
aaaaaaaab aaaaaa aaaaaa aaaaaaab aaaaaaab aaaaaaaaa aaaaaaab aaaaaaaaaa aaaaaab aaaaaaaaab aaaaaaaaa aaaaaaa aaaaaaba aaaaaaabbb aaaaaaabb aaaaaab aaaaba aaaaaaabaa aaaaaaaaa aaaaaaaa
aaaaaaaab aaaaaaab aaaaaabb aaaaaaaaa aaaaaaaa aaaaaaabba aaaaaaa aaaabb aaaaaa aaaaaaaa aaaaaaa aaaaaa aaaaaab aaaaaaba aaaaaaa aaaaaaaaaa aaaaaaabaa aaaaaba aaaaaaaaaa aaaaaabab
aaaaaaaaaa aaaaaaaba aaabaa aaaaaaaaaa aaaaaaaaaa aaaabab aaaaaabab aaabab aaaaaaaab aaaaaaaaa aaaaaaa aaaaaaaa aaaaaaaa aaaaaaa aaaaab aaaaaa aaaaaaaaa aaaaaaaaa aaaaaaaab aaaaaaaaba
aaaaaaaaaa aaaaaaaa aaaaaa aaaaab aaaaaaab aaaaaaa aaaaaaaabb aaaaaaaaaa aaaaaaaaa aaaaaaaabb aaaaaaba aaaaaaaaaa aaaaaaa aaaabbb aaaaaaaab aaaaaaabbb aaaaab aaaaaaaaa aaaaaaaa aaaaaa
aaaaaaab aaaaaaaba aaaaaa aaaaaba aaaabba aaaaaa aaaaaaaab aaaaaaaaa aaaaab aaaaaa aaabaa aaaaaaaaa aaaaaaa aaaaabbb aaaaaaaab aaaaaaa aaaaaa aaaaaaa aaaaaabab aaaaaabba
aaaaba aaaaaaaaa aaaaaaaa aaaaaaa aaaaaaaab aaaaaaaabb aaaaaaa aaaaaaabbb aaaaaaaaaa aaaaaaaaaa aaaaabaa aaaaaabbb aaaaab aaaaabbb aaaaaa aaaaaabb aaaabbb aaaaaaa aaaaaaaaab aaaaaaaa
aaaaaaaab aaaabb aaaaaaa aaaaaaaaa aaaaaa aaaaaaaaa aaaaab aaaaaaaaaa aaaaaab aaaaaab aaaaaab aaaaab aaaaaa aaaaaaaaaa aaaabbb aaaaaa aaaaaaa aaaaaaaba aaaaaaabba aaaaaaa
aaaaaaaaa aaaaaaaa aaaaaaaaaa aaaaaaaaaa aaaaabba aaaaaaa aaaaaaaaab aaaaaaaba aaaaaaba aaaaaaaa aaaaaaab aaaaaba aaaaaaaabb aaaabaa aaaaaaaaaa aaaaaa aaaabab aaaaab aaaaaaabba aaaaaa
aaaaab aaaaaaaaab aaaaaaaba aaaaaabb aaaabb aaaaaab aaaaaaaabb aaaaaaaa aaaaaaa aaaaaaa aaaaaaaaaa aaaaaaaaa aaaaaaaaab aaaaaaa aaaaaaab aaaaaaaaaa aaaaaaaab aaaaab aaaaaaaaaa aaaabab
aaaaaa aaaaaaaaa aaaaaaaaaa aaaaaab aaaaaaaaa aaaaaaaaaa aaaabaa aaaaaa aaaaaaab aaaaaab aaaaaaaa aaaaba aaaaaaa aaaaba aaaaaaaaab aaaaaabb aaaabbb aaaaaa aaaaba aaaaaaaaa
aaaaaaab aaaaaaaaaa aaaaabaa aaaaaa aaaaaaaaa aaaaaaaaab aaaaabb aaaaaab aaaaaabb aaaaaab aaaaaba aaaaaa aaaaaa aaaaaa aaaaaaab aaaaaaaaba aaaaaaaaa aaaaaaaa aaaaaaaaaa aaaaaaabba
aaaaab aaaaaa aaaaaaaa aaaaaaa aaaaaaaaab aaaaaabbb aaaaaaa aaaaaaab aaaaabaa aaaaaaaab aaaaaa aaaaaaab aaaaaa aaaaaaaaaa aaaaaaab aaaaba aaaaaabb aaaabb aaaaaaaab aaaaaaa
aaaaabb aaaaba aaaabba aaaaaaa aaaaab aaaaaaaaaa aaaaaaaaaa aaaaaaaaa aaaaaaa aaaaaa aaaaaaaa aaaaaa aaaaaaaaba aaaaaab aaaaaaaaaa aaaaaa aaaaaaaaaa aaaaab aaaaaaaa aaaaaaab
aaaaaaaba aaaaaaba aaaaaaaaab aaaaaaaaa aaaaaaabb aaaaabb aaaabba aaaaaaaa aaaaaaa aaaaaaa aaaaaaaaa aaaaaaaaaa aaaaaaab aaaabab aaaaaaab aaaaaaab aaaaabab aaaaaaaaaa aaaaabab aaaaaa
aaaaaaaab aaaaaaaa aaaaaaab aaaaaaa aaaaaa aaaaaab aaaaaa aaaaaaaaaa aaaaaaa aaaaaaa aaaaaaaabb aaaaaaaaba aaaaaab aaaaaaab aaaaaabb aaaaaaaaa aaaaba aaaaaab aaaaaa aaaaaaaaaa
aaaaaaaa aaaaaab aaaaaa aaaaaab aaaaaabb aaaaaaaaba aaaaabab aaaaaaaaaa aaaaaaaaa aaaaabb aaaaaaaaab aaaaaaaaa aaaaaaaab aaaaaaaaab aaaaab aaaaabb aaaaaaaab aaaaaaa aaaaaaaaaa aaaaabbb
aaaaaa aaaaaaaa aaaaaaaabb aaaaab aaaaaab aaaaaa aaaaaaaaa aaaaaaaaa aaaaaaaab aaaaaaa aaaaaaaaa aaaaaa aaaaaaabb aaaaba aaaaaaabab aaaaaaaaab aaaaabaa aaaaaaba aaaaaa aaaaab
aaaaab aaaaaaa aaaaaaaa aaaaaaa aaaaaaaaa aaaaabba aaaaaba aaaaaaaa aaaaaaaaa aaaaaab aaaaaa aaaaaaaaa aaaaaabb aaaaaba aaaaaaaabb aaabba aaaaaaa aaaaaab aaaaaba aaaaabbb
aaaaaaaaba aaaaaba aaaaaaaa aaaaba aaaaaabb aaabbb aaaaaaaaa aaaaaa aaaaaaa aaaaaab aaaaaaaaa aaaaaaaaaa aaaaaaabba aaaaaaa aaaaaaaab aaaaaba aaaaaaaa aaaaaaabb aaaaaaaaaa aaaabb
aaaaaaabba aaaaaaaaa aaaaaaaaaa aaaaaaaaaa aaaaaaaa aaaaaaaaa aaaaaabb aaaaaaaaab aaaabb aaaaaaba aaaaaaaa aaaaaaaaab aaaaaaaaaa aaaaaa aaaaaaba aaaaaaab aaaaaabb aaaaaaaabb aaaaaaaa aaaaaaaaba
aaaaaaaa aaaaaaaaa aaaabaa aaaaaaaaa aaaabb aaaaaaabb aaaaaaaaa aaaaaaaaaa aaaaaaa aaaaaab aaaaaa aaaaaaab aaaaaaaab aaaaaaaaaa aaaaaaaaaa aaaaabb aaaaaa aaaaaaab aaaaaa aaaaaabab
aaaaaabba aaaabb aaaaabb aaaaaaaabb aaaabaa aaaaaaabab aaaaaaa aaaaaaab aaaaaab aaaaaaaaaa aaaaaab aaaaaa aaaaab aaaaaaab aaaaaaaaaa aaaaaaaaa aaaaaaaaa aaaaaaaaaa aaaaaaa aaaaaaaaa
aaaaaaaa aaaaaaaaa aaaaaaaba aaaaaa aaaaaabaa aaaaaa aaaaaab aaaaaaaaa aaaaaaaba aaaaaaaaaa aaaaaba aaaabb aaaaaaaaa aaaaaaaaaa aaaaaaaaaa aaaaaaaab aaaaaaabba aaaaaabab aaaaaaabb aaaaaa
aaaaaaaaaa aaaaaaabb aaaaaabab aaaaaaba aaaaaaaaa aaaaaaaabb aaaaaaabaa aaaaaaaa aaaaaaba aaaaaaaaaa aaaabb aaaaaaba aaaaaaaaab aaaaab aaaaab aaaaaaabba aaaaaaa aaaaaaa aaaaaaabab aaaaab
aaaaaba aaaaaaa aaaaaaaaaa aaaaaab aaaaaaa aaaaaaaa aaaaaaa aaaaaab aaaaab aaaaab aaaaaaaaba aaaaab aaaaaaa aaabaa aaaaaaa aaaaaa aaaaaaabb aaaaabb aaaaaaaaa aaaaaabbb
aaaaaabb aaaaaaaaa aaaaaaaab aaaaaaaaba aaaaaaaaaa aaaaaaaab aaaaaaaa aaaaab aaaabbb aaaaaaaba aaaaaaaa aaaaaaaabb aaaaaaaaa aaaaaaaa aaaaaaaaab aaaaaaabab aaaaaaaaaa aaaaaaba aaaaaaaaa aaaaaab
aaaaaaabb aaaaaaaaaa aaaaaaaab aaaaab aaaaaaabbb aaaaaaaaaa aaaaabb aaaaaaaa aaaaaaaa aaaaaabaa aaaabba aaaaabb aaaaaaaaa aaaaaaaaaa aaaabab aaaaaabb aaaaaab aaaaabbb aaaaaaaba aaaaaaaab
aaaaaaba aaaaaab aaaaaaab aaaaaaaba aaaaaa aaaaaaaab aaaaaaaab aaaaaab aaaaaaaaab aaaabb aaaaaaaba aaaaaabab aaaaaabba aaaaaaabb aaaaaaaaab aaaaaaaaa aaaaab aaaaaab aaaaabaa aaaaaaab
aaaaaaaa aaaaaaab aaaaba aaaaaabb aaaaabba aaaaaaaaaa aaaaaaa aaaaaaaa aaaaaaaabb aaaaaa aaaaaaaab aaaaaaabbb aaaaaaaabb aaaaaaab aaaaaaaaaa aaaaaa aaaaaaaaaa aaaaaaaa aaaaaaab aaaaaaaaaa
aaaabaa aaaaaaaa aaaaaaaaa aaaaaaaaba aaaaaabb aaaaaa aaaaaaaa aaaaaaa aaaaaaaaa aaaaaab aaaabaa aaaaaab aaaaaa aaabbb aaaaaaaab aaaaaaba aaaabb aaaaaaa aaaaaa aaaaaaaab
aaaaaa aaaaaaaaaa aaaaaaba aaaaaaa aaaaaaaaaa aaaaaaaaa aaaaabba aaaaaaabab aaaaaaa aaaaaaaab aaaaaaa aaaaaaaa aaaabba aaaaaaaaaa aaabab aaaaaba aaabba aaaaaaaaa aaaaaaa aaaaaaaab
aaaaaaaaba aaaaaaa aaabaa aaaaabba aaaaaab aaaaaabab aaaaaaaaaa aaaaaaa aaaaaaab aaaaaaabab aaaaaa aaaaaaaaa aaaabaa aaaaaaaaab aaaaaaaaa aaaaabb aaaaaaaaa aaaaaaaab aaaaab aaaabaa
aaaaaaaaa aaaaaaaaaa aaaaaaaaa aaaaabb aaaaaaa aaaaaaaba aaaaaabb aaaaaaaaba aaaaaabaa aaaaaabb aaaaaaaaab aaaaaab aaaaaaaaa aaaaaaaab aaaaaaa aaaaaaaa aaaaaaaaa aaaaaaa aaaaaaaaa aaaaaaaaaa
aaaaaaaaa aaaaaab aaaaaaaaaa aaaaaaaa aaaaaaaab aaaaab aaaaaaaaaa aaaaaabb aaaaaaaa aaaaaaa aaaaaaaaaa aaaaabb aaaaaabba aaaaaaaab aaaabb aaaaaaaa aaaaabb aaaaaaaabb aaaaaaab aaaaaaa
aaaaaaaa aaaaaaa aaaaaaaaaa aaaabaa aaaaaaaa aaaaabb aaaaba aaaaaaaaab aaaaaba aaaaaaaaa aaaaabb aaaaaaa aaaaaaaaa aaaaaaaaab aaabaa aaaaaaab aaaaab aaaaaaaa aaaaaaa aaaaaaab
aaaaaaa aaaaaabbb aaaaaaabab aaaaaaaaaa aaaaaaab aaaaaaab aaaaba aaaaaa aaaaaaaaa aaaaaaa aaaaaaaaaa aaaaab aaaaaaaaab aaaaaaaaa aaaaaab aaaaaaaaaa aaaaab aaaaaaa aaaaaaa aaaaaaaab
aaaaaaaaa aaaaabaa aaaaaaabb aaaaaab aaaaaa aaaaaaaaaa aaaaaaaaab aaaaaaaba aaaaaabab aaaaaaa aaaaaaa aaaaaaaab aaabbb aaaaaaaaaa aaaaaaaaa aaaaaaaab aaabba aaaaaaabaa aaaaaaaa aaaaabbb
aaaaaaabbb aaaaaaaa aaaaaaabba aaaaaaaaba aaaaaaaab aaaaaabb aaaaaa aaaaaaaaaa aaaaaaaa aaaaab aaaaaa aaaaaaaaba aaaaaaaaaa aaaaaaaaab aaaaab aaaaaaaab aaaaaaaaab aaaaaaaa aaaaaaaaaa aaaaaaaabb
aaaaaaa aaaaaaaab aaaaaaa aaaaaaaa aaaaaaaaaa aaaaaaaaab aaabba aaaabaa aaaaaaa aaaaaabbb aaaaaaabb aaaaaab aaaaaaaaa aaaaaaaaa aaaaba aaaaaa aaaaaaaaa aaaaaaabb aaaaaaa aaaaaabb
aaaaaab aaaaaaaaa aaaaaaaaa aaaaaaaa aaaaaa aaaaaaabb aaaaaa aaabaa aaaaaaaaab aaaaaaaaa aaaaaaba aaaaba aaaaaa aaaaaaaabb aaaaaaaaa aaaaaaaaaa aaaaabb aaaaaaaaab aaaaab aaaaaaab
aaaaaa aaaaaa aaabab aaaaba aaaaaa aaaaaaaaaa aaaaaaaaaa aaaaaaa aaaaaaab aaaaab aaaaaaa aaaaaaa aaaaaab aaaaaaa aaaaaaa aaaaaaaa aaaaaaaabb aaaaab aaaaaaabaa aaaaaaaaaa
aaaaaaaabb aaaaaab aaaaaab aaaaaaa aaaaaaaa aaaaaa aaaaaaaabb aaaaaaaaaa aaaaaaaaaa aaaaaaa aaaaaaaab aaaaaaaa aaaaaaa aaaaaa aaaaaabb aaaaaaab aaaabba aaaabba aaaaaaaab aaaaaaaaba
aaaaaaaaba aaaaba aaaabb aaaabb aaaaaab aaaaaaabab aaaaaaaaa aaaaaa aaaaaaaaaa aaaaaaaa aaaaaaaaa aaaaaba aaaaaaaab aaaaaa aaaaab aaaaaaa aaaaaaaaab aaaaaaaaa aaaaaaaaab aaaaaab
aaaaaaabb aaaabbb aaaaaaab aaaaaaaa aaaaaa aaaaaaaaa aaaaaaabb aaaaaa aaaaaaaab aaaaaaaab aaaaaaaaab aaaaaaaba aaaaaaabba aaaaaaab aaaaaaaaa aaaaaaaaaa aaaaaabb aaaaaaaba aaaaaaaaba aaaabbb
aaaaaaaab aaaaaaaaaa aaaaaaab aaaaaaba aaaaaaa aaaaaa aaaaaaaaaa aaabba aaaaaabbb aaaaaaa aaaaaab aaaaaaaaab aaaaaaaa aaabba aaaaaaaaaa aaaaabaa aaaaaaa aaaaaaa aaaaab aaaaaaaa
aaaaaaaa aaaabb aaaaaaaba aaaaaab aaaabbb aaaaaaaaaa aaaaaab aaaaaabaa aaaaaa aaaaaaa aaaabaa aaaaaaaaa aaaaab aaaaaaaaaa aaaaabaa aaaaaabaa aaaaabba aaaaaaaba aaaaaaa aaaaaaaaaa
aaaabb aaaaaba aaaaaaaaab aaaaaaaaaa aaaaaab aaaaaaaa aaaaaaaaaa aaaaaaaa aaaaab aaaaab aaaaaaaaa aaaaaaaaaa aaaabba aaaabbb aaaaaabab aaaaabb aaaaaab aaaaaabb aaaaaaa aaaaaaaabb
aaaaaaaaaa aaaaaaaa aaaaaaaaa aaaaaa aaaaaaaaab aaaaab aaaaaaaaa aaaaaabba aaaaaabba aaaaaaaa aaabba aaaabab aaaaaaaab aaaaaaaab aaaaaa aaaaaaaa aaaaaaaaa aaaaaaa aaabab aaaaaaa
aaaaaaaaa aaaaaa aaaaaaaa aaaaaa aaaaaaaabb aaaaaaaa aaaaaaaab aaaaaaaa aaaaaaaa aaaaaaaa aaaaab aaaaab aaaaba aaaaabba aaaaaaaaab aaaaaab aaaaaa aaaaaaaba aaaaaaaa aaaaaa
aaaaaaba aaaaaaaa aaaabb aaaaaaaaba aaaaaaaab aaaaaaabbb aaaaaaaaaa aaabaa aaaaaaabba aaaaaa aaaaaaaaab aaaaaaaaaa aaaaaaaa aaaaaaabab aaaaaaaa aaaaaaaaa aaaaaaab aaaaaaaaaa aaabaa aaaaaaaa
aaaaaa aaaaaaab aaaaaaa aaaaaaaaaa aaaaaaaaba aaaaaaaa aaaaaab aaaaaaaaab aaaaaabb aaaaaabb aaaaaaaaab aaaaaaa aaaaaaaaa aaabaa aaaaaaaabb aaaaaa aaaaaaaaa aaaaaaaa aaaaaaaaaa aaaaaaaaab
aaaaaaa aaaaaaaa aaaaaaaa aaaaaaa aaaaaaaa aaaaaaaab aaaaaaa aaaaaaaaab aaaaaabab aaaaaaa aaaaaaaaba aaaaaab aaaaaaa aaaaaa aaaaaaaaa aaaaab aaaaaaab aaaaab aaaaaaaa aaaaaaa
aaaaaaaa aaaaaaa aaaaab aaaaaaab aaaaaaaba aaaaaaaaaa aaaaaaab aaaaaaaab aaaaab aaaaba aaaaaaaba aaaaaa aaabba aaaaaaaaaa aaaaaaaa aaaaaaabab aaaaaaaaaa aaaaaaba aaaaaaaaaa aaaabaa
aaaabaa aaaaaaaaa aaaaba aaaabab aaaabab aaaaaabbb aaaaaa aaaaaabb aaaaba aaaaaaaaa aaaaaaaab aaaaaaaaaa aaaaaaa aaaaaaaaaa aaaaaaaaaa aaaaaaaa aaaaaaabab aaaaaaaba aaaaaa aaaaaa
aaaaaaaa aaaaaaaabb aaaaaaa aaaaaaa aaaaaba aaaaaaaaa aaaaaaaa aaaaaabba aaaaaaaaa aaaaaaaab aaaabb aaaaaaaaaa aaaaaab aaaaaab aaaaaaaaaa aaaaaaba aaaaaaaaaa aaaaaaaaaa aaaaaaab aaaaaab
aaaaab aaaaaaabab aaaaaaaa aaaaab aaaabba aaaaaaa aaaaab aaaabb aaaaaa aaaaaab aaaaaa aaaaaaaaba aaaaaaa aaaaaaab aaaaaaabab aaaaaaaaaa aaaaaaab aaaaaaa aaaaaaaaaa aaaaaaa
aaaaaaa aaaaabba aaaaaaaabb aaaaaaaaa aaaaaaaaa aaaaaaaa aaaaaa aaaaaaaab aaaaba aaaaaaaa aaaaaaaba aaaabb aaaaaabb aaaaaaaabb aaaaaab aaaaab aaaaaaaa aaaaaab aaabbb aaaabba
aaaaaaaa aaaaaaaa aaaaaaaaaa aaaabb aaaaab aaaaaaaaaa aaaaaaab aaaaaaaaa aaaaaaa aaaaab aaaaaaa aaaaaaaa aaaaaaaaaa aaaaaaaaab aaaaaaaa aaaaaaab aaaaaaaaab aaabbb aaaaaaaa aaaaaaa
aaaaaaab aaaaaaa aaaaabbb aaaaaaaaa aaaaaaaaab aaaaaaaaab aaaaaa aaaaaaabab aaaaaa aaaaaa aaabaa aaabab aaaaaaabb aaaaaaa aaaaaaaaab aaaaaaaabb aaaaaaab aaaaaa aaaaaaaaaa aaaaaaaaa
aaaaba aaaaaaaa aaaaaaab aaaaaaa aaaaaaaa aaaaaab aaaaaaaaaa aaaaaaaa aaaaaaabab aaaaaaaaaa aaaaaaaab aaaaaaaaa aaaaaaaaa aaaaaaaa aaaaaab aaaaaaa aaaaaaaba aaaaaaa aaaaaaaa aaaaaab
aaaaaaa aaaaaaa aaaaab aaaaaaa aaaaaaa aaaaaaaaaa aaabaa aaaaaab aaaaaaaaaa aaaaab aaaaaa aaaaaaaaa aaaaaa aaaaaaaaaa aaaaaaaa aaaaabbb aaaaba aaaaaaaaa aaaaaaabb aaaaaab
aaaaba aaaaaaaaa aaaaaaaaab aaaaaaaba aaaaaaab aaaaaaaa aaaaaaaaaa aaaaaaab aaaaaaaa aaaaaa aaaaaa aaaaaaaa aaaaba aaaaaab aaaaaaa aaaaaaaaa aaabaa aaaaaa aaaaaaaa aaaaab
aaabba aaaaaaaaaa aaaaaaabaa aaaaaaaaab aaaaaa aaaaaaaa aaaaaaaa aaaaaa aaaaaa aaaabbb aaaaaa aaaaaa aaaaab aaaaaaaa aaaaabaa aaaaaab aaaaaab aaaaaaaaaa aaaaaaa aaaaaabb
aaaaaaaaa aaaaaaaaab aaaaaaa aaaaaaaa aaaaaaaaaa aaaaaaaab aaaabbb aaaaaaabb aaaaaaaaba aaaaaaaab aaaaaaaaaa aaaaaaaaab aaaaba aaaaaaaaa aaaaaaaaaa aaaaaaaaab aaabbb aaaaab aaaaaaaaaa aaaaaaba
aaaaaab aaaaaaaa aaaaaa aaaabab aaaaaaaaaa aaaaaaaaaa aaabaa aaaaaaabb aaaaaaab aaaaaaab aaaaab aaaaaaaa aaaaaaaaa aaaaaab aaaaaaa aaaaaaaaab aaaabaa aaaaaaaba aaaaaaaa aaaaaaaaab
aaabaa aaaaaaaaba aaaaaa aaaaaaaaaa aaaaaaaa aaaaaaaa aaaaaaaaab aaaaaab aaaaaaaaa aaaabb aaaaaaab aaaaaaaaaa aaaaaaaa aaaaaaabb aaaaaa aaaaaaaa aaaaaaa aaaaaaaa aaaaaa aaaaaaabb
aaaaaaaba aaabba aaaaaaa aaaaaaaaaa aaaaaaa aaaaaa aaaaaa aaaaaaabba aaaaaaa aaaaab aaaaaaaa aaaaaaaab aaaaaaabbb aaaaabab aaaaaaaab aaaaaaaaa aaaaaaaaaa aaaaaaa aaaaaaaaba aaaaaaaa
aaaaaaabab aaaaaaab aaaaaab aaaaaab aaaaaaba aaaaaaaaa aaaaaaaaab aaaaaaba aaaaaaabb aaaaaaaaa aaaaaaa aaaaaaa aaaaaaab aaaaaaaaab aaaaaaba aaaaaaaba aaaaaaabb aaaaaaaaaa aaaaaaaab aaaaaba
aaaaaaaa aaaaaa aaaaaaa aaaaaaaaab aaaaaaa aaaaaa aaaaab aaaaabab aaaaaaaa aaaaaaaaa aaaaaaa aaaaaaaaaa aaaaaaaaa aaaaaaaab aaaaaaaa aaaaaaaa aaaaaaaaaa aaaabbb aaaaab aaaaaaaaa
aaaaabba aaaaaaa aaaaaaaabb aaaaaaaa aaaaaaaaaa aaaaaaaaa aaaaaaaaa aaabbb aaaaaaabaa aaaaaaaa aaaaaa aaaaaaaaa aaaaaaaaaa aaaaaaaab aaaaaaaaa aaaaaaaaa aaaaaa aaaaaaaaab aaaaaaaabb aaaaaaabaa
aaaaaaab aaaaaaaaa aaaaaaaaa aaaaaab aaaaaaab aaaaaaa aaaaaab aaaaaaa aaaaaaaba aaaaaaaaaa aaaabba aaabbb aaaaaaa aaaaabb aaaaaa aaaaaaaaaa aaaaaaba aaaaba aaaaaaaba aaaaaaab
aaaaaaaa aaaaaaaaa aaaaabba aaaaabba aaaabba aaaaaaaa aaaaaaaaa aaabab aaaaaaaaab aaaaaaaab aaaaaaaaab aaaaaaaa aaaaaaaab aaaaaaa aaaaaaa aaaaaaaaab aaaaaab aaaaaab aaaaaaaa aaaaaaabb
aaaaaa aaaaaaaabb aaaaaaaabb aaaaaaaa aaaaaaaa aaaaaaa aaaaaaaa aaaaaaaaa aaaaaabaa aaaaaabba aaaaaaaaab aaaaaaa aaaaaaaaba aaaaaaaaa aaaaabb aaaaaaaa aaaaaaabba aaaaba aaaaaaaab aaaaaaaaab
aaaabba aaaaaaaaaa aaaaaaa aaaaaa aaaaaa aaaaaaaaab aaaaaaa aaaaaa aaaaaaabbb aaaaaaa aaaaaaaaaa aaaaaaab aaaaaaaa aaaaab aaaaaa aaaaaaabab aaaaaab aaaaaa aaaaaaaa aaaaaaaba
aaaaaaa aaaaaaaaab aaabaa aaaaaaab aaaabbb aaaaaaaaa aaaaab aaaaaaaaaa aaaaaaaaab aaaaba aaaaaabab aaaaaaaaaa aaaaaaba aaaaabb aaaaaaaaaa aaaaab aaaaaaa aaaaaaa aaaaaaa aaaaaaabaa
aaaaaaaaa aaaaaaaaaa aaaaaaaabb aaaaaaaabb aaaaaa aaaaaaaaaa aaabbb aaaaaaaaa aaaaaa aaaaaa aaaaaaba aaaaab aaaaaaba aaaaaaaaba aaaaaaabb aaaaaaa aaaaaa aaaaaaaa aaaaaaaa aaaaaaa
aaaaaaab aaaaaaabba aaaaaaabbb aaaaaaaaaa aaaaaaaaa aaaaabb aaaaaaabbb aaaaaaab aaaaaab aaaaaaaaaa aaaaaabb aaaaaaabba aaaaaaa aaaabb aaaaaaabb aaaaaaaaa aaaaaaab aaaaaa aaaaaaabbb aaaaaaaaa
aaaabb aaaaaab aaaaaa aaaaaaaaa aaaaaa aaaaaaaa aaaaaaaba aaaaaaab aaaaaaaabb aaaaaaaaaa aaaaaabb aaaaaaabaa aaaabaa aaaaaaaaba aaaaabaa aaaaaaaaab aaaaaaaaa aaaaaabb aaaaaaaaa aaaaab
aaaaab aaaaaaa aaaaaaaa aaaaaaaaa aaaaaabab aaaaaaaaa aaaaaaaaa aaaaab aaaaaaaaa aaaaaaaa aaaaaaaaaa aaaaaa aaaaaaaaab aaaaaaaab aaaaaaa aaabaa aaaaaa aaaaaaaa aaaaaaab aaaaaaaaaa
aaaaaaaaa aaaaaa aaaaaaba aaaaaaaa aaaaaaaaa aaaaaaa aaaaaaaa aaaaaaaaab aaaaaaaaaa aaaaaaaab aaaaaaa aaaaaabb aaaaaaaaaa aaaaaaaaa aaaaaaaa aaaaaaaaaa aaaaaaaa aaaaaaa aaaaaaaaaa aaaaab
aaaaaab aaaaaaaabb aaaaaa aaaaaaaaa aaaaaabb aaaaaaaab aaaaaaaab aaaaaaaaab aaaaaaaaaa aaaaaaaaa aaaaaaaaa aaaaaaaaa aaaaaaab aaaaaa aaaaaaaa aaaaba aaaaaabab aaaaaaaa aaaaaaab aaaaabb
aaaabb aaaaaaaaa aaaaaaaaab aaaabb aaaaaaabb aaaaaaaa aaaabaa aaaaaaba aaaabb aaaaaa aaaabb aaaaaba aaaaaaaaaa aaaaaba aaaaaaa aaaabb aaaaaa aaaaaaaaba aaaaaabbb aaaabb
aaaaaaaaba aaaaaaaaa aaaaaaab aaaaabb aaaaaab aaaaaaaaaa aaaaaaaa aaaaaab aaaaaaba aaaaaaabb aaaabbb aaaaaaba aaaaaaaaaa aaaaaaab aaaaaaaaaa aaaaaab aaaaaa aaaaaabb aaaaaaaa aaaaaaaaaa
```

```expected hidden
aaaaaa
aaaaaaa
aaaaaaaa
aaaaaaaaa
aaaaaaaaaa
```
:::
