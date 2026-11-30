---
title: Exact Matching at Genome Scale
summary: Why finding reads in a reference genome needs an index of the text, a quick recap of naive and Z-algorithm matching, tries for many patterns, and the suffix trie.
---

## The read-mapping problem

A modern sequencer does not read a genome from end to end. It shreds many copies of the DNA into
fragments and reads a short stretch from each one: hundreds of millions of **reads**, typically 100 to 150
bases long. If we already have a **reference genome** for the species (the human reference, GRCh38, is
about 3.1 billion bases), the first step of almost every analysis is **read mapping**: for every read, find
where in the reference it came from.

Let's put numbers on it. Write `n` for the length of the text (the reference) and `m` for the pattern
(a read):

| Approach | Cost per read | Cost for 10^8 reads, n = 3·10^9, m = 100 |
| --- | --- | --- |
| Naive: try every start position | O(n·m) worst case | hopeless |
| KMP / Z-algorithm: preprocess the **pattern** | O(n + m) | 3·10^17 steps: years |
| Index the **text** once, then query | O(m) or O(m log n) | about 10^10 steps: minutes |

The lesson from the table: when the text is huge and fixed and the patterns are many and small,
**preprocess the text**. The reference is indexed once (it takes an hour or so) and the index is reused for
every read of every sample. This module builds those indexes: tries, suffix tries, suffix arrays, the
Burrows–Wheeler transform and finally the FM-index used by the real aligners.

Throughout the module, positions are **0-based** and texts are over the DNA alphabet `A C G T`, sometimes
with a sentinel `$` that sorts before every letter.

## Recap: naive matching

Try every alignment of the pattern against the text and compare character by character:

```cpp run
#include <iostream>
#include <string>
#include <vector>

std::vector<std::size_t> naive_find(const std::string& text, const std::string& pat, long long& comparisons) {
    std::vector<std::size_t> hits;
    if (pat.size() > text.size()) return hits;
    for (std::size_t i = 0; i + pat.size() <= text.size(); ++i) {
        std::size_t j = 0;
        while (j < pat.size()) {
            ++comparisons;
            if (text[i + j] != pat[j]) break;
            ++j;
        }
        if (j == pat.size()) hits.push_back(i);
    }
    return hits;
}

int main() {
    long long cmp = 0;
    for (std::size_t p : naive_find("GATATATGCATATACTT", "ATAT", cmp)) std::cout << p << ' ';
    std::cout << "\ncomparisons: " << cmp << '\n';

    // the worst case: a repetitive text and a pattern that almost matches everywhere
    cmp = 0;
    std::string text(1000, 'A'), pat = std::string(99, 'A') + "T";
    std::cout << naive_find(text, pat, cmp).size() << " hits, comparisons: " << cmp << '\n';
}
```

```output
1 3 9
comparisons: 29
0 hits, comparisons: 90100
```

Occurrences can **overlap** (`ATAT` occurs at 1 and at 3), and that is what biologists want. The second run
shows the O(n·m) worst case. It is not hypothetical: genomes are full of long, nearly identical repeats
(about half of the human genome is repetitive), so a naive matcher hits its worst case all the time.

## Recap: the Z-algorithm

For a string `S`, `Z[i]` is the length of the longest common prefix of `S` and the suffix `S[i..]`. The
Z-algorithm computes the whole array in O(|S|) by remembering the rightmost window `[l, r)` that is known to
match a prefix of `S`. To find a pattern, compute Z of `P + '#' + T` where `#` occurs in neither: every
position with `Z[i] == |P|` is a match.

```cpp run
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

std::vector<std::size_t> z_function(const std::string& s) {
    std::size_t n = s.size();
    std::vector<std::size_t> z(n, 0);
    if (n) z[0] = n;
    std::size_t l = 0, r = 0;                    // s[l, r) matches a prefix of s
    for (std::size_t i = 1; i < n; ++i) {
        if (i < r) z[i] = std::min(r - i, z[i - l]);   // reuse what we already know
        while (i + z[i] < n && s[z[i]] == s[i + z[i]]) ++z[i];
        if (i + z[i] > r) { l = i; r = i + z[i]; }
    }
    return z;
}

int main() {
    std::string pat = "ATAT", text = "GATATATGCATATACTT";
    std::vector<std::size_t> z = z_function(pat + '#' + text);
    for (std::size_t i = pat.size() + 1; i < z.size(); ++i)
        if (z[i] == pat.size()) std::cout << i - pat.size() - 1 << ' ';
    std::cout << '\n';
}
```

```output
1 3 9
```

KMP's prefix function does the same job with a different array. Both are linear **in the text**, and both
rescan the whole text for every pattern. That is the part we must get rid of.

## Many patterns at once: the trie

A **trie** (or keyword tree) stores a set of strings by sharing their common prefixes. Each edge carries one
letter, and each string is the path from the root to a node marked "end of pattern".

```
patterns: ACG, ACT, AT, G

        (root)
        /    \
       A      G*
      / \
     C   T*
    / \
   G*  T*
```

To find every occurrence of every pattern in a text, start at each text position and walk down the trie
for as long as the letters match, reporting each marked node you pass. That is O(n · L) for the longest
pattern length `L`, independent of how many patterns there are. (The Aho–Corasick automaton adds
"failure links" to make it O(n + total output), but we won't need it.)

For DNA, a node can store its children in a fixed `std::array<int, 4>` indexed by base, with `-1` for
"no child". All nodes live in one `std::vector`, and children are referred to by index, so adding nodes
never invalidates anything.

```cpp run
#include <array>
#include <iostream>
#include <string>
#include <vector>

int base_index(char c) {
    switch (c) {
        case 'A': return 0;
        case 'C': return 1;
        case 'G': return 2;
        default: return 3;   // 'T'
    }
}

struct Trie {
    struct Node {
        std::array<int, 4> next{-1, -1, -1, -1};
        int pattern = -1;    // index of the pattern ending here, or -1
    };
    std::vector<Node> nodes{Node{}};

    void insert(const std::string& s, int id) {
        int v = 0;
        for (char c : s) {
            int b = base_index(c);
            if (nodes[v].next[b] == -1) {
                nodes[v].next[b] = static_cast<int>(nodes.size());
                nodes.push_back(Node{});   // may reallocate: never hold a Node& across this
            }
            v = nodes[v].next[b];
        }
        nodes[v].pattern = id;
    }
};

int main() {
    std::vector<std::string> pats{"ACG", "ACT", "AT", "G"};
    Trie t;
    for (int i = 0; i < 4; ++i) t.insert(pats[i], i);
    std::cout << "nodes: " << t.nodes.size() << '\n';

    std::string text = "TACGATG";
    for (std::size_t i = 0; i < text.size(); ++i) {
        int v = 0;
        for (std::size_t j = i; j < text.size(); ++j) {
            v = t.nodes[v].next[base_index(text[j])];
            if (v == -1) break;
            if (t.nodes[v].pattern != -1) std::cout << pats[t.nodes[v].pattern] << " at " << i << '\n';
        }
    }
}
```

```output
nodes: 7
ACG at 1
G at 3
AT at 4
G at 6
```

> **Pitfall:** `Node& cur = nodes[v]; nodes.push_back(...); cur.next[b] = ...;` is undefined behavior:
> `push_back` may reallocate the vector and leave `cur` dangling. Work with indices, and re-index after
> every `push_back`.

## Turning it around: the suffix trie

A trie of the **patterns** still scans the whole text. The key idea of text indexing flips this: build a
trie of all **suffixes of the text**. Every substring of `T` is a prefix of some suffix, so

> `P` occurs in `T` **if and only if** `P` spells a path from the root of the suffix trie.

Walking that path takes O(m) steps, no matter how long the text is. If each node also stores how many
suffixes pass through it, the node where `P` ends tells you the **number of occurrences** directly. If each
node stores the starting positions of the suffixes below it, it tells you **where**.

We usually append `$` to the text first, so that no suffix is a prefix of another and every suffix ends at
its own leaf.

```cpp run
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct SuffixTrie {
    struct Node {
        std::map<char, int> next;
        int count = 0;       // how many suffixes pass through (or end at) this node
    };
    std::vector<Node> nodes{Node{}};

    explicit SuffixTrie(const std::string& text) {
        for (std::size_t i = 0; i < text.size(); ++i) {     // insert suffix text[i..]
            int v = 0;
            for (std::size_t j = i; j < text.size(); ++j) {
                auto it = nodes[v].next.find(text[j]);
                int child;
                if (it == nodes[v].next.end()) {
                    child = static_cast<int>(nodes.size());
                    nodes[v].next[text[j]] = child;
                    nodes.push_back(Node{});
                } else {
                    child = it->second;
                }
                v = child;
                ++nodes[v].count;
            }
        }
    }

    int occurrences(const std::string& p) const {
        int v = 0;
        for (char c : p) {
            auto it = nodes[v].next.find(c);
            if (it == nodes[v].next.end()) return 0;
            v = it->second;
        }
        return p.empty() ? 0 : nodes[v].count;
    }
};

int main() {
    std::string text = "ATATGCATAT";
    SuffixTrie st(text + '$');
    std::cout << "text length " << text.size() << ", trie nodes " << st.nodes.size() << '\n';
    for (std::string p : {"ATAT", "AT", "GC", "TT", "ATATGCATAT"})
        std::cout << p << ": " << st.occurrences(p) << '\n';
}
```

```output
text length 10, trie nodes 54
ATAT: 2
AT: 4
GC: 1
TT: 0
ATATGCATAT: 1
```

The catch is the size. A text of length `n` has `n + 1` suffixes with total length about n²/2, and for a
typical text most of those letters get their own node. That's fine for 10 letters and absurd for 3 billion.

| Structure | Space for the human genome (roughly) |
| --- | --- |
| Suffix trie | O(n²) nodes: impossible |
| Suffix tree (trie with non-branching paths compressed) | O(n) nodes, but ~20 bytes per base: about 60 GB |
| Suffix array (next lesson) | 4 bytes per base: about 12 GB |
| FM-index (end of the module) | under 1 byte per base: 1 to 2 GB |

The suffix tree (Weiner, McCreight, Ukkonen) is the theoretical gold standard, with linear-time
construction and O(m) search, but its pointer-heavy nodes are too big in practice. The rest of this module
follows the path the field actually took: keep the suffix trie's power and shrink its memory.

:::quiz
Why can a suffix trie of `T` answer "does `P` occur in `T`?" in O(|P|) time?

- [ ] It stores every pattern a user might ask for.
- [x] Every substring of `T` is a prefix of some suffix, so `P` occurs iff it spells a path from the root.
- [ ] It sorts the suffixes, so it can binary search.
- [ ] It hashes every substring of length `|P|`.

A substring starting at position `i` is a prefix of the suffix `T[i..]`. The trie contains all suffixes,
hence all prefixes of suffixes, hence all substrings. Walking `|P|` edges answers the question.
:::

:::quiz
A trie stores its nodes in a `std::vector<Node>`. Which of these is a bug?

- [ ] Storing child links as `int` indices into the vector.
- [x] Keeping a `Node&` to the current node across a `nodes.push_back(...)`.
- [ ] Using `std::array<int, 4>` for the children of a DNA trie.
- [ ] Marking pattern ends with an `int` field.

`push_back` can reallocate the vector's storage, so references, pointers and iterators to its elements may
dangle. Indices stay valid.
:::

## Exercises

:::exercise Every occurrence, naively {easy}
Read a text and a pattern and print every position where the pattern occurs, using the naive algorithm.
Overlapping occurrences count.

**Input:** the text on the first line, the pattern on the second (both non-empty, letters `ACGT`).
**Output:** the 0-based start positions in increasing order, separated by single spaces, or `none` if there
are none.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string text, pat;
    std::cin >> text >> pat;
    // try every start position i with i + pat.size() <= text.size()
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string text, pat;
    std::cin >> text >> pat;
    std::vector<std::size_t> hits;
    for (std::size_t i = 0; i + pat.size() <= text.size(); ++i) {
        std::size_t j = 0;
        while (j < pat.size() && text[i + j] == pat[j]) ++j;
        if (j == pat.size()) hits.push_back(i);
    }
    if (hits.empty()) {
        std::cout << "none\n";
        return 0;
    }
    for (std::size_t k = 0; k < hits.size(); ++k) std::cout << (k ? " " : "") << hits[k];
    std::cout << '\n';
}
```

```hint
Loop with `i + pat.size() <= text.size()` rather than `i <= text.size() - pat.size()`: if the pattern is
longer than the text, the subtraction wraps around to a huge unsigned number.
```

```stdin
GATATATGCATATACTT
ATAT
```

```expected
1 3 9
```

```stdin
AAAAA
AA
```

```expected
0 1 2 3
```

```stdin
ACG
ACGT
```

```expected hidden
none
```
:::

:::exercise Both strands {medium}
DNA is double-stranded, and a read may come from either strand. A read `P` from the opposite strand shows
up in the reference as its **reverse complement**: reverse `P` and swap `A`↔`T`, `C`↔`G`. For example the
reverse complement of `AACG` is `CGTT`.

Find the occurrences of a pattern on both strands with the **Z-algorithm** (compute the Z array of
`P + '#' + T`, once for `P` and once for its reverse complement).

**Input:** the text on the first line, the pattern on the second (letters `ACGT`, the pattern no longer than
the text).
**Output:** two lines. The first is `+` followed by the forward-strand positions, the second is `-` followed
by the positions where the reverse complement occurs. Positions are 0-based, increasing, each preceded by
one space. A line with no positions is just `+` or `-`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

std::vector<std::size_t> z_function(const std::string& s) {
    std::vector<std::size_t> z(s.size(), 0);
    // fill in the Z-algorithm
    return z;
}

int main() {
    std::string text, pat;
    std::cin >> text >> pat;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

std::vector<std::size_t> z_function(const std::string& s) {
    std::size_t n = s.size();
    std::vector<std::size_t> z(n, 0);
    if (n) z[0] = n;
    std::size_t l = 0, r = 0;
    for (std::size_t i = 1; i < n; ++i) {
        if (i < r) z[i] = std::min(r - i, z[i - l]);
        while (i + z[i] < n && s[z[i]] == s[i + z[i]]) ++z[i];
        if (i + z[i] > r) { l = i; r = i + z[i]; }
    }
    return z;
}

std::string reverse_complement(const std::string& s) {
    std::string r(s.rbegin(), s.rend());
    for (char& c : r) {
        switch (c) {
            case 'A': c = 'T'; break;
            case 'T': c = 'A'; break;
            case 'C': c = 'G'; break;
            case 'G': c = 'C'; break;
        }
    }
    return r;
}

void report(char strand, const std::string& pat, const std::string& text) {
    std::vector<std::size_t> z = z_function(pat + '#' + text);
    std::cout << strand;
    for (std::size_t i = pat.size() + 1; i < z.size(); ++i)
        if (z[i] == pat.size()) std::cout << ' ' << i - pat.size() - 1;
    std::cout << '\n';
}

int main() {
    std::string text, pat;
    std::cin >> text >> pat;
    report('+', pat, text);
    report('-', reverse_complement(pat), text);
}
```

```hint
Inside the Z loop: start `z[i]` at `min(r - i, z[i - l])` when `i < r`, extend it by direct comparison, and
move the window `[l, r)` whenever `i + z[i] > r`.
```

```hint
A text position `i` in `P + '#' + T` corresponds to position `i - |P| - 1` in `T`.
```

```stdin
ACGTTTAACGAAACGT
AACG
```

```expected
+ 6 11
- 1
```

```stdin
TTGAATTCAAGAATTCG
GAATTC
```

```expected
+ 2 10
- 2 10
```

```stdin
AAAAA
GGG
```

```expected hidden
+
-
```

```stdin
ACGTACGT
CG
```

```expected hidden
+ 1 5
- 1 5
```

```checks
must z_function|\bz\s*\[ :: Use the Z-algorithm (a Z array).
```
:::

:::exercise Suffix trie queries {medium}
Build the **suffix trie** of `T$` and use it to answer occurrence queries. Each node should store how many
suffixes pass through it, so a query is a single walk from the root.

**Input:** the text `T` on the first line (letters `ACGT`, length at most 300), then `q`, then `q` patterns
(non-empty, letters `ACGT`), one per line.
**Output:** first a line `nodes: N` with the number of nodes in the suffix trie of `T$` (count the root).
Then one line per query: `<pattern> <count>`.

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Node {
    std::map<char, int> next;
    int count = 0;
};

int main() {
    std::string text;
    std::cin >> text;
    text += '$';
    std::vector<Node> nodes(1);
    // insert every suffix, then answer the queries
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Node {
    std::map<char, int> next;
    int count = 0;
};

int main() {
    std::string text;
    std::cin >> text;
    text += '$';
    std::vector<Node> nodes(1);
    for (std::size_t i = 0; i < text.size(); ++i) {
        int v = 0;
        for (std::size_t j = i; j < text.size(); ++j) {
            auto it = nodes[v].next.find(text[j]);
            int child;
            if (it == nodes[v].next.end()) {
                child = static_cast<int>(nodes.size());
                nodes[v].next[text[j]] = child;
                nodes.emplace_back();
            } else {
                child = it->second;
            }
            v = child;
            ++nodes[v].count;
        }
    }
    std::cout << "nodes: " << nodes.size() << '\n';
    int q;
    std::cin >> q;
    for (int k = 0; k < q; ++k) {
        std::string p;
        std::cin >> p;
        int v = 0;
        bool found = true;
        for (char c : p) {
            auto it = nodes[v].next.find(c);
            if (it == nodes[v].next.end()) { found = false; break; }
            v = it->second;
        }
        std::cout << p << ' ' << (found ? nodes[v].count : 0) << '\n';
    }
}
```

```hint
Insert suffix `i` by walking from the root along `text[i], text[i+1], ...`, creating missing children and
incrementing `count` on every node you step onto.
```

```hint
The suffix trie of `A$` has 4 nodes: the root, `A`, `A$` and `$`.
```

```stdin
ATATGCATAT
4
ATAT
AT
GC
TT
```

```expected
nodes: 54
ATAT 2
AT 4
GC 1
TT 0
```

```stdin
AAAA
3
A
AA
AAAAA
```

```expected
nodes: 10
A 4
AA 3
AAAAA 0
```

```stdin
G
2
G
C
```

```expected hidden
nodes: 4
G 1
C 0
```

```stdin
ACGTACGTTACG
5
ACG
CGT
T
TACG
GTTA
```

```expected hidden
nodes: 72
ACG 3
CGT 2
T 3
TACG 2
GTTA 1
```
:::
