---
title: Evolution as Trees
summary: What a phylogenetic tree claims, rooted versus unrooted trees, branch lengths, how fast the number of possible trees grows, and how to store and traverse trees in C++.
---

## Trees of descent

All living things descend from common ancestors. When a population splits into two that stop
interbreeding, each lineage accumulates its own mutations, and the two drift apart. Repeat that for a few
billion years and the history of life is a **tree**: a **phylogeny**.

A phylogenetic tree makes precise claims:

- **Leaves** (tips) are the things we observe today: species, strains of a virus, copies of a gene,
  individual patients' viral samples. Biologists call them **taxa** (singular *taxon*).
- **Internal nodes** are hypothetical **ancestors** that we never observe. A node with two children is a
  split of one lineage into two.
- **Branch lengths** measure change along each lineage: usually the expected number of substitutions per
  site, sometimes time.
- A **clade** is an ancestor together with **all** of its descendants. "Birds are a clade inside
  dinosaurs" is a statement about a tree.

The task of **phylogenetics** is to infer that tree from data: usually aligned DNA or protein sequences of
the taxa (the alignment module showed how to align them). Uses range from the tree of life to tracking an
epidemic (SARS-CoV-2 variants were named from a constantly updated phylogeny of millions of genomes) and
finding where a gene came from.

## Rooted and unrooted

A **rooted** tree has a distinguished node, the most recent common ancestor of everything in it, and
direction: time flows from the root to the leaves. An **unrooted** tree only says how the taxa are connected,
not where the ancestor sits.

```
rooted:                      unrooted (same tree without the root):

        root                     A           C
       /    \                     \         /
      x      y                     x ----- y
     / \    / \                   /         \
    A   B  C   D                 B           D
```

Most inference methods (distance methods, parsimony, maximum likelihood) produce **unrooted** trees, because
the data don't tell you which way time runs. To root a tree, add an **outgroup**: a taxon known to have
branched off before all the others (a fish when studying mammals). The root goes on the branch leading to
the outgroup.

In a **binary** (fully resolved) tree, each internal node of a rooted tree has two children; in an unrooted
tree each internal node has degree 3. A node with more children is a **polytomy**: either a genuinely rapid
radiation, or (usually) a sign that the data couldn't resolve the order of splits.

## How many trees are there?

For `n` labeled leaves there are

> `(2n - 5)!! = 1 · 3 · 5 · ... · (2n - 5)` unrooted binary trees, and `(2n - 3)!!` rooted ones.

Why: an unrooted binary tree with `n` leaves has `2n - 3` edges. Attaching the next leaf in the middle of any
of those edges gives a different tree with `n + 1` leaves, so each step multiplies the count by `2n - 3`.
Rooting a tree means choosing one of its `2n - 3` edges for the root, which gives the rooted count.

```cpp run
#include <iostream>

int main() {
    unsigned long long unrooted = 1;                  // n = 3: a single tree
    for (int n = 3; n <= 19; ++n) {
        if (n > 3) unrooted *= static_cast<unsigned long long>(2 * n - 5);
        if (n == 3 || n == 4 || n == 5 || n == 10 || n == 15 || n == 19)
            std::cout << n << " taxa: " << unrooted << " unrooted trees\n";
    }
}
```

```output
3 taxa: 1 unrooted trees
4 taxa: 3 unrooted trees
5 taxa: 15 unrooted trees
10 taxa: 2027025 unrooted trees
15 taxa: 7905853580625 unrooted trees
19 taxa: 6332659870762850625 unrooted trees
```

With 20 taxa the count passes 10^20, more than `unsigned long long` can hold, and real studies have
thousands of taxa. Trying every tree is out of the question, which is why tree inference relies on
algorithms that **build** a tree directly (distance methods, the next lessons) or on heuristic search.

## Trees in C++

There are many ways to store a tree. For phylogenetics a simple, robust choice is a `std::vector` of nodes
that refer to each other by **index**:

```cpp
struct Node {
    std::string name;            // leaf label (may be empty for internal nodes)
    double length = 0.0;         // length of the branch to the parent
    int parent = -1;             // -1 for the root
    std::vector<int> children;
};
std::vector<Node> tree;
```

Indices don't dangle when the vector grows, copying a tree is just copying the vector, and there's no
manual memory management.

## Traversals

Almost every tree algorithm is one of two traversals:

- **Preorder**: visit a node, then its subtrees. Information flows **down** from the root (depths, ancestor
  states).
- **Postorder**: visit the subtrees, then the node. Information flows **up** from the leaves (leaf counts,
  heights, the parsimony algorithm of lesson 5).

```cpp run
#include <algorithm>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Node {
    std::string name;
    double length = 0.0;
    int parent = -1;
    std::vector<int> children;
};

int add(std::vector<Node>& t, std::string name, int parent, double length) {
    t.push_back(Node{std::move(name), length, parent, {}});
    int id = static_cast<int>(t.size()) - 1;
    if (parent >= 0) t[static_cast<std::size_t>(parent)].children.push_back(id);
    return id;
}

void preorder(const std::vector<Node>& t, int v, double depth) {
    const Node& n = t[static_cast<std::size_t>(v)];
    if (n.children.empty()) std::cout << n.name << " at depth " << depth << '\n';
    for (int c : n.children) preorder(t, c, depth + t[static_cast<std::size_t>(c)].length);
}

int leaves(const std::vector<Node>& t, int v) {      // postorder: children first
    const Node& n = t[static_cast<std::size_t>(v)];
    if (n.children.empty()) return 1;
    int sum = 0;
    for (int c : n.children) sum += leaves(t, c);
    return sum;
}

int height(const std::vector<Node>& t, int v) {      // edges on the longest root-to-leaf path
    int h = 0;
    for (int c : t[static_cast<std::size_t>(v)].children) h = std::max(h, 1 + height(t, c));
    return h;
}

int main() {
    std::vector<Node> t;
    int root = add(t, "root", -1, 0);
    int x = add(t, "x", root, 1.5);
    int y = add(t, "y", root, 0.5);
    add(t, "A", x, 1.0);
    add(t, "B", x, 2.0);
    add(t, "C", y, 0.5);
    int z = add(t, "z", y, 1.0);
    add(t, "D", z, 0.25);
    add(t, "E", z, 0.75);

    preorder(t, root, 0.0);
    std::cout << "leaves: " << leaves(t, root) << ", height: " << height(t, root) << '\n';
}
```

```output
A at depth 2.5
B at depth 3.5
C at depth 1
D at depth 1.75
E at depth 2.25
leaves: 5, height: 3
```

Recursion is natural here and fine for trees with a few thousand levels. A tree built from a "caterpillar"
of 100 000 taxa is 100 000 levels deep and would overflow the call stack: production code uses an explicit
stack, or computes a postorder once (each node after its children) and then loops over it.

## Distances along the tree

The **patristic distance** between two nodes is the sum of the branch lengths on the path between them. The
path goes up from each node to their **lowest common ancestor** (LCA), the deepest node that is an ancestor
of both. A simple way to find it: lift the deeper node until both are at the same depth (in edges), then lift
both together until they meet.

:::quiz
How many unrooted binary trees are there for 6 taxa?

- [ ] 15
- [x] 105
- [ ] 945
- [ ] 720

`(2·6 - 5)!! = 7!! = 1·3·5·7 = 105`. With 5 taxa there are 15, with 7 there are 945.
:::

:::quiz
You want to compute, for every node, the number of leaves below it. Which traversal fits?

- [ ] Preorder, because the root comes first.
- [x] Postorder, because a node's count is the sum of its children's counts.
- [ ] Level order, because leaves are on the last level.
- [ ] Any order works without changes.

A node's value depends on its children's values, so the children must be finished first: postorder.
:::

## Exercises

:::exercise Counting trees {easy}
Print the number of rooted and unrooted binary trees on `n` labeled leaves.

**Input:** `n` (`3 <= n <= 18`).
**Output:** two lines, `rooted: R` and `unrooted: U`, with `R = (2n-3)!!` and `U = (2n-5)!!`.

```cpp starter
#include <iostream>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <iostream>

unsigned long long double_factorial(int m) {    // m!! for odd m >= -1
    unsigned long long r = 1;
    for (int i = m; i > 1; i -= 2) r *= static_cast<unsigned long long>(i);
    return r;
}

int main() {
    int n;
    std::cin >> n;
    std::cout << "rooted: " << double_factorial(2 * n - 3) << '\n';
    std::cout << "unrooted: " << double_factorial(2 * n - 5) << '\n';
}
```

```hint
A double factorial `m!!` multiplies every other number: `m · (m-2) · (m-4) · ...` down to 1. Use
`unsigned long long`: for `n = 18`, `33!!` is about 6.3 · 10^18.
```

```stdin
4
```

```expected
rooted: 15
unrooted: 3
```

```stdin
3
```

```expected
rooted: 3
unrooted: 1
```

```stdin
18
```

```expected hidden
rooted: 6332659870762850625
unrooted: 191898783962510625
```
:::

:::exercise Traversing a tree {medium}
Build a rooted tree from its edges and traverse it.

**Input:** the number of edges `m` (`m >= 1`), then `m` lines `parent child` (node names are words). Every node
except the root appears exactly once as a child.
**Output:** five lines:
1. `root: R`
2. `preorder:` followed by the node names in preorder,
3. `postorder:` followed by the names in postorder,
4. `leaves: L` the number of leaves,
5. `height: H` the number of edges on the longest root-to-leaf path.

Visit children in **lexicographic order of their names**. Names in lines 2 and 3 are each preceded by one space.

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    int m;
    std::cin >> m;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <vector>

std::map<std::string, std::vector<std::string>> kids;

void pre(const std::string& v, std::vector<std::string>& out) {
    out.push_back(v);
    for (const auto& c : kids[v]) pre(c, out);
}

void post(const std::string& v, std::vector<std::string>& out) {
    for (const auto& c : kids[v]) post(c, out);
    out.push_back(v);
}

int height(const std::string& v) {
    int h = 0;
    for (const auto& c : kids[v]) h = std::max(h, 1 + height(c));
    return h;
}

int main() {
    int m;
    std::cin >> m;
    std::set<std::string> nodes, children;
    for (int i = 0; i < m; ++i) {
        std::string p, c;
        std::cin >> p >> c;
        kids[p].push_back(c);
        nodes.insert(p);
        nodes.insert(c);
        children.insert(c);
    }
    for (auto& [v, cs] : kids) std::sort(cs.begin(), cs.end());
    std::string root;
    for (const auto& v : nodes)
        if (!children.count(v)) root = v;
    std::vector<std::string> a, b;
    pre(root, a);
    post(root, b);
    int leafCount = 0;
    for (const auto& v : nodes)
        if (kids[v].empty()) ++leafCount;
    std::cout << "root: " << root << '\n' << "preorder:";
    for (const auto& v : a) std::cout << ' ' << v;
    std::cout << '\n' << "postorder:";
    for (const auto& v : b) std::cout << ' ' << v;
    std::cout << '\n' << "leaves: " << leafCount << '\n' << "height: " << height(root) << '\n';
}
```

```hint
The root is the one node that never appears as a child. Collect all names in one set and all children in
another.
```

```hint
Store children per node in a `std::map<std::string, std::vector<std::string>>` and sort each list once.
Leaves are the nodes with an empty (or missing) child list.
```

```stdin
8
root x
root y
x A
x B
y C
y z
z D
z E
```

```expected
root: root
preorder: root x A B y C z D E
postorder: A B x C D E z y root
leaves: 5
height: 3
```

```stdin
1
anc leaf
```

```expected
root: anc
preorder: anc leaf
postorder: leaf anc
leaves: 1
height: 1
```

```stdin
5
r c
r b
r a
b b2
b b1
```

```expected hidden
root: r
preorder: r a b b1 b2 c
postorder: a b1 b2 b c r
leaves: 4
height: 2
```
:::

:::exercise Patristic distances {medium}
Build a tree with branch lengths and answer distance queries: the sum of branch lengths on the path between
two nodes, through their lowest common ancestor.

**Input:** the number of edges `m`, then `m` lines `parent child length` (lengths have at most 2 decimals),
then `q`, then `q` lines `a b` with two node names.
**Output:** for each query, `a b d` with `d` printed with exactly 2 decimals.

```cpp starter
#include <iomanip>
#include <iostream>
#include <map>
#include <string>

int main() {
    int m;
    std::cin >> m;
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <map>
#include <string>

int main() {
    int m;
    std::cin >> m;
    std::map<std::string, std::string> parent;
    std::map<std::string, double> len;
    for (int i = 0; i < m; ++i) {
        std::string p, c;
        double l;
        std::cin >> p >> c >> l;
        parent[c] = p;
        len[c] = l;
    }
    auto depth = [&](std::string v) {         // number of edges to the root
        int d = 0;
        while (parent.count(v)) {
            v = parent[v];
            ++d;
        }
        return d;
    };
    int q;
    std::cin >> q;
    std::cout << std::fixed << std::setprecision(2);
    for (int i = 0; i < q; ++i) {
        std::string a, b;
        std::cin >> a >> b;
        std::string x = a, y = b;
        int dx = depth(x), dy = depth(y);
        double dist = 0;
        while (dx > dy) { dist += len[x]; x = parent[x]; --dx; }
        while (dy > dx) { dist += len[y]; y = parent[y]; --dy; }
        while (x != y) {
            dist += len[x] + len[y];
            x = parent[x];
            y = parent[y];
        }
        std::cout << a << ' ' << b << ' ' << dist << '\n';
    }
}
```

```hint
Lift the deeper node until both have the same depth, adding branch lengths as you go. Then lift both
together until they are the same node: that node is the lowest common ancestor.
```

```hint
The distance from a node to itself is 0, and the distance to one of its ancestors is just the climb.
```

```stdin
8
root x 1.5
root y 0.5
x A 1.0
x B 2.0
y C 0.5
y z 1.0
z D 0.25
z E 0.75
5
A B
A D
D E
C z
root E
```

```expected
A B 3.00
A D 4.25
D E 1.00
C z 1.50
root E 2.25
```

```stdin
2
r a 0.1
r b 0.2
2
a b
a a
```

```expected
a b 0.30
a a 0.00
```

```stdin
4
r s 1.25
s t 2.5
t u 0.05
r v 3
3
u v
u s
v r
```

```expected hidden
u v 6.80
u s 2.55
v r 3.00
```
:::
