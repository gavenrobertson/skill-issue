---
title: Small Parsimony and Fitch's Algorithm
summary: Scoring a tree by the fewest mutations that explain the data, Fitch's bottom-up and top-down passes with bitmasks, reconstructing ancestral sequences, Sankoff's weighted generalization, and searching tree space.
---

## The most economical history

Distance methods summarize sequences by numbers. **Character-based** methods work with the alignment
columns directly. The oldest of them is **maximum parsimony**: prefer the tree that explains the observed
sequences with the **fewest mutations**.

It splits into two problems:

- **Small parsimony:** given a tree (topology fixed) and the sequences at its leaves, assign sequences to the
  internal nodes so that the total number of changes along the edges is minimal. That minimum is the tree's
  **parsimony score**. It's solvable exactly and fast.
- **Large parsimony:** find the tree with the smallest score. That's NP-hard, and is attacked by heuristic
  search over trees.

Columns of the alignment are independent under parsimony, so we can solve one column (a **character**) at a
time and add up the scores.

## Fitch's algorithm

For a **rooted binary** tree and one character, **Fitch's algorithm** (1971) works in two passes.

**Bottom-up (postorder):** compute a set of candidate states `S(v)` for every node.

- A leaf's set is its observed state: `{A}`.
- For an internal node with children `l` and `r`: if `S(l) ∩ S(r)` is non-empty, `S(v)` is that
  intersection (no mutation needed here). Otherwise `S(v) = S(l) ∪ S(r)`, and the score goes up by **1**.

The final count is the minimum number of mutations for this character.

**Top-down (preorder):** choose actual states. The root takes any state in `S(root)`. A child takes its
parent's state if that state is in the child's set (no change on that edge), and otherwise any state from its
own set (one change). Every choice made this way gives an optimal reconstruction; to make it unique we'll
always take the **alphabetically smallest** option.

With four bases, a set fits in 4 bits: `A = 1, C = 2, G = 4, T = 8`. Intersection is `&`, union is `|`, and
"is the set empty" is `== 0`. The smallest state is the lowest set bit.

```cpp run
#include <iostream>
#include <string>
#include <vector>

struct Node {
    std::string name;
    std::vector<int> children;   // 0 or 2
    char state = '?';            // for leaves: the observed base
    unsigned set = 0;
};

unsigned bit(char c) { return c == 'A' ? 1u : c == 'C' ? 2u : c == 'G' ? 4u : 8u; }
char smallest(unsigned s) { return (s & 1u) ? 'A' : (s & 2u) ? 'C' : (s & 4u) ? 'G' : 'T'; }

int up(std::vector<Node>& t, int v) {                // postorder: returns the number of mutations below v
    Node& n = t[static_cast<std::size_t>(v)];
    if (n.children.empty()) {
        n.set = bit(n.state);
        return 0;
    }
    int l = n.children[0], r = n.children[1];
    int score = up(t, l) + up(t, r);
    unsigned a = t[static_cast<std::size_t>(l)].set, b = t[static_cast<std::size_t>(r)].set;
    Node& m = t[static_cast<std::size_t>(v)];
    if (a & b) m.set = a & b;
    else {
        m.set = a | b;
        ++score;
    }
    return score;
}

void down(std::vector<Node>& t, int v, char parent) {   // preorder: choose states
    Node& n = t[static_cast<std::size_t>(v)];
    if (parent != '?' && (n.set & bit(parent))) n.state = parent;
    else n.state = smallest(n.set);
    for (int c : n.children) down(t, c, n.state);
}

int main() {
    // ((A,C)x,(A,G)y)root   with leaves A C A G
    std::vector<Node> t{{"root", {1, 4}}, {"x", {2, 3}}, {"leaf1", {}, 'A'}, {"leaf2", {}, 'C'},
                        {"y", {5, 6}}, {"leaf3", {}, 'A'}, {"leaf4", {}, 'G'}};
    int score = up(t, 0);
    down(t, 0, '?');
    std::cout << "score " << score << '\n';
    for (const auto& n : t) {
        std::string set;
        for (char c : {'A', 'C', 'G', 'T'})
            if (n.set & bit(c)) set += c;
        std::cout << n.name << " {" << set << "} -> " << n.state << '\n';
    }
}
```

```output
score 2
root {A} -> A
x {AC} -> A
leaf1 {A} -> A
leaf2 {C} -> C
y {AG} -> A
leaf3 {A} -> A
leaf4 {G} -> G
```

The leaves `A, C, A, G` need at least 2 mutations (three distinct states). Both `x` and `y` have no common
state between their children (`{A} ∩ {C}` and `{A} ∩ {G}` are empty), costing one each; at the root,
`{A,C} ∩ {A,G} = {A}` costs nothing. The reconstruction puts `A` at every internal node.

> **Note:** Fitch is defined for binary trees. For a node with more children, the generalization keeps the
> states that occur in the **largest number** of children's sets and adds `(children - that count)` to the
> score. We'll stick to binary trees.

## Weighted parsimony: Sankoff

Fitch counts every change as 1. But transitions (`A ↔ G`, `C ↔ T`, chemically similar) happen far more often
than transversions, so a change `A → G` should cost less than `A → T`. **Sankoff's algorithm** (1975)
handles any cost matrix `w(a, b)` with dynamic programming: for every node `v` and every state `t`, let
`s_v(t)` be the minimum cost of the subtree below `v` if `v` has state `t`.

> Leaf: `s_v(t) = 0` if `t` is the observed state, `∞` otherwise.
> Internal: `s_v(t) = Σ over children c of min over u of (s_c(u) + w(t, u))`.

The score is `min_t s_root(t)`. With `w(a, b) = 1` for `a != b` it gives the same score as Fitch. One of this
module's challenges implements it.

## Searching for the best tree

Large parsimony is hard because there are `(2n-5)!!` trees. Practical programs (PAUP\*, TNT) use local search:
start from a quick tree (from neighbor joining, or by adding taxa one at a time), then repeatedly try small
rearrangements and keep any that lower the score:

- **NNI** (nearest neighbour interchange): around an internal edge with four subtrees `A, B | C, D`, swap to
  `A, C | B, D` or `A, D | B, C`. Each internal edge has 2 neighbours, so there are `2(n - 3)` NNI moves.
- **SPR** (subtree prune and regraft) and **TBR** (tree bisection and reconnection) are bigger moves that
  escape more local optima.

> **Warning:** Parsimony is statistically **inconsistent** in some situations: when two unrelated lineages
> both evolve fast, their parallel changes look like shared history, and parsimony groups them together, more
> confidently the more data you add. This is **long-branch attraction** (Felsenstein, 1978), and the main reason
> model-based methods (maximum likelihood, Bayesian inference) dominate today.

:::quiz
In Fitch's bottom-up pass, the children of a node have sets `{A, G}` and `{C}`. What happens?

- [ ] The node's set is `{A, G}` and the score is unchanged.
- [x] The node's set is `{A, C, G}` and the score increases by 1.
- [ ] The node's set is empty.
- [ ] The score increases by 2.

The intersection is empty, so the node takes the union and one mutation is counted.
:::

:::quiz
Leaves of a binary tree show the states `A, A, A, A, G`. What is the parsimony score of this character on any
binary tree?

- [ ] 0
- [x] 1
- [ ] 2
- [ ] It depends on the tree.

One mutation on the branch leading to the `G` leaf explains the data on every tree, and you need at least one
because two states occur. A character where only one taxon differs is **uninformative**: it can't prefer one
tree over another.
:::

## Exercises

:::exercise Fitch score of one site {easy}
The tree is given in Newick, and every leaf's **name is its state**, a single letter `A`, `C`, `G` or `T`. The
starter already parses the tree. Run Fitch's bottom-up pass and print the parsimony score.

**Input:** one line: a rooted binary tree in Newick (every internal node has exactly two children).
**Output:** the parsimony score.

```cpp starter
#include <cctype>
#include <iostream>
#include <string>
#include <vector>

struct Node {
    std::string name;
    std::vector<int> children;
};

struct Parser {
    std::string s;
    std::size_t i = 0;
    std::vector<Node> nodes;
    int subtree() {
        int id = static_cast<int>(nodes.size());
        nodes.emplace_back();
        if (s[i] == '(') {
            ++i;
            while (true) {
                int c = subtree();
                nodes[static_cast<std::size_t>(id)].children.push_back(c);
                if (s[i++] == ')') break;
            }
        }
        while (i < s.size() && std::isalpha(static_cast<unsigned char>(s[i]))) nodes[static_cast<std::size_t>(id)].name += s[i++];
        return id;
    }
};

int main() {
    Parser p;
    std::cin >> p.s;
    p.subtree();          // p.nodes[0] is the root
    std::cout << 0 << '\n';
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <string>
#include <vector>

struct Node {
    std::string name;
    std::vector<int> children;
};

struct Parser {
    std::string s;
    std::size_t i = 0;
    std::vector<Node> nodes;
    int subtree() {
        int id = static_cast<int>(nodes.size());
        nodes.emplace_back();
        if (s[i] == '(') {
            ++i;
            while (true) {
                int c = subtree();
                nodes[static_cast<std::size_t>(id)].children.push_back(c);
                if (s[i++] == ')') break;
            }
        }
        while (i < s.size() && std::isalpha(static_cast<unsigned char>(s[i]))) nodes[static_cast<std::size_t>(id)].name += s[i++];
        return id;
    }
};

unsigned bit(char c) { return c == 'A' ? 1u : c == 'C' ? 2u : c == 'G' ? 4u : 8u; }

unsigned fitch(const std::vector<Node>& t, int v, int& score) {
    const Node& n = t[static_cast<std::size_t>(v)];
    if (n.children.empty()) return bit(n.name[0]);
    unsigned a = fitch(t, n.children[0], score), b = fitch(t, n.children[1], score);
    if (a & b) return a & b;
    ++score;
    return a | b;
}

int main() {
    Parser p;
    std::cin >> p.s;
    p.subtree();
    int score = 0;
    fitch(p.nodes, 0, score);
    std::cout << score << '\n';
}
```

```hint
Represent each set as a 4-bit mask: `A = 1, C = 2, G = 4, T = 8`. A recursive function can return the node's
mask and add to a score passed by reference.
```

```stdin
((A,C),(A,G));
```

```expected
2
```

```stdin
((A,A),(A,A));
```

```expected
0
```

```stdin
(((A,C),(G,T)),((A,C),(G,T)));
```

```expected hidden
6
```

```stdin
(G,(G,(G,(G,C))));
```

```expected hidden
1
```
:::

:::exercise Parsimony score of an alignment {medium}
Compute the total parsimony score of an alignment on a given tree: the sum of the Fitch scores of all columns.

**Input:** the first line is a rooted binary tree in Newick whose leaves are taxon names (internal nodes are
unnamed; no branch lengths). Then `n` lines `name sequence`, one per leaf, all sequences the same length.
**Output:** two lines: `score: S` and `per site:` followed by the score of each column, each preceded by one space.

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::string newick;
    std::cin >> newick;
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Node {
    std::string name;
    std::vector<int> children;
};

struct Parser {
    std::string s;
    std::size_t i = 0;
    std::vector<Node> nodes;
    int subtree() {
        int id = static_cast<int>(nodes.size());
        nodes.emplace_back();
        if (s[i] == '(') {
            ++i;
            while (true) {
                int c = subtree();
                nodes[static_cast<std::size_t>(id)].children.push_back(c);
                if (s[i++] == ')') break;
            }
        }
        while (i < s.size() && (std::isalnum(static_cast<unsigned char>(s[i])) || s[i] == '_'))
            nodes[static_cast<std::size_t>(id)].name += s[i++];
        return id;
    }
};

unsigned bit(char c) { return c == 'A' ? 1u : c == 'C' ? 2u : c == 'G' ? 4u : 8u; }

unsigned fitch(const std::vector<Node>& t, int v, const std::map<std::string, std::string>& seq, std::size_t site, int& score) {
    const Node& n = t[static_cast<std::size_t>(v)];
    if (n.children.empty()) return bit(seq.at(n.name)[site]);
    unsigned a = fitch(t, n.children[0], seq, site, score), b = fitch(t, n.children[1], seq, site, score);
    if (a & b) return a & b;
    ++score;
    return a | b;
}

int main() {
    Parser p;
    std::cin >> p.s;
    p.subtree();
    std::map<std::string, std::string> seq;
    std::string name, s;
    while (std::cin >> name >> s) seq[name] = s;
    std::size_t L = seq.begin()->second.size();
    int total = 0;
    std::vector<int> per;
    for (std::size_t site = 0; site < L; ++site) {
        int score = 0;
        fitch(p.nodes, 0, seq, site, score);
        per.push_back(score);
        total += score;
    }
    std::cout << "score: " << total << '\n' << "per site:";
    for (int x : per) std::cout << ' ' << x;
    std::cout << '\n';
}
```

```hint
Parse the tree once, read the sequences into a `std::map<std::string, std::string>`, then run Fitch once per
column, looking up each leaf's base by name.
```

```stdin
((Human,Chimp),(Mouse,Rat));
Human ACGTAC
Chimp ACGTTC
Mouse GCATAA
Rat GCTTAA
```

```expected
score: 5
per site: 1 0 2 0 1 1
```

```stdin
(a,b);
a AAAA
b AACT
```

```expected
score: 2
per site: 0 0 1 1
```

```stdin
(((t1,t2),t3),(t4,(t5,t6)));
t1 ACGTTGCA
t2 ACGATGCA
t3 ACCTTGGA
t4 TCGTAGCT
t5 TCGAAGCT
t6 TCCTAGGT
```

```expected hidden
score: 9
per site: 1 0 2 2 1 0 2 1
```
:::

:::exercise Ancestral sequences {hard}
Reconstruct the most parsimonious ancestral sequences with both Fitch passes, using these choice rules for every
column:

- The root takes the alphabetically smallest state of its Fitch set.
- Any other internal node takes its parent's state if that state is in its own set; otherwise the
  alphabetically smallest state of its set.

**Input:** the first line is a rooted binary tree in Newick in which **every node has a name** (leaves and
internal nodes; no branch lengths). Then one line `name sequence` per leaf, sequences of equal length.
**Output:** `score: S` (the total parsimony score). Then one line `name sequence` for each **internal** node in
preorder (a node before its children, children in the order written). Then `changes: C`, the total number of
positions at which a node's sequence differs from its parent's, summed over all edges (it must equal `S`).

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::string newick;
    std::cin >> newick;
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Node {
    std::string name;
    std::vector<int> children;
    std::vector<unsigned> sets;
    std::string seq;
};

struct Parser {
    std::string s;
    std::size_t i = 0;
    std::vector<Node> nodes;
    int subtree() {
        int id = static_cast<int>(nodes.size());
        nodes.emplace_back();
        if (s[i] == '(') {
            ++i;
            while (true) {
                int c = subtree();
                nodes[static_cast<std::size_t>(id)].children.push_back(c);
                if (s[i++] == ')') break;
            }
        }
        while (i < s.size() && (std::isalnum(static_cast<unsigned char>(s[i])) || s[i] == '_'))
            nodes[static_cast<std::size_t>(id)].name += s[i++];
        return id;
    }
};

unsigned bit(char c) { return c == 'A' ? 1u : c == 'C' ? 2u : c == 'G' ? 4u : 8u; }
char smallest(unsigned s) { return (s & 1u) ? 'A' : (s & 2u) ? 'C' : (s & 4u) ? 'G' : 'T'; }

int up(std::vector<Node>& t, int v, std::size_t L) {
    std::vector<int> kids = t[static_cast<std::size_t>(v)].children;
    if (kids.empty()) {
        Node& n = t[static_cast<std::size_t>(v)];
        n.sets.clear();
        for (char c : n.seq) n.sets.push_back(bit(c));
        return 0;
    }
    int score = up(t, kids[0], L) + up(t, kids[1], L);
    const auto& a = t[static_cast<std::size_t>(kids[0])].sets;
    const auto& b = t[static_cast<std::size_t>(kids[1])].sets;
    std::vector<unsigned> mine(L);
    for (std::size_t s = 0; s < L; ++s) {
        if (a[s] & b[s]) mine[s] = a[s] & b[s];
        else {
            mine[s] = a[s] | b[s];
            ++score;
        }
    }
    t[static_cast<std::size_t>(v)].sets = std::move(mine);
    return score;
}

void down(std::vector<Node>& t, int v, const std::string* parent, std::vector<int>& order) {
    Node& n = t[static_cast<std::size_t>(v)];
    if (!n.children.empty()) {
        n.seq.assign(n.sets.size(), '?');
        for (std::size_t s = 0; s < n.sets.size(); ++s)
            n.seq[s] = (parent && (n.sets[s] & bit((*parent)[s]))) ? (*parent)[s] : smallest(n.sets[s]);
        order.push_back(v);
    }
    std::vector<int> kids = n.children;
    for (int c : kids) down(t, c, &t[static_cast<std::size_t>(v)].seq, order);
}

int main() {
    Parser p;
    std::cin >> p.s;
    p.subtree();
    std::map<std::string, std::string> seq;
    std::string name, s;
    while (std::cin >> name >> s) seq[name] = s;
    std::size_t L = seq.begin()->second.size();
    for (auto& n : p.nodes)
        if (n.children.empty()) n.seq = seq.at(n.name);
    int score = up(p.nodes, 0, L);
    std::vector<int> order;
    down(p.nodes, 0, nullptr, order);
    std::cout << "score: " << score << '\n';
    for (int v : order) std::cout << p.nodes[static_cast<std::size_t>(v)].name << ' ' << p.nodes[static_cast<std::size_t>(v)].seq << '\n';
    int changes = 0;
    for (const auto& n : p.nodes)
        for (int c : n.children)
            for (std::size_t k = 0; k < L; ++k) changes += n.seq[k] != p.nodes[static_cast<std::size_t>(c)].seq[k];
    std::cout << "changes: " << changes << '\n';
}
```

```hint
Store one set per column at every node (`std::vector<unsigned>`), computed bottom-up. Then go top-down and build
each internal node's sequence column by column from its parent's sequence.
```

```hint
Careful with references into `std::vector<Node>` during recursion: as long as no nodes are added, references
stay valid, but copying the children list before recursing makes that obvious.
```

```hint
The `changes` line is a free self-check: counting the differences along edges of your reconstruction must give
exactly the Fitch score.
```

```stdin
((Human,Chimp)hc,(Mouse,Rat)mr)root;
Human ACGTAC
Chimp ACGTTC
Mouse GCATAA
Rat GCTTAA
```

```expected
score: 5
root ACATAA
hc ACGTAC
mr GCATAA
changes: 5
```

```stdin
((a,b)x,c)r;
a ACGT
b TGCA
c AGGA
```

```expected
score: 4
r AGGA
x AGGA
changes: 4
```

```stdin
(((t1,t2)n12,t3)n123,(t4,(t5,t6)n56)n456)root;
t1 ACGTTGCA
t2 ACGATGCA
t3 ACCTTGGA
t4 TCGTAGCT
t5 TCGAAGCT
t6 TCCTAGGT
```

```expected hidden
score: 9
root ACGTAGCA
n123 ACGTTGCA
n12 ACGTTGCA
n456 TCGTAGCT
n56 TCGTAGCT
changes: 9
```

```stdin
(x,y)anc;
x CCCC
y CCCC
```

```expected hidden
score: 0
anc CCCC
changes: 0
```
:::
