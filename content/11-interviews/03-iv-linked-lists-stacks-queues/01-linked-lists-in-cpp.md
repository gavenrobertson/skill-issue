---
title: Linked Lists in C++
summary: Writing linked-list interview code with real nodes - the dummy head, iterative and recursive reversal, merging by relinking, and the ownership question interviewers ask C++ candidates (raw pointers, unique_ptr, and destructors that overflow the stack).
---

Linked lists are rare in production C++ (a `std::vector` is almost always faster), but they are common in
interviews because pointer manipulation exposes careless thinking instantly. In C++ there is a second
layer: the interviewer may ask **who owns the nodes**. This lesson covers both.

## The node and the I/O helpers

LeetCode-style problems use a bare struct with a raw `next` pointer:

```cpp
struct ListNode {
    int val;
    ListNode* next;
    explicit ListNode(int v, ListNode* n = nullptr) : val(v), next(n) {}
};
```

The exercises in this module read a list as `n` followed by `n` values and print it as values separated by
spaces, or `(empty)` for an empty list. Every solution has the same two helpers:

```cpp run
#include <iostream>
#include <vector>

struct ListNode {
    int val;
    ListNode* next;
    explicit ListNode(int v, ListNode* n = nullptr) : val(v), next(n) {}
};

ListNode* build(const std::vector<int>& values) {
    ListNode dummy(0);                 // a stack-allocated dummy head: no special case for the first node
    ListNode* tail = &dummy;
    for (int v : values) tail = tail->next = new ListNode(v);
    return dummy.next;
}

void print(const ListNode* head) {
    if (!head) std::cout << "(empty)";
    for (const ListNode* p = head; p; p = p->next) std::cout << p->val << (p->next ? " " : "");
    std::cout << '\n';
}

void destroy(ListNode* head) {          // iterative: safe for any length
    while (head) {
        ListNode* next = head->next;
        delete head;
        head = next;
    }
}

int main() {
    ListNode* list = build({1, 2, 3});
    print(list);
    print(nullptr);
    destroy(list);
}
```

```output
1 2 3
(empty)
```

### The dummy head

Almost every list bug is a special case for the **first** node: inserting before it, deleting it, or
building a new list that starts empty. A **dummy** (sentinel) node in front of the real head removes those
special cases: every real node now has a predecessor, and the answer is `dummy.next`. Say "I'll use a dummy
head to avoid special-casing the first node": interviewers recognize it as experience.

## Reversal

Reversing a list is the most-asked list question and the building block of half the others. Iteratively,
walk the list and flip each `next` pointer, keeping three pointers:

```cpp run
#include <iostream>

struct ListNode {
    int val;
    ListNode* next;
    explicit ListNode(int v, ListNode* n = nullptr) : val(v), next(n) {}
};

ListNode* reverse(ListNode* head) {
    ListNode* prev = nullptr;
    while (head) {
        ListNode* next = head->next;   // 1. remember the rest
        head->next = prev;             // 2. flip this node
        prev = head;                   // 3. advance both
        head = next;
    }
    return prev;                       // the old tail is the new head
}

ListNode* reverseRecursive(ListNode* head) {
    if (!head || !head->next) return head;
    ListNode* newHead = reverseRecursive(head->next);
    head->next->next = head;           // the node after me now points back at me
    head->next = nullptr;
    return newHead;
}

int main() {
    ListNode e(5), d(4, &e), c(3, &d), b(2, &c), a(1, &b);   // 1 2 3 4 5 on the stack
    ListNode* r = reverse(&a);
    for (ListNode* p = r; p; p = p->next) std::cout << p->val << ' ';
    std::cout << '\n';
    r = reverseRecursive(r);
    for (ListNode* p = r; p; p = p->next) std::cout << p->val << ' ';
    std::cout << '\n';
}
```

```output
5 4 3 2 1
1 2 3 4 5
```

The recursive version is elegant and uses `O(n)` stack: on a list of 10⁶ nodes it overflows the stack.
Offer the iterative one, and mention why.

## Merging by relinking

Merging two sorted lists doesn't need new nodes: walk both lists and **relink** the smaller head onto a tail
pointer that starts at a dummy node. `O(n + m)` time, `O(1)` extra space.

```cpp
ListNode* merge(ListNode* a, ListNode* b) {
    ListNode dummy(0);
    ListNode* tail = &dummy;
    while (a && b) {
        ListNode*& smaller = (a->val <= b->val) ? a : b;   // <= keeps the merge stable
        tail = tail->next = smaller;
        smaller = smaller->next;
    }
    tail->next = a ? a : b;              // append whatever is left
    return dummy.next;
}
```

Merging is the core of merge sort on lists (`O(n log n)`, the standard answer to "sort a linked list") and
of "merge `k` sorted lists" (with a min-heap of the `k` heads: `O(N log k)`).

## Who owns the nodes?

In C++ an interviewer may push back on raw `new`: *"Who deletes these nodes? What if an exception is
thrown?"* You have three honest answers:

1. **Raw pointers + explicit cleanup**, as in LeetCode's interface. Fine for interview code; say that in
   production the list would own its nodes.
2. **`std::unique_ptr<Node> next`**: each node owns the rest of the list, and destroying the head frees
   everything automatically. But there is a trap.
3. **A container that owns the storage** (`std::vector<Node>` with indices instead of pointers, or
   `std::list`): no manual memory management at all.

### The recursive destructor trap

With `std::unique_ptr<Node> next`, destroying the head destroys its `next`, which destroys *its* `next`,
and so on: a chain of nested destructor calls as deep as the list is long. On a typical 8 MB stack, a list
of about a million nodes crashes with a segmentation fault when it goes out of scope:

```cpp
struct Node {
    int val;
    std::unique_ptr<Node> next;     // ~Node() runs ~unique_ptr() runs ~Node() runs ...
};
// a list of 10^6 nodes: segmentation fault at the closing brace
```

The fix is a destructor that unlinks iteratively, so each node is destroyed with an empty `next`:

```cpp run
#include <iostream>
#include <memory>
#include <utility>

struct Node {
    int val;
    std::unique_ptr<Node> next;
    explicit Node(int v) : val(v) {}
};

struct List {
    std::unique_ptr<Node> head;
    ~List() {
        // Detach one node at a time: each destroyed node has an empty `next`, so no recursion.
        while (head) head = std::move(head->next);
    }
};

int main() {
    List list;
    for (int i = 0; i < 1000000; ++i) {
        auto node = std::make_unique<Node>(i);
        node->next = std::move(list.head);
        list.head = std::move(node);
    }
    std::cout << "head " << list.head->val << ", destroying a million nodes safely\n";
}
```

```output
head 999999, destroying a million nodes safely
```

`head = std::move(head->next)` first moves the second node out (so the old head's `next` is empty), then
assigning to `head` destroys the old head, which no longer owns anything. Bringing this up unprompted is a
strong signal in a C++ interview.

:::quiz
What does `reverse` return for a one-node list `[7]`, using the iterative version above?

- [ ] `nullptr`
- [x] The same node, now with `next == nullptr`
- [ ] It crashes dereferencing `nullptr`
- [ ] A new node holding `7`

One iteration: `next = nullptr`, `head->next = prev` (`nullptr`), `prev = head`, `head = nullptr`. The loop
ends and returns `prev`, the original node.
:::

:::quiz
A `std::unique_ptr`-based singly linked list of 5·10⁶ nodes goes out of scope with the default destructor.
What is the most likely result?

- [ ] All nodes are freed in `O(n)` with no issue
- [ ] A memory leak
- [x] A stack overflow (segmentation fault) from 5·10⁶ nested destructor calls
- [ ] A compile error: `unique_ptr` can't be recursive

The default destructor of each node destroys its `next`, recursively. Write an iterative destructor.
:::

## How to recognize this pattern

- "Reverse", "rotate", "reorder", "swap pairs" → pointer rewiring; draw the three pointers before coding.
- "Merge", "sort a linked list" → relink with a dummy tail; merge sort for sorting.
- Any operation that may change the head → dummy head node.
- C++ ownership follow-up → iterative destruction, or nodes stored in a container.

## Exercises

:::exercise Merge two sorted lists {easy}
**Input:** `n` and `n` sorted values, then `m` and `m` sorted values (`0 ≤ n, m ≤ 10⁵`).

**Output:** the merged sorted list (values separated by spaces), or `(empty)`.

Build both lists from nodes and merge by **relinking** nodes onto a dummy head; don't copy the values into a
vector and sort.

```cpp starter
#include <iostream>
#include <vector>

struct ListNode {
    int val;
    ListNode* next;
    explicit ListNode(int v, ListNode* n = nullptr) : val(v), next(n) {}
};

ListNode* readList() {
    int n;
    std::cin >> n;
    ListNode dummy(0);
    ListNode* tail = &dummy;
    for (int i = 0; i < n; ++i) {
        int v;
        std::cin >> v;
        tail = tail->next = new ListNode(v);
    }
    return dummy.next;
}

ListNode* merge(ListNode* a, ListNode* b) {
    return a;   // TODO
}

int main() {
    ListNode* a = readList();
    ListNode* b = readList();
    ListNode* head = merge(a, b);
    if (!head) std::cout << "(empty)";
    for (ListNode* p = head; p; p = p->next) std::cout << p->val << (p->next ? " " : "");
    std::cout << '\n';
}
```

```cpp solution
#include <iostream>
#include <vector>

struct ListNode {
    int val;
    ListNode* next;
    explicit ListNode(int v, ListNode* n = nullptr) : val(v), next(n) {}
};

ListNode* readList() {
    int n;
    std::cin >> n;
    ListNode dummy(0);
    ListNode* tail = &dummy;
    for (int i = 0; i < n; ++i) {
        int v;
        std::cin >> v;
        tail = tail->next = new ListNode(v);
    }
    return dummy.next;
}

ListNode* merge(ListNode* a, ListNode* b) {
    ListNode dummy(0);
    ListNode* tail = &dummy;
    while (a && b) {
        ListNode*& smaller = (a->val <= b->val) ? a : b;
        tail = tail->next = smaller;
        smaller = smaller->next;
    }
    tail->next = a ? a : b;
    return dummy.next;
}

int main() {
    ListNode* a = readList();
    ListNode* b = readList();
    ListNode* head = merge(a, b);
    if (!head) std::cout << "(empty)";
    for (ListNode* p = head; p; p = p->next) std::cout << p->val << (p->next ? " " : "");
    std::cout << '\n';
    while (head) {
        ListNode* next = head->next;
        delete head;
        head = next;
    }
}
```

```checks
must ->\s*next\s*= :: Merge by relinking nodes (assign to ->next).
mustnot \bsort\s*\( :: Don't sort: the inputs are already sorted, merge them.
```

```stdin
3 1 2 4
3 1 3 4
```

```expected
1 1 2 3 4 4
```

```stdin
0
0
```

```expected
(empty)
```

```stdin
0
2 -5 7
```

```expected hidden
-5 7
```

```stdin
4 1 1 1 9
1 1
```

```expected hidden
1 1 1 1 9
```
:::

:::exercise Reverse a sublist {medium}
**Input:** `n` and `n` values (`1 ≤ n ≤ 10⁵`), then `l r` (`1 ≤ l ≤ r ≤ n`, 1-based positions).

**Output:** the list after reversing the nodes from position `l` to position `r` inclusive.

**Example:** `1 2 3 4 5` with `l = 2, r = 4` prints `1 4 3 2 5`.

Do it in one pass with `O(1)` extra space. A dummy head handles `l = 1` without a special case.

```cpp starter
#include <iostream>

struct ListNode {
    int val;
    ListNode* next;
    explicit ListNode(int v, ListNode* n = nullptr) : val(v), next(n) {}
};

ListNode* reverseBetween(ListNode* head, int l, int r) {
    return head;   // TODO
}

int main() {
    int n;
    std::cin >> n;
    ListNode dummy(0);
    ListNode* tail = &dummy;
    for (int i = 0; i < n; ++i) {
        int v;
        std::cin >> v;
        tail = tail->next = new ListNode(v);
    }
    int l, r;
    std::cin >> l >> r;
    ListNode* head = reverseBetween(dummy.next, l, r);
    for (ListNode* p = head; p; p = p->next) std::cout << p->val << (p->next ? " " : "");
    std::cout << '\n';
}
```

```cpp solution
#include <iostream>

struct ListNode {
    int val;
    ListNode* next;
    explicit ListNode(int v, ListNode* n = nullptr) : val(v), next(n) {}
};

ListNode* reverseBetween(ListNode* head, int l, int r) {
    ListNode dummy(0, head);
    ListNode* before = &dummy;                   // the node just before position l
    for (int i = 1; i < l; ++i) before = before->next;
    ListNode* first = before->next;              // becomes the last node of the reversed part
    // Repeatedly move the node after `first` to the front of the sublist.
    for (int i = 0; i < r - l; ++i) {
        ListNode* moved = first->next;
        first->next = moved->next;
        moved->next = before->next;
        before->next = moved;
    }
    return dummy.next;
}

int main() {
    int n;
    std::cin >> n;
    ListNode dummy(0);
    ListNode* tail = &dummy;
    for (int i = 0; i < n; ++i) {
        int v;
        std::cin >> v;
        tail = tail->next = new ListNode(v);
    }
    int l, r;
    std::cin >> l >> r;
    ListNode* head = reverseBetween(dummy.next, l, r);
    for (ListNode* p = head; p; p = p->next) std::cout << p->val << (p->next ? " " : "");
    std::cout << '\n';
    while (head) {
        ListNode* next = head->next;
        delete head;
        head = next;
    }
}
```

```hint
Walk to the node **before** position `l` (starting from a dummy, so `l = 1` works). Then repeat `r - l`
times: take the node after the sublist's original first node and move it to the front of the sublist.
```

```stdin
5
1 2 3 4 5
2 4
```

```expected
1 4 3 2 5
```

```stdin
5
1 2 3 4 5
1 5
```

```expected
5 4 3 2 1
```

```stdin
1
9
1 1
```

```expected hidden
9
```

```stdin
4
10 20 30 40
1 2
```

```expected hidden
20 10 30 40
```

```stdin
4
10 20 30 40
3 4
```

```expected hidden
10 20 40 30
```
:::

:::exercise Reverse in groups of k {hard}
Reverse the nodes of a list `k` at a time. If the number of remaining nodes at the end is less than `k`,
leave them as they are. Only rewire pointers; don't change node values.

**Input:** either `n k` followed by `n` values, or `gen n k seed`, in which case the values are
`next() % 1000` for each node in order, with the track's splitmix64 `next()`. `1 ≤ k ≤ n ≤ 2·10⁵`.

**Output:** for explicit input, the resulting list. For `gen` input, the checksum `Σ i · vᵢ` over the
resulting list's values `v₁, v₂, ...` (1-based positions).

**Example:** `1 2 3 4 5` with `k = 2` prints `2 1 4 3 5`; with `k = 3` prints `3 2 1 4 5`.

A recursive solution recurses once per group: with `k = 1` that is 2·10⁵ levels deep. Write it
iteratively, and free the nodes without recursion.

**Follow-up:** Reverse the *last* partial group too. And: what if the list is doubly linked?

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

struct ListNode {
    int val;
    ListNode* next;
    explicit ListNode(int v, ListNode* n = nullptr) : val(v), next(n) {}
};

int main() {
    std::string first;
    std::cin >> first;
    long long n, k;
    std::uint64_t state = 0;
    bool generated = first == "gen";
    if (generated) std::cin >> n >> k >> state;
    else {
        n = std::stoll(first);
        std::cin >> k;
    }
    auto next = [&state]() -> std::uint64_t {
        std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        return z ^ (z >> 31);
    };
    ListNode dummy(0);
    ListNode* tail = &dummy;
    for (long long i = 0; i < n; ++i) {
        int v;
        if (generated) v = static_cast<int>(next() % 1000);
        else std::cin >> v;
        tail = tail->next = new ListNode(v);
    }
    // TODO: reverse in groups of k, then print the list or the checksum
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>

struct ListNode {
    int val;
    ListNode* next;
    explicit ListNode(int v, ListNode* n = nullptr) : val(v), next(n) {}
};

ListNode* reverseKGroup(ListNode* head, long long k) {
    ListNode dummy(0, head);
    ListNode* groupPrev = &dummy;
    while (true) {
        ListNode* kth = groupPrev;                       // find the k-th node of this group
        for (long long i = 0; i < k && kth; ++i) kth = kth->next;
        if (!kth) break;                                 // fewer than k nodes left
        ListNode* groupNext = kth->next;
        ListNode* prev = groupNext;                      // reverse the group, pointing its tail at groupNext
        ListNode* cur = groupPrev->next;
        while (cur != groupNext) {
            ListNode* nxt = cur->next;
            cur->next = prev;
            prev = cur;
            cur = nxt;
        }
        ListNode* oldFirst = groupPrev->next;            // now the group's last node
        groupPrev->next = kth;
        groupPrev = oldFirst;
    }
    return dummy.next;
}

int main() {
    std::string first;
    std::cin >> first;
    long long n, k;
    std::uint64_t state = 0;
    bool generated = first == "gen";
    if (generated) std::cin >> n >> k >> state;
    else {
        n = std::stoll(first);
        std::cin >> k;
    }
    auto next = [&state]() -> std::uint64_t {
        std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        return z ^ (z >> 31);
    };
    ListNode dummy(0);
    ListNode* tail = &dummy;
    for (long long i = 0; i < n; ++i) {
        int v;
        if (generated) v = static_cast<int>(next() % 1000);
        else std::cin >> v;
        tail = tail->next = new ListNode(v);
    }
    ListNode* head = reverseKGroup(dummy.next, k);
    if (generated) {
        long long checksum = 0, pos = 0;
        for (ListNode* p = head; p; p = p->next) checksum += ++pos * p->val;
        std::cout << checksum << '\n';
    } else {
        for (ListNode* p = head; p; p = p->next) std::cout << p->val << (p->next ? " " : "");
        std::cout << '\n';
    }
    while (head) {
        ListNode* nxt = head->next;
        delete head;
        head = nxt;
    }
}
```

```hint
Keep `groupPrev`, the node before the current group (initially a dummy). Check that `k` nodes exist ahead
of it before touching anything; then reverse exactly those `k` nodes and reconnect both ends.
```

```hint
After reversing a group, its original first node is its last node: that becomes the next `groupPrev`.
```

```stdin
5 2
1 2 3 4 5
```

```expected
2 1 4 3 5
```

```stdin
5 3
1 2 3 4 5
```

```expected
3 2 1 4 5
```

```stdin
4 4
1 2 3 4
```

```expected hidden
4 3 2 1
```

```stdin
3 1
7 8 9
```

```expected hidden
7 8 9
```

```stdin
gen 200000 1 5
```

```expected hidden
9987336743876
```

```stdin
gen 200000 7 6
```

```expected hidden
10021645641785
```
:::
