---
title: Fast and Slow Pointers
summary: Two pointers moving at different speeds or with a fixed gap - the middle of a list, k-th from the end, Floyd's cycle detection and why it finds the cycle's entry, list intersection, and reorder and palindrome checks built from middle + reverse + merge.
---

On an array you can jump to index `n/2` or `n-k`. On a singly linked list you can only walk forward, and
the interviewer usually adds "in one pass" and "`O(1)` extra space". The answer to most of these questions
is **two pointers walking the same list**, either at different speeds or with a fixed gap between them.

## The middle: slow and fast

Move `slow` one step and `fast` two steps. When `fast` reaches the end, `slow` is in the middle. For an even
length there are two middles; which one you get depends on the loop condition, and the interviewer will ask:

```cpp run
#include <iostream>
#include <vector>

struct ListNode {
    int val;
    ListNode* next;
    explicit ListNode(int v, ListNode* n = nullptr) : val(v), next(n) {}
};

ListNode* build(const std::vector<int>& vals) {
    ListNode* head = nullptr;
    for (auto it = vals.rbegin(); it != vals.rend(); ++it) head = new ListNode(*it, head);
    return head;
}

int secondMiddle(ListNode* head) {          // for 1 2 3 4: returns 3
    ListNode *slow = head, *fast = head;
    while (fast && fast->next) {
        slow = slow->next;
        fast = fast->next->next;
    }
    return slow->val;
}

int firstMiddle(ListNode* head) {           // for 1 2 3 4: returns 2
    ListNode *slow = head, *fast = head;
    while (fast->next && fast->next->next) {
        slow = slow->next;
        fast = fast->next->next;
    }
    return slow->val;
}

int main() {
    for (auto vals : {std::vector<int>{1, 2, 3, 4, 5}, std::vector<int>{1, 2, 3, 4}, std::vector<int>{7}}) {
        ListNode* h = build(vals);
        std::cout << "first middle " << firstMiddle(h) << ", second middle " << secondMiddle(h) << '\n';
        while (h) { ListNode* n = h->next; delete h; h = n; }
    }
}
```

```output
first middle 3, second middle 3
first middle 2, second middle 3
first middle 7, second middle 7
```

The **first** middle is what you want when you split a list into two halves to sort or reorder it: the
first half ends at the middle, so `middle->next` starts the second half and both halves are non-empty for
lists of length at least 2.

## K-th from the end: a fixed gap

Advance `lead` by `k` nodes, then move `lead` and `trail` together until `lead` falls off the end; `trail`
is then `k` nodes from the end. To **delete** the `k`-th from the end, start both at a dummy head so that
`trail` stops at the node *before* the one to delete (which also handles deleting the head).

## Cycle detection (Floyd)

If the list has a cycle, `fast` eventually laps `slow` inside it and they meet; if not, `fast` reaches
`nullptr`. `O(n)` time, `O(1)` space: the expected answer, versus the `O(n)`-space hash set of visited
nodes.

**Finding where the cycle starts** is the classic follow-up. Let the distance from the head to the cycle's
entry be `a`, the cycle length `c`, and suppose they meet `b` steps past the entry. Then `slow` walked
`a + b` and `fast` walked `2(a + b)`, and the difference is a whole number of laps: `a + b = m·c`. So
`a = m·c - b`: walking `a` steps from the meeting point lands exactly on the entry. Put one pointer back at
the head, advance both one step at a time, and they meet at the entry.

```cpp run
#include <iostream>
#include <vector>

struct ListNode {
    int val;
    ListNode* next;
    explicit ListNode(int v, ListNode* n = nullptr) : val(v), next(n) {}
};

ListNode* cycleEntry(ListNode* head) {
    ListNode *slow = head, *fast = head;
    while (fast && fast->next) {
        slow = slow->next;
        fast = fast->next->next;
        if (slow == fast) {                    // inside the cycle
            ListNode* p = head;
            while (p != slow) {
                p = p->next;
                slow = slow->next;
            }
            return p;
        }
    }
    return nullptr;
}

int main() {
    std::vector<ListNode> nodes;
    for (int v : {3, 2, 0, -4}) nodes.emplace_back(v);
    for (int i = 0; i + 1 < 4; ++i) nodes[i].next = &nodes[i + 1];
    nodes[3].next = &nodes[1];                 // -4 points back to 2
    ListNode* e = cycleEntry(&nodes[0]);
    std::cout << "cycle starts at value " << e->val << '\n';
    nodes[3].next = nullptr;
    std::cout << (cycleEntry(&nodes[0]) ? "cycle" : "no cycle") << '\n';
}
```

```output
cycle starts at value 2
no cycle
```

> **Note:** The same algorithm solves "find the duplicate number in an array of `n + 1` values in `1..n`
> without modifying it, in `O(1)` space": treat `i → a[i]` as a linked list; the duplicate is the entry of
> the cycle. Interviewers love this disguise.

## Intersection of two lists

Two lists may merge into a shared tail. Walk pointer `p` through list A then list B, and `q` through list B
then list A. Both travel `lenA + lenB` steps, so they arrive at the intersection node at the same time (or
both reach `nullptr` together if there is none). No lengths needed, `O(1)` space.

## Composite problems: middle + reverse + merge

Many "hard" list questions are three easy ones in a row:

- **Palindrome list** (`O(1)` space): find the first middle, reverse the second half, compare the halves
  (and restore the list afterwards if the interviewer cares about side effects).
- **Reorder list** (`L0 Lₙ L1 Lₙ₋₁ ...`): find the first middle, cut, reverse the second half, then merge
  the two halves alternately.
- **Sort a list**: find the middle, sort both halves recursively, merge.

Saying "this is middle + reverse + merge, which I can do in `O(1)` space" before writing any code is exactly
the problem decomposition interviewers score.

:::quiz
`slow` moves 1 step and `fast` 2 steps from the head of a list with a cycle. They meet. Then `p` starts at
the head and both `p` and `slow` move 1 step at a time. Where do `p` and `slow` meet?

- [ ] At the head
- [ ] At the node where `slow` and `fast` met
- [x] At the first node of the cycle
- [ ] At the middle of the cycle

From `a + b = m·c`, walking `a` steps from the meeting point reaches the entry, and `a` steps from the head
also reaches the entry.
:::

:::quiz
Which loop condition makes `slow` stop at the **first** middle (node 2 of `1 2 3 4`)?

- [ ] `while (fast && fast->next)`
- [x] `while (fast->next && fast->next->next)`
- [ ] `while (slow->next)`
- [ ] `while (fast)`

With `fast && fast->next`, the loop runs twice on four nodes and stops at node 3. Checking two nodes ahead
stops one step earlier.
:::

## How to recognize this pattern

- "Middle", "split in half", "one pass" on a list → slow/fast pointers.
- "N-th from the end", "remove the n-th from the end" → fixed gap, from a dummy head.
- "Cycle", "loop", "does it terminate", or an array whose values are indices into itself → Floyd.
- "Palindrome / reorder / sort a list in `O(1)` space" → middle + reverse + merge.

## Exercises

:::exercise Cycle entry {medium}
**Input:** `n` and `pos` (`1 ≤ n ≤ 10⁵`, `-1 ≤ pos < n`), then `n` values. The list is built from the
values in order; if `pos ≥ 0`, the last node's `next` points to the node at index `pos` (0-based),
creating a cycle.

**Output:** `no cycle`, or `cycle at I length L` where `I` is the 0-based index of the first node of the
cycle and `L` the number of nodes in the cycle.

Use Floyd's algorithm: `O(1)` extra space beyond the nodes themselves (no set of visited nodes). The
values may repeat, so compare **nodes**, not values.

```cpp starter
#include <iostream>
#include <vector>

struct ListNode {
    int val;
    ListNode* next;
    explicit ListNode(int v, ListNode* n = nullptr) : val(v), next(n) {}
};

int main() {
    int n, pos;
    std::cin >> n >> pos;
    std::vector<ListNode> nodes;
    nodes.reserve(n);
    for (int i = 0; i < n; ++i) {
        int v;
        std::cin >> v;
        nodes.emplace_back(v);
    }
    for (int i = 0; i + 1 < n; ++i) nodes[i].next = &nodes[i + 1];
    if (pos >= 0) nodes[n - 1].next = &nodes[pos];
    ListNode* head = &nodes[0];
    // detect the cycle using only `head` and pointer walks
    std::cout << "no cycle\n";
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

int main() {
    int n, pos;
    std::cin >> n >> pos;
    std::vector<ListNode> nodes;
    nodes.reserve(n);
    for (int i = 0; i < n; ++i) {
        int v;
        std::cin >> v;
        nodes.emplace_back(v);
    }
    for (int i = 0; i + 1 < n; ++i) nodes[i].next = &nodes[i + 1];
    if (pos >= 0) nodes[n - 1].next = &nodes[pos];
    ListNode* head = &nodes[0];

    ListNode *slow = head, *fast = head;
    while (fast && fast->next) {
        slow = slow->next;
        fast = fast->next->next;
        if (slow == fast) break;
    }
    if (!fast || !fast->next) {
        std::cout << "no cycle\n";
        return 0;
    }
    ListNode* entry = head;
    while (entry != slow) {
        entry = entry->next;
        slow = slow->next;
    }
    int index = 0;
    for (ListNode* p = head; p != entry; p = p->next) ++index;
    int length = 1;
    for (ListNode* p = entry->next; p != entry; p = p->next) ++length;
    std::cout << "cycle at " << index << " length " << length << '\n';
}
```

```checks
mustnot unordered_set|unordered_map|std::set|std::map :: Use Floyd's two pointers instead of remembering visited nodes.
```

```hint
After the meeting, reset one pointer to `head` and move both one step at a time: they meet at the entry.
The cycle length is the number of steps to walk from the entry back to itself.
```

```stdin
4 1
3 2 0 -4
```

```expected
cycle at 1 length 3
```

```stdin
3 -1
1 2 3
```

```expected
no cycle
```

```stdin
1 0
5
```

```expected hidden
cycle at 0 length 1
```

```stdin
6 0
1 1 1 1 1 1
```

```expected hidden
cycle at 0 length 6
```

```stdin
7 5
9 9 9 9 9 9 9
```

```expected hidden
cycle at 5 length 2
```

```stdin
1 -1
5
```

```expected hidden
no cycle
```
:::

:::exercise Reorder the list {medium}
**Input:** `n` (`1 ≤ n ≤ 10⁵`) and `n` values `L0 L1 ... Ln-1`.

**Output:** the list reordered in place as `L0 Ln-1 L1 Ln-2 L2 ...`.

**Examples:** `1 2 3 4` prints `1 4 2 3`; `1 2 3 4 5` prints `1 5 2 4 3`.

Use `O(1)` extra space: find the first middle, reverse the second half, merge alternately. (Copying the
nodes into a vector and using two indices is the `O(n)`-space answer an interviewer will ask you to
improve.)

```cpp starter
#include <iostream>

struct ListNode {
    int val;
    ListNode* next;
    explicit ListNode(int v, ListNode* n = nullptr) : val(v), next(n) {}
};

void reorder(ListNode* head) {
    // TODO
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
    reorder(dummy.next);
    for (ListNode* p = dummy.next; p; p = p->next) std::cout << p->val << (p->next ? " " : "");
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

void reorder(ListNode* head) {
    if (!head || !head->next) return;
    ListNode *slow = head, *fast = head;              // 1. first middle
    while (fast->next && fast->next->next) {
        slow = slow->next;
        fast = fast->next->next;
    }
    ListNode* second = slow->next;                     // 2. cut and reverse the second half
    slow->next = nullptr;
    ListNode* prev = nullptr;
    while (second) {
        ListNode* nxt = second->next;
        second->next = prev;
        prev = second;
        second = nxt;
    }
    ListNode* first = head;                            // 3. merge alternately
    second = prev;
    while (second) {
        ListNode* n1 = first->next;
        ListNode* n2 = second->next;
        first->next = second;
        second->next = n1;
        first = n1;
        second = n2;
    }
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
    reorder(dummy.next);
    for (ListNode* p = dummy.next; p; p = p->next) std::cout << p->val << (p->next ? " " : "");
    std::cout << '\n';
    ListNode* p = dummy.next;
    while (p) {
        ListNode* nxt = p->next;
        delete p;
        p = nxt;
    }
}
```

```hint
With the **first** middle, the first half has `⌈n/2⌉` nodes and the reversed second half `⌊n/2⌋`, so the
alternating merge can stop when the second half runs out.
```

```stdin
4
1 2 3 4
```

```expected
1 4 2 3
```

```stdin
5
1 2 3 4 5
```

```expected
1 5 2 4 3
```

```stdin
1
42
```

```expected hidden
42
```

```stdin
2
1 2
```

```expected hidden
1 2
```

```stdin
8
10 20 30 40 50 60 70 80
```

```expected hidden
10 80 20 70 30 60 40 50
```
:::
