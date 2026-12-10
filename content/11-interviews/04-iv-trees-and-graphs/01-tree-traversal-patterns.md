---
title: Tree Traversal Patterns
summary: Building trees from LeetCode-style level-order input, recursive and iterative DFS, level-by-level BFS, the top-down versus bottom-up framing that solves most tree questions, and path sums from root-to-leaf to any downward path with prefix sums.
---

Tree questions are the most common category in coding interviews after arrays and strings. Nearly all of
them are a traversal plus a small amount of state, and the decision you must make out loud is **which
traversal** and **which direction information flows**: down from the root as parameters, or up from the
leaves as return values. (Traversal theory is in the **Algorithms** track, module 6; here we focus on
interview mechanics.)

## Reading a tree

Interview platforms write binary trees in **level order** with `null` for missing children:
`3 9 20 null null 15 7` is

```text
    3
   / \
  9   20
     /  \
    15   7
```

Building it is a BFS: a queue of nodes whose children haven't been read yet, consuming two tokens per node.
This module's exercises use that format (an empty tree is the single token `null`). The helper keeps
every node in a `std::deque<TreeNode>`: `emplace_back` on a deque never moves existing elements, so raw
pointers between nodes stay valid, and the deque frees everything at the end. No `new`, no leaks, no
recursive destructors.

```cpp run
#include <deque>
#include <iostream>
#include <queue>
#include <sstream>
#include <string>
#include <vector>

struct TreeNode {
    long long val;
    TreeNode* left = nullptr;
    TreeNode* right = nullptr;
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

void preorder(const TreeNode* n) {
    if (!n) return;
    std::cout << n->val << ' ';
    preorder(n->left);
    preorder(n->right);
}

void inorder(const TreeNode* n) {
    if (!n) return;
    inorder(n->left);
    std::cout << n->val << ' ';
    inorder(n->right);
}

int main() {
    std::istringstream in("3 9 20 null null 15 7");
    std::vector<std::string> tok;
    for (std::string t; in >> t;) tok.push_back(t);
    std::deque<TreeNode> pool;
    TreeNode* root = buildLevelOrder(tok, pool);
    preorder(root);
    std::cout << '\n';
    inorder(root);
    std::cout << '\n';
}
```

```output
3 9 20 15 7
9 3 15 20 7
```

## Iterative DFS

Interviewers ask for iterative traversals for two reasons: to see that you understand the call stack, and
because recursion depth equals tree height, which is `n` for a degenerate tree. **Preorder** is the easy
one: pop a node, visit it, push the right child then the left. **Inorder** walks left as far as possible,
then visits and turns right:

```cpp
std::vector<TreeNode*> stack;
TreeNode* cur = root;
while (cur || !stack.empty()) {
    while (cur) { stack.push_back(cur); cur = cur->left; }   // go left as far as possible
    cur = stack.back(); stack.pop_back();
    visit(cur);                                              // leftmost unvisited node
    cur = cur->right;                                        // then its right subtree
}
```

For **postorder**, either push `(node, childrenDone)` pairs, or produce "root, right, left" with the
preorder trick and reverse it.

## BFS by levels

Many questions say "level", "depth", "row", "right side view", "zigzag" or "minimum depth". Process the
queue **one level at a time** by reading its size at the start of each level:

```cpp run
#include <iostream>
#include <queue>

struct TreeNode {
    int val;
    TreeNode* left = nullptr;
    TreeNode* right = nullptr;
    explicit TreeNode(int v) : val(v) {}
};

int main() {
    TreeNode n15(15), n7(7), n9(9), n20(20), root(3);
    root.left = &n9;
    root.right = &n20;
    n20.left = &n15;
    n20.right = &n7;
    std::queue<TreeNode*> q;
    q.push(&root);
    for (int level = 0; !q.empty(); ++level) {
        int width = static_cast<int>(q.size());   // exactly the nodes of this level
        std::cout << "level " << level << ":";
        for (int i = 0; i < width; ++i) {
            TreeNode* n = q.front();
            q.pop();
            std::cout << ' ' << n->val;
            if (n->left) q.push(n->left);
            if (n->right) q.push(n->right);
        }
        std::cout << '\n';
    }
}
```

```output
level 0: 3
level 1: 9 20
level 2: 15 7
```

## Top-down or bottom-up?

Every recursive tree solution answers one question: **does a node need information from above or from
below?**

- **Top-down** (pass parameters down): the node needs context from its ancestors. Examples: "depth of each
  node", "is this a valid BST" (pass the allowed range), "root-to-leaf path sum equals `t`" (pass the
  remaining sum), "count good nodes" (pass the maximum so far).
- **Bottom-up** (return values up): the node's answer depends on its subtrees' answers. Examples: height,
  "is it balanced" (return the height, or `-1` for "unbalanced"), diameter, maximum path sum, subtree sums,
  lowest common ancestor.

A frequent interview pattern is **return one thing, update a global answer with another**: for the
diameter, each call returns its height to the parent, but updates `best` with `leftHeight + rightHeight`,
the longest path that bends at this node.

```cpp run
#include <algorithm>
#include <iostream>

struct TreeNode {
    int val;
    TreeNode* left = nullptr;
    TreeNode* right = nullptr;
    explicit TreeNode(int v) : val(v) {}
};

// Returns the height (in nodes); updates `diameter` (in edges) with the best path bending here.
int height(const TreeNode* n, int& diameter) {
    if (!n) return 0;
    int l = height(n->left, diameter), r = height(n->right, diameter);
    diameter = std::max(diameter, l + r);
    return 1 + std::max(l, r);
}

int main() {
    TreeNode a(1), b(2), c(3), d(4), e(5);
    a.left = &b;
    a.right = &c;
    b.left = &d;
    b.right = &e;
    int diameter = 0;
    std::cout << "height " << height(&a, diameter) << ", diameter " << diameter << '\n';
}
```

```output
height 3, diameter 3
```

## Path sums

- **Root to leaf equals `t`**: top-down, subtract as you go; check at **leaves** only (a classic bug is
  checking at a node with one child, which isn't a leaf).
- **Any downward path equals `t`** (start and end anywhere, going down): the tree version of "subarrays with
  sum `k`" from module 2. Keep a hash map of **prefix sums on the current root-to-node path**; at each node,
  count earlier prefixes equal to `prefix - t`, recurse, then **remove** the node's prefix when leaving
  (backtracking), because it is no longer on the path. `O(n)` instead of `O(n · height)`.

:::quiz
Which problems are naturally **bottom-up** (each node combines values returned by its children)?

- [x] Height of the tree
- [x] Is the tree height-balanced
- [ ] Print each node's depth
- [x] Largest sum of any subtree

Depth comes from the parent (top-down). Height, balance and subtree sums are computed from the children's
results.
:::

:::quiz
A recursive DFS runs on a tree with 10⁶ nodes in which every node has only a left child. What is the
main risk in C++?

- [ ] `O(n²)` time
- [x] A stack overflow: the recursion is 10⁶ calls deep
- [ ] Iterator invalidation
- [ ] None: recursion is always safe for trees

A degenerate tree has height `n`. With a default 8 MB stack, a million frames is likely to crash. Use an
explicit stack or BFS when the height can be that large.
:::

## How to recognize this pattern

- "Level", "depth", "row", "minimum depth", "right/left view", "zigzag" → BFS by levels.
- "Height", "balanced", "diameter", "subtree ..." → bottom-up DFS, often with a global best.
- "Path from the root", "ancestors", "range constraint" → top-down DFS with parameters.
- "Any downward path sums to `t`" → prefix sums on the current path + backtracking.
- "Iterative", "without recursion", or a possibly degenerate tree → explicit stack.

## Exercises

:::exercise Right side view {easy}
**Input:** one line, a binary tree in level order (`null` for missing children; the empty tree is `null`).

**Output:** the values visible from the right side, top to bottom (the last node of each level), separated
by spaces; print an empty line for an empty tree.

**Example:** `1 2 3 null 5 null 4` prints `1 3 4`; `1 2 3 4` prints `1 3 4`.

```cpp starter
#include <deque>
#include <iostream>
#include <queue>
#include <string>
#include <vector>

struct TreeNode {
    long long val;
    TreeNode* left = nullptr;
    TreeNode* right = nullptr;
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
    TreeNode* root = buildLevelOrder(tok, pool);
    if (root) std::cout << root->val;
    std::cout << '\n';
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <queue>
#include <string>
#include <vector>

struct TreeNode {
    long long val;
    TreeNode* left = nullptr;
    TreeNode* right = nullptr;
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
    TreeNode* root = buildLevelOrder(tok, pool);
    std::vector<long long> view;
    std::queue<TreeNode*> q;
    if (root) q.push(root);
    while (!q.empty()) {
        int width = static_cast<int>(q.size());
        for (int i = 0; i < width; ++i) {
            TreeNode* n = q.front();
            q.pop();
            if (i == width - 1) view.push_back(n->val);
            if (n->left) q.push(n->left);
            if (n->right) q.push(n->right);
        }
    }
    for (std::size_t i = 0; i < view.size(); ++i) std::cout << (i ? " " : "") << view[i];
    std::cout << '\n';
}
```

```stdin
1 2 3 null 5 null 4
```

```expected
1 3 4
```

```stdin
1 2 3 4
```

```expected
1 3 4
```

```stdin
null
```

```expected hidden

```

```stdin
1 2 null 3 null 4 null
```

```expected hidden
1 2 3 4
```
:::

:::exercise Zigzag level order {medium}
**Input:** one line, a binary tree in level order (as above).

**Output:** one line per level. Level 0 is printed left to right, level 1 right to left, level 2 left to
right, and so on; values separated by spaces. An empty tree prints nothing.

**Example:** `3 9 20 null null 15 7` prints `3`, `20 9`, `15 7`.

```cpp starter
#include <deque>
#include <iostream>
#include <queue>
#include <string>
#include <vector>

struct TreeNode {
    long long val;
    TreeNode* left = nullptr;
    TreeNode* right = nullptr;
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
    TreeNode* root = buildLevelOrder(tok, pool);
    (void)root;
}
```

```cpp solution
#include <algorithm>
#include <deque>
#include <iostream>
#include <queue>
#include <string>
#include <vector>

struct TreeNode {
    long long val;
    TreeNode* left = nullptr;
    TreeNode* right = nullptr;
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
    TreeNode* root = buildLevelOrder(tok, pool);
    std::queue<TreeNode*> q;
    if (root) q.push(root);
    for (int level = 0; !q.empty(); ++level) {
        int width = static_cast<int>(q.size());
        std::vector<long long> values;
        for (int i = 0; i < width; ++i) {
            TreeNode* n = q.front();
            q.pop();
            values.push_back(n->val);
            if (n->left) q.push(n->left);
            if (n->right) q.push(n->right);
        }
        if (level % 2 == 1) std::reverse(values.begin(), values.end());
        for (std::size_t i = 0; i < values.size(); ++i) std::cout << (i ? " " : "") << values[i];
        std::cout << '\n';
    }
}
```

```hint
Do a normal level-by-level BFS (children always pushed left then right) and reverse the collected values
of every odd level. Changing the push order instead is a common source of bugs.
```

```stdin
3 9 20 null null 15 7
```

```expected
3
20 9
15 7
```

```stdin
1 2 3 4 5 6 7 8 9 10 11 12 13 14 15
```

```expected
1
3 2
4 5 6 7
15 14 13 12 11 10 9 8
```

```stdin
null
```

```expected hidden

```

```stdin
1 2 3 4 null null 5 6 null null 7
```

```expected hidden
1
3 2
4 5
7 6
```
:::

:::exercise Downward paths with a target sum {hard}
Count the paths whose values sum to `t`, where a path starts at **any** node and goes **downward** (from
parents to children) to any node below it or at the same node.

**Input:** the first line is `t`. The second line is either a binary tree in level order, or
`gen n V seed`: a degenerate tree (a single path) of `n` nodes. With the track's splitmix64 `next()`,
first generate the values `v[i] = next() % (2V + 1) - V` (signed 64-bit, after the remainder) for
`i = 0..n-1`; node 0 is the root, and then for `i = 1..n-1`, node `i` is the **left** child of node `i-1` if
`next() % 2 == 0`, else its **right** child. `1 ≤ n ≤ 2·10⁵`, `|v| ≤ 10⁹`, `|t| ≤ 10¹⁵`.

**Output:** the number of such paths.

**Example:** `t = 8`, tree `10 5 -3 3 2 null 11 3 -2 null 1` prints `3` (`5→3`, `5→2→1`, `-3→11`).

The hidden `gen` trees are paths of 2·10⁵ nodes: summing every downward path from every node is
`O(n · height) = O(n²)` and times out, and recursion 2·10⁵ levels deep overflows the stack. Use prefix
sums on the current root-to-node path with an **explicit** stack.

**Follow-up:** Return the paths themselves, not just their count. What is the output size in the worst case?

```cpp starter
#include <cstdint>
#include <deque>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct TreeNode {
    long long val;
    TreeNode* left = nullptr;
    TreeNode* right = nullptr;
    explicit TreeNode(long long v) : val(v) {}
};

int main() {
    long long t;
    std::cin >> t;
    std::string line;
    std::getline(std::cin, line);
    std::getline(std::cin, line);
    std::istringstream in(line);
    std::vector<std::string> tok;
    for (std::string s; in >> s;) tok.push_back(s);
    std::deque<TreeNode> pool;
    // build the tree (level order, or the generated path), then count
    std::cout << 0 << '\n';
}
```

```cpp solution
#include <cstdint>
#include <deque>
#include <iostream>
#include <queue>
#include <sstream>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

struct TreeNode {
    long long val;
    TreeNode* left = nullptr;
    TreeNode* right = nullptr;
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

TreeNode* buildGenerated(long long n, long long V, std::uint64_t state, std::deque<TreeNode>& pool) {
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
    return &pool[0];
}

int main() {
    long long t;
    std::cin >> t;
    std::string line;
    std::getline(std::cin, line);
    std::getline(std::cin, line);
    std::istringstream in(line);
    std::vector<std::string> tok;
    for (std::string s; in >> s;) tok.push_back(s);
    std::deque<TreeNode> pool;
    TreeNode* root = tok[0] == "gen"
        ? buildGenerated(std::stoll(tok[1]), std::stoll(tok[2]), std::stoull(tok[3]), pool)
        : buildLevelOrder(tok, pool);

    std::unordered_map<long long, long long> seen = {{0, 1}};   // prefix sums on the current path
    long long count = 0;
    // Explicit DFS: (node, prefix sum including node, entering?)
    struct Frame { TreeNode* node; long long prefix; bool enter; };
    std::vector<Frame> stack;
    if (root) stack.push_back({root, root->val, true});
    while (!stack.empty()) {
        Frame f = stack.back();
        stack.pop_back();
        if (!f.enter) {                                    // leaving: the prefix is no longer on the path
            if (--seen[f.prefix] == 0) seen.erase(f.prefix);
            continue;
        }
        if (auto it = seen.find(f.prefix - t); it != seen.end()) count += it->second;
        ++seen[f.prefix];
        stack.push_back({f.node, f.prefix, false});         // schedule the exit before the children
        if (f.node->right) stack.push_back({f.node->right, f.prefix + f.node->right->val, true});
        if (f.node->left) stack.push_back({f.node->left, f.prefix + f.node->left->val, true});
    }
    std::cout << count << '\n';
}
```

```hint
This is "count subarrays with sum `t`" (module 2) on every root-to-node path. A path ending at node `x`
sums to `t` exactly when some ancestor prefix (or the empty prefix 0) equals `prefix(x) - t`.
```

```hint
To make it iterative, push an "exit" frame for a node before pushing its children. When the exit frame is
popped, all of the node's subtree is done, so remove its prefix from the map.
```

```stdin
8
10 5 -3 3 2 null 11 3 -2 null 1
```

```expected
3
```

```stdin
22
5 4 8 11 null 13 4 7 2 null null 5 1
```

```expected
3
```

```stdin
0
0 0 0 null 0
```

```expected hidden
8
```

```stdin
-1
null
```

```expected hidden
0
```

```stdin
0
gen 200000 3 81
```

```expected hidden
31744616
```

```stdin
7
gen 200000 10 82
```

```expected hidden
8596322
```
:::
