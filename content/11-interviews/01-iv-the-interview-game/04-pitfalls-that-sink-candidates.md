---
title: Pitfalls That Sink Candidates
summary: The C++ bugs that turn a correct idea into a failed interview - integer overflow, size_t underflow, iterator invalidation, map operator[] inserting keys, comparators that break strict weak ordering, and recursion that overflows the stack - and the habits that prevent each one.
---

Most failed C++ interviews don't fail on the algorithm. They fail on a line that *looks* right: an `int`
that overflows on the hidden test, a loop over `v.size() - 1` on an empty vector, a lookup that silently
inserts. Each pitfall below comes with the habit that prevents it. Learn to say the habit out loud while
coding ("I'll use `long long` here because the product can reach 10¹⁸"): interviewers score that.

## 1. Integer overflow

`int` holds about ±2.1·10⁹. Sums of 10⁵ values up to 10⁹, products of two values up to 10⁵, and counts of
pairs among 10⁵ elements all exceed it. **Signed overflow is undefined behavior**: the program may print
garbage, or the optimizer may assume it never happens and delete your check.

```cpp
int a = 100000, b = 100000;
long long wrong = a * b;          // multiplied in int, overflows, THEN widened: UB
long long right = 1LL * a * b;    // the first operand is long long, so the multiplication is too
int mid = (lo + hi) / 2;          // overflows if lo + hi > INT_MAX
int safeMid = lo + (hi - lo) / 2; // never exceeds hi
```

```cpp run
#include <climits>
#include <iostream>
#include <numeric>
#include <vector>

int main() {
    std::vector<int> v(100000, 1000000000);          // 10^5 values of 10^9
    long long total = std::accumulate(v.begin(), v.end(), 0LL);
    std::cout << "sum = " << total << '\n';
    std::cout << "fits in int? " << (total <= INT_MAX ? "yes" : "no") << '\n';
    int a = 100000, b = 100000;
    std::cout << "a*b = " << 1LL * a * b << '\n';
    long long pairs = 1LL * 100000 * (100000 - 1) / 2;
    std::cout << "pairs among 1e5 = " << pairs << '\n';
}
```

```output
sum = 100000000000000
fits in int? no
a*b = 10000000000
pairs among 1e5 = 4999950000
```

**Habit:** before coding, estimate the largest value every variable can hold. If it can pass 2·10⁹, use
`long long`. If it can pass 9.2·10¹⁸ (a product of two `long long`s), reduce modulo something, use
`__int128` (a GCC/Clang extension), or rethink.

## 2. `size_t` underflow

`v.size()` returns an **unsigned** `std::size_t`. Unsigned arithmetic wraps around, so `v.size() - 1` on
an empty vector is not `-1` but 18 446 744 073 709 551 615:

```cpp
for (std::size_t i = 0; i < v.size() - 1; ++i)   // empty v: loops ~forever, reading out of bounds
    if (v[i] == v[i + 1]) ...
for (std::size_t i = v.size() - 1; i >= 0; --i)  // i >= 0 is ALWAYS true for unsigned: infinite loop
```

Mixing signed and unsigned in a comparison converts the signed value to unsigned, which compilers warn
about (`-Wsign-compare`, part of `-Wall`) for good reason:

```cpp run warns
#include <iostream>
#include <vector>

int main() {
    std::vector<int> v = {1, 2, 3};
    int x = -1;
    if (x < v.size()) std::cout << "-1 is less than 3\n";
    else std::cout << "-1 is NOT less than 3 (it became a huge unsigned number)\n";
    std::vector<int> empty;
    std::cout << "empty.size() - 1 = " << empty.size() - 1 << '\n';
}
```

```output
-1 is NOT less than 3 (it became a huge unsigned number)
empty.size() - 1 = 18446744073709551615
```

**Habit:** loop with `int` (or `long long`) indices and cast the size once:
`int n = static_cast<int>(v.size());`. Then `i + 1 < n` and `i = n - 1; i >= 0; --i` behave as math says.
Or use C++20's signed `std::ssize(v)`.

## 3. Iterator invalidation

Modifying a container while iterating over it can invalidate the iterator you are holding:

| Container | Invalidated by |
| --- | --- |
| `std::vector`, `std::string` | `push_back`/`insert` that reallocates (all iterators, references and pointers); `erase` (everything from the erased position on) |
| `std::deque` | insert at either end (all iterators, but not references); erase in the middle (everything) |
| `std::map`, `std::set`, `std::list` | only iterators to the erased elements |
| `std::unordered_map` | `erase` (the erased element); a rehash during insert (all iterators) |

The classic bug erases inside a range-for, or increments an erased iterator:

```cpp
for (auto it = m.begin(); it != m.end(); ++it)
    if (it->second == 0) m.erase(it);           // `it` is dead; ++it is undefined behavior

std::vector<int>& row = grid[0];
grid.push_back({});                             // may reallocate: `row` now dangles
```

The fix is to use the iterator `erase` returns, or let the library do it:

```cpp run
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::map<std::string, int> stock = {{"apple", 0}, {"kiwi", 3}, {"pear", 0}, {"plum", 5}};
    for (auto it = stock.begin(); it != stock.end();) {
        if (it->second == 0) it = stock.erase(it);   // erase returns the next valid iterator
        else ++it;
    }
    for (const auto& [name, qty] : stock) std::cout << name << '=' << qty << ' ';
    std::cout << '\n';

    std::vector<int> v = {4, 0, 7, 0, 0, 2};
    std::erase(v, 0);                                 // C++20; before: v.erase(std::remove(...), v.end())
    for (int x : v) std::cout << x << ' ';
    std::cout << '\n';
}
```

```output
kiwi=3 plum=5
4 7 2
```

## 4. `map::operator[]` inserts

`m[key]` returns a reference to the value for `key`, **creating** a value-initialized entry if the key is
missing. Using it to *check* whether something exists quietly grows the map, breaks later iteration and
counts, and doesn't compile on a `const` map:

```cpp run
#include <iostream>
#include <map>
#include <string>

int main() {
    std::map<std::string, int> age = {{"ann", 31}};
    if (age["bob"] > 30) std::cout << "bob is over 30\n";    // inserts bob = 0!
    std::cout << "size after lookup: " << age.size() << '\n';
    if (auto it = age.find("cid"); it != age.end()) std::cout << "cid is " << it->second << '\n';
    std::cout << "size after find: " << age.size() << '\n';
    std::cout << "contains ann: " << age.contains("ann") << '\n';   // C++20
}
```

```output
size after lookup: 2
size after find: 2
contains ann: 1
```

**Habit:** use `find`, `contains` (C++20) or `count` to look up; use `operator[]` only when inserting a
default is what you want (counting, building adjacency lists). `at()` throws on a missing key, which is a
good choice when absence is a bug.

## 5. Comparators must be a strict weak ordering

`std::sort`, `std::set`, `std::map` and `std::priority_queue` require the comparator to behave like `<`:
irreflexive (`comp(a, a)` is false), transitive, and with transitive "equivalence". Breaking that is
undefined behavior: `std::sort` can read out of bounds and crash, and a `std::set` can lose or duplicate
elements.

```cpp
std::sort(v.begin(), v.end(), [](int a, int b) { return a <= b; });   // NOT strict: UB, may crash
std::sort(v.begin(), v.end(), [](int a, int b) { return a < b; });    // fine

// Inconsistent multi-key comparison: what if a.x == b.x? Then neither branch looks at y correctly.
auto bad = [](const P& a, const P& b) { return a.x < b.x || a.y < b.y; };      // not transitive
auto good = [](const P& a, const P& b) { return std::tie(a.x, a.y) < std::tie(b.x, b.y); };
```

The `bad` comparator says `(1, 5) < (2, 0)` (by `x`) and `(2, 0) < (1, 5)` (by `y`) at the same time.
**Habit:** build multi-key comparisons from `std::tie` or `std::tuple`, never from hand-written `||` chains.

A related trap: `std::sort` is not **stable**. If equal elements must keep their input order, use
`std::stable_sort` or add the original index as a final key.

## 6. Recursion depth

Each recursive call uses stack space, and the stack is small: typically 8 MB for the main thread on Linux
and 1 MB on Windows. A DFS over a path-shaped graph of 10⁶ nodes, or a recursive linked-list destructor,
can overflow it and crash with a segmentation fault, usually only on the large hidden test.

```cpp run
#include <iostream>
#include <vector>

// Iterative DFS with an explicit stack: depth is limited only by heap memory.
int main() {
    const int n = 1000000;
    std::vector<std::vector<int>> adj(n);
    for (int i = 0; i + 1 < n; ++i) adj[i].push_back(i + 1);   // a path: depth n
    std::vector<int> depth(n, -1), stack = {0};
    depth[0] = 0;
    while (!stack.empty()) {
        int u = stack.back();
        stack.pop_back();
        for (int v : adj[u])
            if (depth[v] < 0) {
                depth[v] = depth[u] + 1;
                stack.push_back(v);
            }
    }
    std::cout << "deepest node is at depth " << depth[n - 1] << '\n';
}
```

```output
deepest node is at depth 999999
```

**Habit:** when the depth can exceed about 10⁴-10⁵, say so and write the iterative version (or mention
that you would in production). Interviewers often ask "what happens if the tree is a linked list?"
precisely to see whether you know this.

:::quiz
What does this print?

```cpp
std::map<int, int> m;
for (int x : {1, 2, 3}) if (m[x * 10] > 0) std::cout << "found ";
std::cout << m.size();
```

- [ ] `0`
- [x] `3`
- [ ] `found found found 3`
- [ ] It does not compile

Every `m[x * 10]` inserts a zero entry, so the condition is false three times and the map ends with three
keys.
:::

:::quiz
`v` is an empty `std::vector<int>`. What happens?

```cpp
for (std::size_t i = 0; i < v.size() - 1; ++i) std::cout << v[i + 1] - v[i];
```

- [ ] Nothing: the loop body never runs
- [x] `v.size() - 1` wraps to the largest `size_t`, so the loop runs and reads out of bounds (undefined behavior)
- [ ] It does not compile
- [ ] It prints `0`

`0 - 1` in unsigned arithmetic is `2⁶⁴ - 1`. Write `i + 1 < v.size()` instead, or use signed indices.
:::

:::quiz
Which comparator is safe to pass to `std::sort` for points sorted by `x`, then `y`?

- [ ] `return a.x < b.x || a.y < b.y;`
- [ ] `return a.x <= b.x && a.y <= b.y;`
- [x] `return std::tie(a.x, a.y) < std::tie(b.x, b.y);`
- [ ] `return a.x != b.x ? a.x <= b.x : a.y <= b.y;`

Only the `std::tie` version is a strict weak ordering. The `<=` versions are not irreflexive, and the `||`
version is not transitive; all three are undefined behavior with `std::sort`.
:::

## Exercises

:::exercise Fix the overflow {easy}
The starter computes the right things in the wrong types. Fix it.

**Input:** `n` (`1 ≤ n ≤ 10⁵`), then `n` pairs `a b` with `0 ≤ a, b ≤ 10⁹`.

**Output:** three lines:

1. `dot D`, where `D` is `Σ a·b` over all pairs **modulo 1 000 000 007** (the exact sum can reach
   10²³, beyond even 64 bits)
2. `maxprod P`, the largest single product `a·b` (exact; it fits in `long long`)
3. `mid M`, the midpoint `⌊(a₁ + b₁) / 2⌋` of the **first** pair, computed without overflow

```cpp starter
#include <iostream>

int main() {
    int n;
    std::cin >> n;
    int dot = 0, maxprod = 0, mid = 0;
    for (int i = 0; i < n; ++i) {
        int a, b;
        std::cin >> a >> b;
        dot = (dot + a * b) % 1000000007;
        if (a * b > maxprod) maxprod = a * b;
        if (i == 0) mid = (a + b) / 2;
    }
    std::cout << "dot " << dot << "\nmaxprod " << maxprod << "\nmid " << mid << '\n';
}
```

```cpp solution
#include <iostream>

int main() {
    const long long MOD = 1000000007;
    int n;
    std::cin >> n;
    long long dot = 0, maxprod = 0, mid = 0;
    for (int i = 0; i < n; ++i) {
        long long a, b;
        std::cin >> a >> b;
        dot = (dot + (a % MOD) * (b % MOD)) % MOD;
        if (a * b > maxprod) maxprod = a * b;
        if (i == 0) mid = a + (b - a) / 2;   // a + b also fits in long long; either is fine
    }
    std::cout << "dot " << dot << "\nmaxprod " << maxprod << "\nmid " << mid << '\n';
}
```

```hint
Read `a` and `b` as `long long`. Then `a * b` is at most 10¹⁸, which fits, and `(dot + a * b) % MOD` is
below 10¹⁸ + 10⁹: also fits.
```

```stdin
3
2 3
4 5
10 1
```

```expected
dot 36
maxprod 20
mid 2
```

```stdin
2
1000000000 1000000000
2000 1000000000
```

```expected
dot 999986056
maxprod 1000000000000000000
mid 1000000000
```

```stdin
1
0 0
```

```expected hidden
dot 0
maxprod 0
mid 0
```
:::

:::exercise Inventory without phantom items {medium}
Run a shop inventory without the two classic `std::map` bugs.

**Input:** commands, one per line:

- `add ITEM QTY`: add `QTY` units (creating the item if needed)
- `sell ITEM QTY`: if the item exists with at least `QTY` units, remove them and print `sold ITEM`;
  otherwise print `cannot sell ITEM` and change nothing
- `count ITEM`: print `ITEM: Q` (`0` for an unknown item, which must **not** be created)
- `purge T`: remove every item with fewer than `T` units; print `purged K` with the number removed
- `list`: print `list:` followed by ` ITEM=QTY` for every item in alphabetical order

An item whose quantity drops to 0 by selling stays listed (with `0`) until purged.

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    std::map<std::string, long long> inv;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "add") {
            std::string item;
            long long q;
            std::cin >> item >> q;
            inv[item] += q;
        } else if (cmd == "count") {
            std::string item;
            std::cin >> item;
            std::cout << item << ": " << inv[item] << '\n';   // bug: creates phantom items
        } else if (cmd == "list") {
            std::cout << "list:";
            for (const auto& [item, q] : inv) std::cout << ' ' << item << '=' << q;
            std::cout << '\n';
        }
        // TODO: sell, purge
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

int main() {
    std::map<std::string, long long> inv;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "add") {
            std::string item;
            long long q;
            std::cin >> item >> q;
            inv[item] += q;   // inserting is intended here
        } else if (cmd == "sell") {
            std::string item;
            long long q;
            std::cin >> item >> q;
            auto it = inv.find(item);
            if (it != inv.end() && it->second >= q) {
                it->second -= q;
                std::cout << "sold " << item << '\n';
            } else {
                std::cout << "cannot sell " << item << '\n';
            }
        } else if (cmd == "count") {
            std::string item;
            std::cin >> item;
            auto it = inv.find(item);
            std::cout << item << ": " << (it == inv.end() ? 0 : it->second) << '\n';
        } else if (cmd == "purge") {
            long long t;
            std::cin >> t;
            int removed = 0;
            for (auto it = inv.begin(); it != inv.end();) {
                if (it->second < t) {
                    it = inv.erase(it);
                    ++removed;
                } else {
                    ++it;
                }
            }
            std::cout << "purged " << removed << '\n';
        } else if (cmd == "list") {
            std::cout << "list:";
            for (const auto& [item, q] : inv) std::cout << ' ' << item << '=' << q;
            std::cout << '\n';
        }
    }
}
```

```hint
`find` returns `end()` for a missing key without inserting anything.
```

```hint
For `purge`, either loop with `it = inv.erase(it)` or use C++20 `std::erase_if(inv, pred)`, which returns
the number of erased elements.
```

```stdin
add apple 5
add pear 2
count kiwi
sell pear 2
sell apple 9
list
purge 1
list
```

```expected
kiwi: 0
sold pear
cannot sell apple
list: apple=5 pear=0
purged 1
list: apple=5
```

```stdin
count ghost
sell ghost 1
list
add a 1
add b 2
add c 3
add d 4
purge 3
count a
list
```

```expected
ghost: 0
cannot sell ghost
list:
purged 2
a: 0
list: c=3 d=4
```

```stdin
add x 10
sell x 10
count x
purge 0
list
purge 1
purge 1
list
```

```expected hidden
sold x
x: 0
purged 0
list: x=0
purged 1
purged 0
list:
```
:::

:::exercise Reorder the log lines {medium}
Each log line is an identifier followed by words. **Letter-logs** have words made of lowercase letters;
**digit-logs** have words made of digits (the first word after the identifier decides which kind).

Reorder the logs so that:

1. all letter-logs come before all digit-logs;
2. letter-logs are sorted by their content (everything after the identifier); if contents are equal, by
   identifier;
3. digit-logs keep their **original relative order**.

**Input:** `n`, then `n` lines, each `ID WORD WORD ...` with at least one word.

**Output:** the `n` reordered lines, exactly as they appeared in the input.

**Example:**

```text
5
dig1 8 1 5 1
let1 art can
dig2 3 6
let2 own kit dig
let3 art zero
```

prints

```text
let1 art can
let3 art zero
let2 own kit dig
dig1 8 1 5 1
dig2 3 6
```

Write one comparator that is a strict weak ordering and use `std::stable_sort`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::string line;
    std::getline(std::cin, line);   // rest of the first line
    std::vector<std::string> logs(n);
    for (auto& l : logs) std::getline(std::cin, l);
    for (const auto& l : logs) std::cout << l << '\n';
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <string>
#include <tuple>
#include <vector>

struct Log {
    std::string id, content, line;
    bool digit;
};

int main() {
    int n;
    std::cin >> n;
    std::string line;
    std::getline(std::cin, line);
    std::vector<Log> logs;
    for (int i = 0; i < n; ++i) {
        std::getline(std::cin, line);
        auto space = line.find(' ');
        Log l{line.substr(0, space), line.substr(space + 1), line, false};
        l.digit = std::isdigit(static_cast<unsigned char>(l.content[0])) != 0;
        logs.push_back(l);
    }
    std::stable_sort(logs.begin(), logs.end(), [](const Log& a, const Log& b) {
        if (a.digit || b.digit) return !a.digit && b.digit;   // letters first; two digit-logs are "equal"
        return std::tie(a.content, a.id) < std::tie(b.content, b.id);
    });
    for (const auto& l : logs) std::cout << l.line << '\n';
}
```

```hint
Two digit-logs must compare as *equivalent* (neither is less than the other) so that `stable_sort` keeps
their input order. A letter-log is less than every digit-log.
```

```stdin
5
dig1 8 1 5 1
let1 art can
dig2 3 6
let2 own kit dig
let3 art zero
```

```expected
let1 art can
let3 art zero
let2 own kit dig
dig1 8 1 5 1
dig2 3 6
```

```stdin
4
a1 9 2 3 1
g1 act car
zo4 4 7
ab1 off key dog
```

```expected
g1 act car
ab1 off key dog
a1 9 2 3 1
zo4 4 7
```

```stdin
6
d3 7
x2 same words
d1 0 0
x1 same words
a9 same word
d2 5
```

```expected hidden
a9 same word
x1 same words
x2 same words
d3 7
d1 0 0
d2 5
```
:::
