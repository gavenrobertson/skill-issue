---
title: Newick and Comparing Trees
summary: The Newick format for trees, a recursive-descent parser and printer, canonical forms for deciding whether two rooted trees are the same, and comparing trees by their clades with the Robinson-Foulds distance.
---

## Trees as text: Newick

Phylogenetics software exchanges trees as **Newick** strings (named after Newick's restaurant in Dover,
New Hampshire, where the format was agreed on in 1986). The idea is nested parentheses:

```
((A:1.0,B:2.0)x:1.5,(C:0.5,(D:0.25,E:0.75)z:1.0)y:0.5)root;
```

- A **leaf** is its name: `A`.
- An **internal node** is a parenthesized, comma-separated list of its children, optionally followed by its
  own name: `(A,B)x`.
- Any node may be followed by `:length`, the length of the branch **above** it.
- The whole tree ends with `;`.

Names and lengths are optional, so `((A,B),(C,D));` is a valid tree, and so is `(,,(,));` (a tree with five
unnamed leaves). Whitespace between tokens is ignored. A rooted binary tree has two children at the root; an
unrooted tree is conventionally written with **three** children at the top level, `(A,B,(C,D));`, meaning the
"root" is just an arbitrary internal node.

## A recursive-descent parser

The grammar is recursive, and so is the simplest correct parser. Writing it as `subtree := '(' subtree
(',' subtree)* ')' name? (':' length)? | name? (':' length)?` translates directly into a function that calls
itself for each child:

```cpp run
#include <cctype>
#include <iostream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

struct Node {
    std::string name;
    double length = 0.0;
    bool hasLength = false;
    std::vector<int> children;
};

class NewickParser {
public:
    explicit NewickParser(std::string s) : s_(std::move(s)) {}

    std::vector<Node> parse() {
        subtree();                            // the root is node 0
        skip();
        if (peek() != ';') throw std::runtime_error("expected ';' at position " + std::to_string(i_));
        return std::move(nodes_);
    }

private:
    int subtree() {
        int id = static_cast<int>(nodes_.size());
        nodes_.emplace_back();
        skip();
        if (peek() == '(') {
            ++i_;
            while (true) {
                int child = subtree();
                nodes_[static_cast<std::size_t>(id)].children.push_back(child);   // re-index: the vector grew
                skip();
                char c = peek();
                ++i_;
                if (c == ')') break;
                if (c != ',') throw std::runtime_error("expected ',' or ')' at position " + std::to_string(i_ - 1));
            }
        }
        skip();
        std::string label;
        while (i_ < s_.size() && !is_special(s_[i_])) label += s_[i_++];
        nodes_[static_cast<std::size_t>(id)].name = label;
        skip();
        if (peek() == ':') {
            ++i_;
            skip();
            std::size_t used = 0;
            nodes_[static_cast<std::size_t>(id)].length = std::stod(s_.substr(i_), &used);
            nodes_[static_cast<std::size_t>(id)].hasLength = true;
            i_ += used;
        }
        return id;
    }
    static bool is_special(char c) {
        return c == '(' || c == ')' || c == ',' || c == ':' || c == ';' || std::isspace(static_cast<unsigned char>(c));
    }
    char peek() const { return i_ < s_.size() ? s_[i_] : '\0'; }
    void skip() {
        while (i_ < s_.size() && std::isspace(static_cast<unsigned char>(s_[i_]))) ++i_;
    }

    std::string s_;
    std::size_t i_ = 0;
    std::vector<Node> nodes_;
};

std::string to_newick(const std::vector<Node>& t, int v) {
    const Node& n = t[static_cast<std::size_t>(v)];
    std::string s;
    if (!n.children.empty()) {
        s += '(';
        for (std::size_t i = 0; i < n.children.size(); ++i) s += (i ? "," : "") + to_newick(t, n.children[i]);
        s += ')';
    }
    s += n.name;
    if (n.hasLength) {
        std::string len = std::to_string(n.length);                   // "1.500000"
        len.erase(len.find_last_not_of('0') + 1);                     // "1.5"
        if (len.back() == '.') len.pop_back();                        // "2." -> "2"
        s += ':' + len;
    }
    return s;
}

int main() {
    std::vector<Node> t = NewickParser("((A:1.0,B:2.0)x:1.5, (C:0.5,(D:0.25,E:0.75)z:1.0)y:0.5)root;").parse();
    std::cout << t.size() << " nodes\n";
    for (std::size_t i = 0; i < t.size(); ++i)
        std::cout << i << ": '" << t[i].name << "' children " << t[i].children.size() << '\n';
    std::cout << to_newick(t, 0) << ";\n";

    try {
        NewickParser("((A,B),C").parse();
    } catch (const std::exception& e) {
        std::cout << "error: " << e.what() << '\n';
    }
}
```

```output
9 nodes
0: 'root' children 2
1: 'x' children 2
2: 'A' children 0
3: 'B' children 0
4: 'y' children 2
5: 'C' children 0
6: 'z' children 2
7: 'D' children 0
8: 'E' children 0
((A:1,B:2)x:1.5,(C:0.5,(D:0.25,E:0.75)z:1)y:0.5)root;
error: expected ',' or ')' at position 8
```

Two details worth copying:

- The node is created **before** its children are parsed, so the root is always node 0 and nodes come out in
  **preorder**. After each recursive call, the code indexes `nodes_[id]` again instead of holding a
  reference: the recursive call may have grown (and reallocated) the vector.
- `std::stod(str, &used)` parses a number and tells you how many characters it consumed, which handles
  `0.25`, `2`, `1e-3` and `-0.5` alike.

> **Pitfall:** Real-world Newick has extras this parser ignores: quoted names (`'Homo sapiens'`), comments
> in square brackets (`[&support=0.95]`, used by BEAST and others), and underscores standing for spaces.
> Production code uses a library parser; for learning, the 60 lines above are the whole idea.

## When are two trees the same?

The same rooted tree can be written in many ways, because the order of children doesn't matter:
`((A,B),C);`, `(C,(B,A));` and `((B,A),C);` are one tree. To compare trees, put them into a **canonical
form**: sort the children of every node by a rule that depends only on the tree, not on how it was written.

With unique leaf names, a simple rule is: **order children by the smallest leaf name in their subtree.**
Compute that in postorder, sort, and print. Two rooted trees (ignoring branch lengths and internal names) are
identical exactly when their canonical strings are equal.

## Clades and the Robinson–Foulds distance

When trees differ, how different are they? Each internal node of a rooted tree defines a **clade**: the
set of leaves below it. The clade of the root (all leaves) and the clades of single leaves are in every tree
with those leaves, so they're **trivial**; the interesting ones are the rest.

> The (rooted) **Robinson–Foulds distance** between two trees on the same leaves is the number of
> non-trivial clades that are in **exactly one** of the two trees.

```cpp run
#include <iostream>
#include <set>
#include <string>
#include <vector>

// clades of a tree given as parent -> children lists; leaves are indices 0..L-1 with names
using Clade = std::set<std::string>;

Clade collect(const std::vector<std::vector<int>>& kids, const std::vector<std::string>& name, int v, std::set<Clade>& out) {
    if (kids[static_cast<std::size_t>(v)].empty()) return {name[static_cast<std::size_t>(v)]};
    Clade c;
    for (int ch : kids[static_cast<std::size_t>(v)]) {
        Clade sub = collect(kids, name, ch, out);
        c.insert(sub.begin(), sub.end());
    }
    out.insert(c);
    return c;
}

int main() {
    // tree 1: ((A,B),(C,D))   tree 2: ((A,C),(B,D))   nodes: 0..3 leaves A B C D, 4 root, 5 and 6 internal
    std::vector<std::string> name{"A", "B", "C", "D", "", "", ""};
    std::vector<std::vector<int>> t1{{}, {}, {}, {}, {5, 6}, {0, 1}, {2, 3}};
    std::vector<std::vector<int>> t2{{}, {}, {}, {}, {5, 6}, {0, 2}, {1, 3}};
    std::set<Clade> c1, c2;
    collect(t1, name, 4, c1);
    collect(t2, name, 4, c2);
    int rf = 0;
    for (const auto& c : c1) rf += c.size() < 4 && !c2.count(c);
    for (const auto& c : c2) rf += c.size() < 4 && !c1.count(c);
    std::cout << "RF = " << rf << '\n';
}
```

```output
RF = 4
```

Both trees have two non-trivial clades and share none, so the distance is 4, the maximum for two rooted
binary trees on four leaves. A distance of 0 means the same topology.

For **unrooted** trees, the analogue of a clade is a **split** (or bipartition): removing an edge cuts the
leaves into two sets. RF counts the non-trivial splits in exactly one tree; this module's challenges ask you
to implement it. RF is easy to compute and interpret, but coarse: moving a single leaf to the other side of the
tree can change almost every split.

:::quiz
Which Newick strings describe the same rooted tree as `((A,B),(C,D));`? (Select all.)

- [x] `((D,C),(B,A));`
- [ ] `((A,C),(B,D));`
- [x] `((C,D),(A,B));`
- [ ] `(A,B,(C,D));`

Swapping children doesn't change a tree. `((A,C),(B,D))` has different clades, and `(A,B,(C,D))` has a root with
three children: `A` and `B` don't form a clade.
:::

:::quiz
How many leaves and internal nodes does `((A,B,C),(D,E),F);` have?

- [ ] 6 leaves, 2 internal nodes
- [x] 6 leaves, 3 internal nodes
- [ ] 5 leaves, 3 internal nodes
- [ ] 6 leaves, 4 internal nodes

Leaves: A to F. Internal nodes: `(A,B,C)`, `(D,E)` and the outer parentheses (the root): one per `(`.
:::

## Exercises

:::exercise Newick at a glance {easy}
You can learn a lot about a Newick tree without parsing it. Every `(` opens one internal node, and every
comma separates two siblings, which gives **number of leaves = number of commas + 1** (each internal node with
`c` children contributes `c - 1` commas).

**Input:** one line, a Newick tree (every leaf has a name; names don't contain `(`, `)` or `,`).
**Output:** `leaves: L internal: I`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string s;
    std::getline(std::cin, s);
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>

int main() {
    std::string s;
    std::getline(std::cin, s);
    auto commas = std::count(s.begin(), s.end(), ',');
    auto opens = std::count(s.begin(), s.end(), '(');
    std::cout << "leaves: " << commas + 1 << " internal: " << opens << '\n';
}
```

```hint
`std::count(s.begin(), s.end(), ',')` counts a character in a string.
```

```stdin
((A:1.0,B:2.0)x:1.5,(C:0.5,(D:0.25,E:0.75)z:1.0)y:0.5)root;
```

```expected
leaves: 5 internal: 4
```

```stdin
A;
```

```expected
leaves: 1 internal: 0
```

```stdin
((A,B,C),(D,E),F);
```

```expected hidden
leaves: 6 internal: 3
```

```stdin
(((((Homo,Pan),Gorilla),Pongo),Hylobates),Macaca);
```

```expected hidden
leaves: 6 internal: 5
```
:::

:::exercise Root-to-leaf distances {medium}
Parse a Newick tree with branch lengths and print the distance from the root to every leaf (the sum of the
branch lengths on the path). A missing length counts as 0, and the root's own length (if any) is ignored.

**Input:** one line, a Newick tree with named leaves (unique names); lengths have at most 2 decimals.
**Output:** one line per leaf, `name distance`, sorted by name, with the distance printed with exactly 2
decimals.

```cpp starter
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string s;
    std::getline(std::cin, s);
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iomanip>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Node {
    std::string name;
    double length = 0.0;
    std::vector<int> children;
};

struct Parser {
    std::string s;
    std::size_t i = 0;
    std::vector<Node> nodes;

    static bool special(char c) { return c == '(' || c == ')' || c == ',' || c == ':' || c == ';' || std::isspace(static_cast<unsigned char>(c)); }
    void skip() { while (i < s.size() && std::isspace(static_cast<unsigned char>(s[i]))) ++i; }
    int subtree() {
        int id = static_cast<int>(nodes.size());
        nodes.emplace_back();
        skip();
        if (i < s.size() && s[i] == '(') {
            ++i;
            while (true) {
                int c = subtree();
                nodes[static_cast<std::size_t>(id)].children.push_back(c);
                skip();
                char ch = s[i++];
                if (ch == ')') break;
            }
        }
        skip();
        std::string label;
        while (i < s.size() && !special(s[i])) label += s[i++];
        nodes[static_cast<std::size_t>(id)].name = label;
        skip();
        if (i < s.size() && s[i] == ':') {
            ++i;
            skip();
            std::size_t used = 0;
            nodes[static_cast<std::size_t>(id)].length = std::stod(s.substr(i), &used);
            i += used;
        }
        return id;
    }
};

void walk(const std::vector<Node>& t, int v, double depth, std::vector<std::pair<std::string, double>>& out) {
    const Node& n = t[static_cast<std::size_t>(v)];
    if (n.children.empty()) out.emplace_back(n.name, depth);
    for (int c : n.children) walk(t, c, depth + t[static_cast<std::size_t>(c)].length, out);
}

int main() {
    Parser p;
    std::getline(std::cin, p.s);
    p.subtree();
    std::vector<std::pair<std::string, double>> leaves;
    walk(p.nodes, 0, 0.0, leaves);
    std::sort(leaves.begin(), leaves.end());
    std::cout << std::fixed << std::setprecision(2);
    for (const auto& [name, d] : leaves) std::cout << name << ' ' << d << '\n';
}
```

```hint
Use the recursive-descent parser from the lesson. Then a preorder walk carries the depth down: a child's
depth is its parent's depth plus the child's own branch length.
```

```hint
The root starts at depth 0 whatever its `:length` says: only branches **below** the root are on a root-to-leaf
path.
```

```stdin
((A:1.0,B:2.0)x:1.5,(C:0.5,(D:0.25,E:0.75)z:1.0)y:0.5)root;
```

```expected
A 2.50
B 3.50
C 1.00
D 1.75
E 2.25
```

```stdin
(Human:0.1, Chimp:0.12, (Mouse:0.3, Rat:0.28):0.45):0.7;
```

```expected
Chimp 0.12
Human 0.10
Mouse 0.75
Rat 0.73
```

```stdin
((a,b:1.5),c);
```

```expected hidden
a 0.00
b 1.50
c 0.00
```

```stdin
Solo;
```

```expected hidden
Solo 0.00
```
:::

:::exercise Clade differences {medium}
Compare two rooted trees on the same leaves by their clades.

**Input:** two lines, each a Newick tree (branch lengths and internal names may be present and are ignored;
leaf names are unique and both trees have the same leaves).
**Output:** first `RF: X`, the rooted Robinson–Foulds distance (non-trivial clades, of size at least 2 and
smaller than the number of leaves, in exactly one tree). Then each clade that is only in the first tree as
`- {A,B,...}`, then each clade only in the second as `+ {A,B,...}`. Within a clade, names are sorted and
comma-separated; within each group, clades are sorted lexicographically by that `{...}` string.

```cpp starter
#include <iostream>
#include <set>
#include <string>
#include <vector>

int main() {
    std::string t1, t2;
    std::getline(std::cin, t1);
    std::getline(std::cin, t2);
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <set>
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
    static bool special(char c) { return c == '(' || c == ')' || c == ',' || c == ':' || c == ';' || std::isspace(static_cast<unsigned char>(c)); }
    void skip() { while (i < s.size() && std::isspace(static_cast<unsigned char>(s[i]))) ++i; }
    int subtree() {
        int id = static_cast<int>(nodes.size());
        nodes.emplace_back();
        skip();
        if (i < s.size() && s[i] == '(') {
            ++i;
            while (true) {
                int c = subtree();
                nodes[static_cast<std::size_t>(id)].children.push_back(c);
                skip();
                if (s[i++] == ')') break;
            }
        }
        skip();
        std::string label;
        while (i < s.size() && !special(s[i])) label += s[i++];
        nodes[static_cast<std::size_t>(id)].name = label;
        skip();
        if (i < s.size() && s[i] == ':') {
            ++i;
            while (i < s.size() && !special(s[i])) ++i;     // skip the length
        }
        return id;
    }
};

std::vector<std::string> clades(const std::vector<Node>& t, int v, std::set<std::vector<std::string>>& out) {
    const Node& n = t[static_cast<std::size_t>(v)];
    if (n.children.empty()) return {n.name};
    std::vector<std::string> all;
    for (int c : n.children) {
        auto sub = clades(t, c, out);
        all.insert(all.end(), sub.begin(), sub.end());
    }
    std::sort(all.begin(), all.end());
    out.insert(all);
    return all;
}

std::set<std::string> nontrivial(const std::string& newick) {
    Parser p;
    p.s = newick;
    p.subtree();
    std::set<std::vector<std::string>> cs;
    std::size_t leaves = clades(p.nodes, 0, cs).size();
    std::set<std::string> out;
    for (const auto& c : cs) {
        if (c.size() < 2 || c.size() >= leaves) continue;
        std::string s = "{";
        for (std::size_t i = 0; i < c.size(); ++i) s += (i ? "," : "") + c[i];
        out.insert(s + "}");
    }
    return out;
}

int main() {
    std::string t1, t2;
    std::getline(std::cin, t1);
    std::getline(std::cin, t2);
    std::set<std::string> a = nontrivial(t1), b = nontrivial(t2);
    std::vector<std::string> onlyA, onlyB;
    for (const auto& c : a) if (!b.count(c)) onlyA.push_back(c);
    for (const auto& c : b) if (!a.count(c)) onlyB.push_back(c);
    std::cout << "RF: " << onlyA.size() + onlyB.size() << '\n';
    for (const auto& c : onlyA) std::cout << "- " << c << '\n';
    for (const auto& c : onlyB) std::cout << "+ " << c << '\n';
}
```

```hint
Compute each node's clade in postorder as a **sorted** vector of names, and collect them in a
`std::set<std::vector<std::string>>`: equal clades written in different orders become equal vectors.
```

```hint
Turn each clade into its `{A,B}` string before comparing: a `std::set<std::string>` then gives you the
required output order for free.
```

```stdin
((A,B),(C,D));
((A,C),(B,D));
```

```expected
RF: 4
- {A,B}
- {C,D}
+ {A,C}
+ {B,D}
```

```stdin
(((A:1,B:1)ab:2,C:3):1,(D:2,E:2):2);
((C,(B,A)),(E,D));
```

```expected
RF: 0
```

```stdin
((A,B,C),(D,E));
(((A,B),C),(D,E));
```

```expected hidden
RF: 1
+ {A,B}
```

```stdin
(((Human,Chimp),Gorilla),(Mouse,Rat),Dog);
(((Human,Gorilla),Chimp),Mouse,(Rat,Dog));
```

```expected hidden
RF: 4
- {Chimp,Human}
- {Mouse,Rat}
+ {Dog,Rat}
+ {Gorilla,Human}
```
:::

:::exercise Same rooted tree? {hard}
Decide whether two Newick strings describe the same **rooted topology**, ignoring branch lengths, internal
node names and the order of children.

Write each tree in **canonical form**: leaves are their names; an internal node is `(` + its children's
canonical forms joined by commas + `)`, with the children ordered by the **smallest leaf name** in their
subtree; the tree ends with `;`. Trees may contain polytomies (nodes with more than two children) and nodes with
a single child, which are kept as they are.

**Input:** two lines, each a Newick tree. Leaf names are unique within a tree.
**Output:** the canonical form of the first tree, the canonical form of the second, then `same` or `different`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string a, b;
    std::getline(std::cin, a);
    std::getline(std::cin, b);
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Node {
    std::string name;
    std::vector<int> children;
};

struct Parser {
    std::string s;
    std::size_t i = 0;
    std::vector<Node> nodes;
    static bool special(char c) { return c == '(' || c == ')' || c == ',' || c == ':' || c == ';' || std::isspace(static_cast<unsigned char>(c)); }
    void skip() { while (i < s.size() && std::isspace(static_cast<unsigned char>(s[i]))) ++i; }
    int subtree() {
        int id = static_cast<int>(nodes.size());
        nodes.emplace_back();
        skip();
        if (i < s.size() && s[i] == '(') {
            ++i;
            while (true) {
                int c = subtree();
                nodes[static_cast<std::size_t>(id)].children.push_back(c);
                skip();
                if (s[i++] == ')') break;
            }
        }
        skip();
        std::string label;
        while (i < s.size() && !special(s[i])) label += s[i++];
        nodes[static_cast<std::size_t>(id)].name = label;
        skip();
        if (i < s.size() && s[i] == ':') {
            ++i;
            while (i < s.size() && !special(s[i])) ++i;
        }
        return id;
    }
};

// returns {smallest leaf name, canonical string}
std::pair<std::string, std::string> canon(const std::vector<Node>& t, int v) {
    const Node& n = t[static_cast<std::size_t>(v)];
    if (n.children.empty()) return {n.name, n.name};
    std::vector<std::pair<std::string, std::string>> parts;
    for (int c : n.children) parts.push_back(canon(t, c));
    std::sort(parts.begin(), parts.end());
    std::string s = "(";
    for (std::size_t i = 0; i < parts.size(); ++i) s += (i ? "," : "") + parts[i].second;
    return {parts[0].first, s + ")"};
}

std::string canonical(const std::string& newick) {
    Parser p;
    p.s = newick;
    p.subtree();
    return canon(p.nodes, 0).second + ";";
}

int main() {
    std::string a, b;
    std::getline(std::cin, a);
    std::getline(std::cin, b);
    std::string ca = canonical(a), cb = canonical(b);
    std::cout << ca << '\n' << cb << '\n' << (ca == cb ? "same" : "different") << '\n';
}
```

```hint
Have the recursive function return **two** things for each subtree: its smallest leaf name (the sort key) and
its canonical string. A `std::pair<std::string, std::string>` sorts by its first member, which is exactly the
rule.
```

```hint
Internal names and lengths must not leak into the canonical form: parse them, then drop them.
```

```stdin
((A,B),(C,D));
((D,C),(B,A));
```

```expected
((A,B),(C,D));
((A,B),(C,D));
same
```

```stdin
((A:1,B:2)x:3,C:1)root;
(A,(B,C));
```

```expected
((A,B),C);
(A,(B,C));
different
```

```stdin
((Dog,(Mouse,Rat)),((Gorilla,(Human,Chimp)),Orangutan));
(((Chimp,Human)hc,Gorilla)hcg:0.5,Orangutan,(Rat,Mouse,Dog));
```

```expected hidden
((((Chimp,Human),Gorilla),Orangutan),(Dog,(Mouse,Rat)));
(((Chimp,Human),Gorilla),(Dog,Mouse,Rat),Orangutan);
different
```

```stdin
((E,(F,G),A),(B,(C,D)));
(((C,D),B),(A,E,(G,F)));
```

```expected hidden
((A,E,(F,G)),(B,(C,D)));
((A,E,(F,G)),(B,(C,D)));
same
```

```stdin
((A));
(A);
```

```expected hidden
((A));
(A);
different
```
:::
