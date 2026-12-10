---
title: BSTs, Lowest Common Ancestors and Serialization
summary: The BST invariant and the validation bug almost everyone writes first, in-order traversal as a sorted stream, lowest common ancestors in BSTs and in arbitrary binary trees, and serializing and deserializing trees with null markers.
---

Binary search trees, lowest common ancestors and serialization are three of the most-asked tree topics.
Each one has a short solution and a well-known wrong solution, and the interview is mostly about showing
you know the difference.

## The BST invariant, and the bug

A binary search tree requires **every** key in a node's left subtree to be smaller than the node, and every
key in its right subtree to be larger. The tempting check compares each node with its **children** only,
which accepts trees like this one:

```text
      5
     / \
    1   7
       / \
      4   8        4 < 7 is fine locally, but 4 is in 5's RIGHT subtree: invalid
```

The correct check is **top-down with a range**: each node must lie in `(low, high)`, and going left lowers
`high` to the node's value, going right raises `low`.

```cpp run
#include <iostream>
#include <optional>

struct TreeNode {
    long long val;
    TreeNode* left = nullptr;
    TreeNode* right = nullptr;
    explicit TreeNode(long long v) : val(v) {}
};

bool childrenOnly(const TreeNode* n) {          // WRONG: only looks one level down
    if (!n) return true;
    if (n->left && n->left->val >= n->val) return false;
    if (n->right && n->right->val <= n->val) return false;
    return childrenOnly(n->left) && childrenOnly(n->right);
}

bool valid(const TreeNode* n, std::optional<long long> low, std::optional<long long> high) {
    if (!n) return true;
    if ((low && n->val <= *low) || (high && n->val >= *high)) return false;
    return valid(n->left, low, n->val) && valid(n->right, n->val, high);
}

int main() {
    TreeNode root(5), a(1), b(7), c(4), d(8);
    root.left = &a;
    root.right = &b;
    b.left = &c;
    b.right = &d;
    std::cout << std::boolalpha << "children only: " << childrenOnly(&root)
              << ", with ranges: " << valid(&root, std::nullopt, std::nullopt) << '\n';
}
```

```output
children only: true, with ranges: false
```

Using `std::optional` (or `long long` bounds wider than the key type) avoids the second classic bug: starting
with `INT_MIN`/`INT_MAX` as the initial bounds, which rejects a valid tree that contains `INT_MIN` or
`INT_MAX` itself. Interviewers test exactly that.

An equivalent check: an **in-order traversal of a BST is strictly increasing**, so traverse and compare each
value with the previous one.

## In-order as a sorted stream

Because in-order visits a BST in sorted order, many BST questions become array questions on that stream,
often without materializing it: the `k`-th smallest (stop after `k` visits of the iterative in-order),
"two sum in a BST" (two iterators, one forward and one backward), "recover a BST in which two nodes were
swapped" (find the two inversions in the stream), "convert a BST to a sorted doubly linked list".

Search and insertion walk one root-to-leaf path: `O(h)`, which is `O(log n)` only if the tree is
balanced. Say so when stating complexity; a BST built from sorted insertions is a linked list.

## Lowest common ancestor

**In a BST**, walk down from the root: if both keys are smaller, go left; if both are larger, go right;
otherwise the current node is where their paths split, the LCA. `O(h)`, no recursion needed.

**In an arbitrary binary tree**, use bottom-up recursion. `lca(node)` returns `node` if it is one of the two
targets, otherwise combines its children's results: if both subtrees returned non-null, the targets are on
different sides and `node` is the LCA; if only one did, pass it up.

```cpp run
#include <iostream>

struct TreeNode {
    int val;
    TreeNode* left = nullptr;
    TreeNode* right = nullptr;
    explicit TreeNode(int v) : val(v) {}
};

TreeNode* lca(TreeNode* node, int p, int q) {
    if (!node || node->val == p || node->val == q) return node;
    TreeNode* l = lca(node->left, p, q);
    TreeNode* r = lca(node->right, p, q);
    if (l && r) return node;           // p and q are on different sides
    return l ? l : r;                  // both on one side (or neither)
}

int main() {
    // Level order: 3 5 1 6 2 0 8 null null 7 4
    // (3 has children 5 and 1; 5 has 6 and 2; 1 has 0 and 8; 2 has 7 and 4)
    TreeNode n3(3), n5(5), n1(1), n6(6), n2(2), n0(0), n8(8), n7(7), n4(4);
    n3.left = &n5; n3.right = &n1;
    n5.left = &n6; n5.right = &n2;
    n1.left = &n0; n1.right = &n8;
    n2.left = &n7; n2.right = &n4;
    std::cout << lca(&n3, 5, 1)->val << ' ' << lca(&n3, 5, 4)->val << ' ' << lca(&n3, 7, 8)->val << '\n';
}
```

```output
3 5 3
```

Two follow-ups to prepare: "what if `p` or `q` might not be in the tree?" (the code above returns `p` when
only `p` exists; count how many targets were found), and "nodes have **parent** pointers" (walk up from both
like the linked-list intersection trick: `O(h)` time, `O(1)` space). For many LCA queries on a static tree,
binary lifting answers each in `O(log n)` (**Algorithms** track, module 6).

## Serialization

*"Design `serialize` and `deserialize` for a binary tree."* A traversal order alone doesn't determine a tree
(both `1 → left 2` and `1 → right 2` have preorder `1 2`). Adding **null markers** does: preorder with `#`
for every missing child, `1 2 # # 3 4 # # 5 # #`, is unambiguous and decodes with a single left-to-right
pass, because each node's subtree is a contiguous block of tokens. Level order with `null` markers (the
format of this module's inputs) works too.

Interviewers then ask: how big is the encoding (`2n + 1` tokens for `n` nodes: one per node and one per null
child), can it be compacted (for a BST, preorder **without** markers suffices, because the values determine
the shape), and what about deep trees (recursive decoding is as deep as the tree; an explicit stack fixes it).

:::quiz
Which in-order sequence proves that a binary tree is **not** a valid BST (with distinct keys required)?

- [ ] `1 2 3 4`
- [x] `1 3 2 4`
- [ ] `-5 0 5`
- [ ] `7`

In-order traversal of a BST is strictly increasing. `3` followed by `2` is an inversion.
:::

:::quiz
A tree has preorder `1 2 3` with no null markers. How many different binary tree shapes are consistent with
it?

- [ ] 1
- [ ] 3
- [x] 5
- [ ] 6

Every binary tree shape with 3 nodes has exactly one way to place `1 2 3` in preorder, and there are 5 such
shapes (the Catalan number `C₃`). Without null markers, preorder alone can't distinguish them.
:::

## How to recognize this pattern

- "BST" + "k-th", "closest", "range", "successor" → in-order (stream) or a guided walk down.
- "Validate" → ranges top-down, or a strictly increasing in-order.
- "Common ancestor", "distance between two nodes" (`depth(p) + depth(q) - 2·depth(lca)`) → LCA.
- "Serialize", "encode", "send the tree over the network", "compare tree structures" → traversal with null
  markers.

## Exercises

:::exercise Kth smallest in a BST {easy}
**Input:** `k` on the first line; a BST in level order on the second (distinct keys, `1 ≤ k ≤ n ≤ 10⁵`).

**Output:** the `k`-th smallest key.

**Example:** `k = 3`, tree `5 3 6 2 4 null null 1` prints `3`.

Use the iterative in-order traversal and stop after `k` visits: `O(h + k)`.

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
    int k;
    std::cin >> k;
    std::vector<std::string> tok;
    for (std::string t; std::cin >> t;) tok.push_back(t);
    std::deque<TreeNode> pool;
    TreeNode* root = buildLevelOrder(tok, pool);
    std::cout << root->val << '\n';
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
    int k;
    std::cin >> k;
    std::vector<std::string> tok;
    for (std::string t; std::cin >> t;) tok.push_back(t);
    std::deque<TreeNode> pool;
    TreeNode* cur = buildLevelOrder(tok, pool);
    std::vector<TreeNode*> stack;
    while (cur || !stack.empty()) {
        while (cur) {
            stack.push_back(cur);
            cur = cur->left;
        }
        cur = stack.back();
        stack.pop_back();
        if (--k == 0) {
            std::cout << cur->val << '\n';
            return 0;
        }
        cur = cur->right;
    }
}
```

```stdin
3
5 3 6 2 4 null null 1
```

```expected
3
```

```stdin
1
3 1 4 null 2
```

```expected
1
```

```stdin
4
3 1 4 null 2
```

```expected hidden
4
```

```stdin
2
-2147483648 null 2147483647
```

```expected hidden
2147483647
```
:::

:::exercise Lowest common ancestor {medium}
**Input:** the first line has two keys `p q`; the second line is a binary tree (not necessarily a BST) in
level order. Keys are distinct, and both `p` and `q` occur in the tree (`p` may equal `q`). The tree has at
most 10⁴ nodes.

**Output:** the key of the lowest common ancestor of `p` and `q` (a node is an ancestor of itself).

**Example:** `5 1` with the tree `3 5 1 6 2 0 8 null null 7 4` prints `3`; `5 4` prints `5`.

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
    long long p, q;
    std::cin >> p >> q;
    std::vector<std::string> tok;
    for (std::string t; std::cin >> t;) tok.push_back(t);
    std::deque<TreeNode> pool;
    TreeNode* root = buildLevelOrder(tok, pool);
    std::cout << root->val << '\n';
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

TreeNode* lca(TreeNode* node, long long p, long long q) {
    if (!node || node->val == p || node->val == q) return node;
    TreeNode* l = lca(node->left, p, q);
    TreeNode* r = lca(node->right, p, q);
    if (l && r) return node;
    return l ? l : r;
}

int main() {
    long long p, q;
    std::cin >> p >> q;
    std::vector<std::string> tok;
    for (std::string t; std::cin >> t;) tok.push_back(t);
    std::deque<TreeNode> pool;
    TreeNode* root = buildLevelOrder(tok, pool);
    std::cout << lca(root, p, q)->val << '\n';
}
```

```hint
Return the node itself when it is `p` or `q`. A node whose left and right calls both return something is the
split point.
```

```stdin
5 1
3 5 1 6 2 0 8 null null 7 4
```

```expected
3
```

```stdin
5 4
3 5 1 6 2 0 8 null null 7 4
```

```expected
5
```

```stdin
7 8
3 5 1 6 2 0 8 null null 7 4
```

```expected hidden
3
```

```stdin
2 2
1 2
```

```expected hidden
2
```

```stdin
4 6
1 2 null 3 null 4 5 null null 6
```

```expected hidden
3
```
:::

:::exercise Serialize and rebuild {hard}
Convert between two tree encodings.

**Input:** lines, each one of:

- `encode TREE`: `TREE` is a binary tree in level order (`null` markers; the empty tree is `null`).
  Print its **preorder** encoding: every node's key, and `#` for every missing child, separated by spaces.
- `decode TOKENS`: `TOKENS` is a preorder encoding as above. Print the tree in **level order** with `null`
  markers, with trailing `null`s removed (the empty tree prints `null`).

Trees have at most 10⁴ nodes; keys fit in a signed 64-bit integer.

**Examples:** `encode 1 2 3 null null 4 5` prints `1 2 # # 3 4 # # 5 # #`; `decode 1 # 2 # #` prints
`1 null 2`.

**Follow-up:** For a BST, the null markers are unnecessary: decode a marker-less BST preorder in `O(n)`
(pass down the allowed range). Why doesn't that work for a general binary tree?

```cpp starter
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string mode;
        in >> mode;
        std::cout << "null\n";
    }
}
```

```cpp solution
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

// Iterative preorder with markers: a stack of nodes, where nullptr stands for a missing child.
std::string encode(TreeNode* root) {
    std::string out;
    std::vector<TreeNode*> stack = {root};
    while (!stack.empty()) {
        TreeNode* n = stack.back();
        stack.pop_back();
        if (!out.empty()) out += ' ';
        if (!n) {
            out += '#';
            continue;
        }
        out += std::to_string(n->val);
        stack.push_back(n->right);
        stack.push_back(n->left);
    }
    return out;
}

// Iterative decoding: a stack of slots (pointers to child pointers) still waiting for a subtree.
TreeNode* decode(const std::vector<std::string>& tok, std::deque<TreeNode>& pool) {
    TreeNode* root = nullptr;
    std::vector<TreeNode**> slots = {&root};
    for (const std::string& t : tok) {
        TreeNode** slot = slots.back();
        slots.pop_back();
        if (t == "#") continue;                           // the slot stays nullptr
        TreeNode* n = &pool.emplace_back(std::stoll(t));
        *slot = n;
        slots.push_back(&n->right);                       // filled after the whole left subtree
        slots.push_back(&n->left);
    }
    return root;
}

std::string levelOrder(TreeNode* root) {
    std::vector<std::string> out;
    std::queue<TreeNode*> q;
    q.push(root);
    while (!q.empty()) {
        TreeNode* n = q.front();
        q.pop();
        if (!n) {
            out.push_back("null");
            continue;
        }
        out.push_back(std::to_string(n->val));
        q.push(n->left);
        q.push(n->right);
    }
    while (out.size() > 1 && out.back() == "null") out.pop_back();
    std::string s;
    for (std::size_t i = 0; i < out.size(); ++i) s += (i ? " " : "") + out[i];
    return s;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string mode;
        in >> mode;
        std::vector<std::string> tok;
        for (std::string t; in >> t;) tok.push_back(t);
        std::deque<TreeNode> pool;
        if (mode == "encode") std::cout << encode(buildLevelOrder(tok, pool)) << '\n';
        else std::cout << levelOrder(decode(tok, pool)) << '\n';
    }
}
```

```hint
Decoding preorder with markers: read a token; `#` means "no node here"; otherwise create the node, then
decode its left subtree, then its right subtree, from the following tokens. Recursion works; a stack of
"slots still to fill" (push the right slot, then the left) avoids deep recursion.
```

```hint
Level-order output: BFS that also enqueues null children, printing `null` for them, then strip trailing
`null`s.
```

```stdin
encode 1 2 3 null null 4 5
decode 1 # 2 # #
```

```expected
1 2 # # 3 4 # # 5 # #
1 null 2
```

```stdin
encode null
decode #
encode 7
decode 7 # #
```

```expected
#
null
7 # #
7
```

```stdin
decode 1 2 # # 3 4 # # 5 # #
encode 1 null 2 null 3 null 4
decode 5 3 2 # # 4 # # 8 # 9 -1 # # #
encode -9223372036854775807 0
```

```expected hidden
1 2 3 null null 4 5
1 # 2 # 3 # 4 # #
5 3 8 2 4 null 9 null null null null -1
-9223372036854775807 0 # # #
```
:::
