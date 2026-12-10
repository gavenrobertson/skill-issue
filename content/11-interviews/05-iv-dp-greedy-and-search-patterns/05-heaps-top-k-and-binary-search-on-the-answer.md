---
title: Heaps, Top-k and Binary Search on the Answer
summary: std::priority_queue the way interviews use it (min-heaps, custom comparators, the size-k heap for top-k), k-way merge, the two-heap running median, and turning "minimize the maximum" questions into a binary search over a monotone predicate.
---

Two tools solve a surprising number of interview problems that look unrelated: a **heap** when you need
"the best few so far" or "the smallest among k fronts", and **binary search on the answer** when the
question asks for the smallest (or largest) value that makes something feasible.

## priority_queue, precisely

`std::priority_queue<T>` is a **max-heap** by default: `top()` is the largest element. Push and pop are
`O(log n)`, `top` is `O(1)`, and building from a range is `O(n)`. The declaration interviewers want to see
you write without hesitation:

```cpp
std::priority_queue<int> maxHeap;
std::priority_queue<int, std::vector<int>, std::greater<int>> minHeap;   // top() = smallest

auto cmp = [](const Item& a, const Item& b) { return a.score < b.score; }; // "a has lower priority"
std::priority_queue<Item, std::vector<Item>, decltype(cmp)> byScore(cmp);
```

The comparator reads backwards from what people expect: it answers "should `a` be **below** `b`?", so
`less` gives a max-heap. When asked, say exactly that sentence.

## Top-k: keep a heap of size k

"The `k` largest of `n` items" does not need a full sort. Keep a **min-heap** of the best `k` seen so far:
its top is the weakest member, so a new item replaces it if it is better. That is `O(n log k)` time and
`O(k)` memory, which matters when the input is a stream. (`std::nth_element` gives `O(n)` average if
everything fits in memory: mention it as the alternative.)

```cpp run
#include <functional>
#include <iostream>
#include <queue>
#include <vector>

int main() {
    std::vector<int> stream{5, 1, 9, 3, 7, 9, 2, 8, 6};
    const std::size_t k = 3;
    std::priority_queue<int, std::vector<int>, std::greater<int>> best;   // min-heap of the top k
    for (int x : stream) {
        if (best.size() < k) best.push(x);
        else if (x > best.top()) {
            best.pop();
            best.push(x);
        }
    }
    std::cout << "3rd largest: " << best.top() << "; top 3:";
    std::vector<int> out;
    while (!best.empty()) {
        out.push_back(best.top());
        best.pop();
    }
    for (auto it = out.rbegin(); it != out.rend(); ++it) std::cout << ' ' << *it;
    std::cout << '\n';
}
```

```output
3rd largest: 8; top 3: 9 9 8
```

## k-way merge

"Merge `k` sorted lists" (or "find the smallest range covering all lists", or "k-th smallest pair sum")
keeps one cursor per list in a min-heap keyed by the current value: pop the smallest, output it, advance
that list, push its next element. `O(N log k)` for `N` total elements. Push `(value, list, index)` tuples
so ties are broken deterministically.

## Running median: two heaps

Keep the lower half in a **max-heap** and the upper half in a **min-heap**, with sizes equal or the lower
half one larger. Insert into the lower half, move its top to the upper half, and rebalance if the upper
half got bigger. The median is the lower top (odd count) or the average of both tops (even count).

```cpp run
#include <functional>
#include <iostream>
#include <queue>
#include <vector>

int main() {
    std::priority_queue<long long> low;                                              // max-heap
    std::priority_queue<long long, std::vector<long long>, std::greater<>> high;     // min-heap
    for (long long x : {5, 15, 1, 3, 8}) {
        low.push(x);
        high.push(low.top());
        low.pop();
        if (high.size() > low.size()) {
            low.push(high.top());
            high.pop();
        }
        long long twice = low.size() > high.size() ? 2 * low.top() : low.top() + high.top();
        std::cout << "after " << x << ": median " << twice / 2 << (twice % 2 ? ".5" : "") << '\n';
    }
}
```

```output
after 5: median 5
after 15: median 10
after 1: median 5
after 3: median 4
after 8: median 5
```

Printing the median from `2 * median` (an integer) avoids floating point and its formatting questions
entirely, a useful habit for exact output. (Negative odd sums would need care with `/` and `%`; here all
values are positive.)

## Binary search on the answer

Phrases like "minimize the maximum", "the smallest capacity such that", "the earliest day on which" signal
this technique. Instead of searching an array, you search the **space of answers**:

1. Write `feasible(x)`: "can it be done with answer `x`?", usually a greedy `O(n)` check.
2. Argue it is **monotone**: if `x` works, every larger `x` works too.
3. Binary search for the smallest `x` with `feasible(x)` over `[lo, hi]`.

```cpp run
#include <algorithm>
#include <iostream>
#include <numeric>
#include <vector>

// Ship packages in order within `days` days; what is the smallest ship capacity?
bool feasible(const std::vector<int>& w, int days, long long cap) {
    int used = 1;
    long long load = 0;
    for (int x : w) {
        if (load + x > cap) {
            ++used;
            load = 0;
        }
        load += x;
    }
    return used <= days;
}

int main() {
    std::vector<int> w{1, 2, 3, 4, 5, 6, 7, 8, 9, 10};
    long long lo = *std::max_element(w.begin(), w.end());           // must fit the largest package
    long long hi = std::accumulate(w.begin(), w.end(), 0LL);        // one day carries everything
    while (lo < hi) {                                               // invariant: answer in [lo, hi]
        long long mid = lo + (hi - lo) / 2;
        if (feasible(w, 5, mid)) hi = mid;
        else lo = mid + 1;
    }
    std::cout << "capacity " << lo << '\n';
}
```

```output
capacity 15
```

The loop shape `while (lo < hi)`, `hi = mid` on success, `lo = mid + 1` on failure finds the **first**
true of a monotone predicate and terminates for every input. State the invariant ("the answer is always in
`[lo, hi]`") and you avoid the classic off-by-one discussion. The Algorithms track's searching module has
more examples of this pattern; the exercises here are different ones.

:::quiz
What does this print?

```cpp
std::priority_queue<int, std::vector<int>, std::greater<int>> pq;
for (int x : {4, 1, 7, 3}) pq.push(x);
pq.pop();
std::cout << pq.top();
```

- [ ] `7`
- [ ] `4`
- [x] `3`
- [ ] `1`

`std::greater` makes a min-heap. The first `pop` removes `1`; the new top is `3`.
:::

:::quiz
You need the `k` most frequent of `n` distinct words with known counts, `k` much smaller than `n`. Which
is the tightest bound of the size-k heap approach?

- [ ] `O(n log n)`
- [x] `O(n log k)`
- [ ] `O(k log n)`
- [ ] `O(n + k)`

Each of the `n` items costs at most one push and one pop on a heap of size `k`.
:::

:::exercise Merge k sorted lists {easy}
Merge `k` sorted lists into one sorted list.

**Input:** `k`, then `k` lines, each `m` followed by `m` integers in non-decreasing order (`m` may be 0;
total size `<= 2 * 10^5`).

**Output:** all values in non-decreasing order on one line, separated by spaces (an empty line if there
are none).

Use a heap of size at most `k`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int k;
    std::cin >> k;
    std::vector<std::vector<long long>> lists(k);
    for (auto& l : lists) {
        int m;
        std::cin >> m;
        l.resize(m);
        for (auto& x : l) std::cin >> x;
    }
    // concatenating is not merging
    for (auto& l : lists)
        for (long long x : l) std::cout << x << ' ';
    std::cout << '\n';
}
```

```cpp solution
#include <functional>
#include <iostream>
#include <queue>
#include <tuple>
#include <vector>

int main() {
    int k;
    std::cin >> k;
    std::vector<std::vector<long long>> lists(k);
    for (auto& l : lists) {
        int m;
        std::cin >> m;
        l.resize(m);
        for (auto& x : l) std::cin >> x;
    }
    using Entry = std::tuple<long long, int, std::size_t>;   // value, list, index
    std::priority_queue<Entry, std::vector<Entry>, std::greater<>> heap;
    for (int i = 0; i < k; ++i)
        if (!lists[i].empty()) heap.push({lists[i][0], i, 0});
    bool first = true;
    while (!heap.empty()) {
        auto [v, li, idx] = heap.top();
        heap.pop();
        std::cout << (first ? "" : " ") << v;
        first = false;
        if (idx + 1 < lists[li].size()) heap.push({lists[li][idx + 1], li, idx + 1});
    }
    std::cout << '\n';
}
```

```hint
Push the first element of every non-empty list as `(value, list, index)`. Pop the smallest, print it,
push the next element of the same list.
```

```stdin
3
3 1 4 5
3 1 3 4
2 2 6
```

```expected
1 1 2 3 4 4 5 6
```

```stdin
4
0
1 -5
0
3 -5 0 10
```

```expected hidden
-5 -5 0 10
```
:::

:::exercise Top k frequent words {medium}
Print the `k` most frequent words. Higher frequency first; equal frequencies in alphabetical order.

**Input:** `k`, then words (lowercase) until end of input, at most `10^5` words. `k` is at most the number
of distinct words.

**Output:** `k` lines `word count`.

Use a hash map for counting and a heap of size `k` (not a full sort of all distinct words).

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    std::size_t k;
    std::cin >> k;
    std::map<std::string, int> count;
    for (std::string w; std::cin >> w;) ++count[w];
    for (const auto& [w, c] : count) {
        if (k-- == 0) break;
        std::cout << w << ' ' << c << '\n';
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <queue>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

int main() {
    std::size_t k;
    std::cin >> k;
    std::unordered_map<std::string, int> count;
    for (std::string w; std::cin >> w;) ++count[w];
    using Item = std::pair<int, std::string>;
    // "a is better than b": more frequent, or equally frequent and alphabetically smaller.
    auto better = [](const Item& a, const Item& b) {
        return a.first != b.first ? a.first > b.first : a.second < b.second;
    };
    // The heap's top must be the WORST kept item, so order the heap by `better`.
    std::priority_queue<Item, std::vector<Item>, decltype(better)> heap(better);
    for (const auto& [w, c] : count) {
        heap.push({c, w});
        if (heap.size() > k) heap.pop();
    }
    std::vector<Item> out;
    while (!heap.empty()) {
        out.push_back(heap.top());
        heap.pop();
    }
    std::reverse(out.begin(), out.end());
    for (const auto& [c, w] : out) std::cout << w << ' ' << c << '\n';
}
```

```hint
Count with `std::unordered_map` (iteration order does not matter because the heap sorts). The heap keeps
the best `k`, so its top must be the **worst** of them: use a comparator that says "`a` is better than
`b`".
```

```hint
Popping the heap gives the kept items worst-first; reverse before printing.
```

```checks
must priority_queue :: Use a heap (std::priority_queue) of size k.
```

```stdin
2
i love leetcode i love coding
```

```expected
i 2
love 2
```

```stdin
4
the day is sunny the the the sunny is is
```

```expected
the 4
is 3
sunny 2
day 1
```

```stdin
3
b a c b a c d
```

```expected hidden
a 2
b 2
c 2
```
:::

:::exercise Minimum days to make bouquets {medium}
Flower `i` blooms on day `bloom_i`. A bouquet needs `k` **adjacent** bloomed flowers, and each flower can
be in at most one bouquet. Return the minimum number of days to wait until you can make `m` bouquets, or
`-1` if it's impossible.

**Input:** `n m k`, then `n` bloom days (`n <= 10^5`, `1 <= bloom_i <= 10^9`, `1 <= m, k <= 10^6`).

**Output:** the day or `-1`.

**Example:** bloom `1 10 3 10 2`, `m = 3`, `k = 1` gives `3`. With `k = 2` it gives `-1` (needs 6
flowers).

```cpp starter
#include <iostream>
#include <vector>

int main() {
    long long n, m, k;
    std::cin >> n >> m >> k;
    std::vector<long long> bloom(n);
    for (auto& x : bloom) std::cin >> x;
    std::cout << -1 << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <vector>

bool feasible(const std::vector<long long>& bloom, long long m, long long k, long long day) {
    long long run = 0, made = 0;
    for (long long b : bloom) {
        if (b <= day) {
            if (++run == k) {
                ++made;
                run = 0;
            }
        } else {
            run = 0;
        }
    }
    return made >= m;
}

int main() {
    long long n, m, k;
    std::cin >> n >> m >> k;
    std::vector<long long> bloom(n);
    for (auto& x : bloom) std::cin >> x;
    if (m * k > n) {   // m, k <= 10^6, so the product fits in long long
        std::cout << -1 << '\n';
        return 0;
    }
    long long lo = *std::min_element(bloom.begin(), bloom.end());
    long long hi = *std::max_element(bloom.begin(), bloom.end());
    while (lo < hi) {
        long long mid = lo + (hi - lo) / 2;
        if (feasible(bloom, m, k, mid)) hi = mid;
        else lo = mid + 1;
    }
    std::cout << lo << '\n';
}
```

```hint
If `m * k > n` it is impossible. Otherwise, waiting until the last flower blooms always works, and waiting
longer never hurts: the predicate "on day `d` we can make `m` bouquets" is monotone.
```

```hint
The check is a greedy scan: count consecutive bloomed flowers, and each time the run reaches `k`, make a
bouquet and reset the run. Taking the leftmost `k` is never worse (exchange argument).
```

```stdin
5 3 1
1 10 3 10 2
```

```expected
3
```

```stdin
5 3 2
1 10 3 10 2
```

```expected
-1
```

```stdin
7 2 3
7 7 7 7 12 7 7
```

```expected hidden
12
```

```stdin
3 1 1
1000000000 1000000000 1000000000
```

```expected hidden
1000000000
```
:::

:::exercise K-th smallest in a sorted matrix {hard}
Every row and every column of an `n x n` matrix is sorted in non-decreasing order. Find the `k`-th
smallest element (1-based, counting duplicates).

**Input:** either `n k` followed by the matrix, or `gen n k seed`, which builds the matrix as
`a[i][j] = max(a[i-1][j], a[i][j-1]) + splitmix64(state) % 10` (treating out-of-range neighbours as `0`,
and filling row by row), with `state` starting at `seed` and the splitmix64 from lesson 2. `n <= 2000`.

**Output:** the `k`-th smallest value.

Copying and sorting all `n^2` values works but is `O(n^2 log n)` time and `O(n^2)` extra memory, and the
interviewer will immediately ask for better. Aim for `O(n log(max - min))` time and `O(1)` extra memory
(a heap-based `O(k log n)` is the other accepted answer when `k` is small).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string first;
    std::cin >> first;
    std::cout << 0 << '\n';
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& x) {
    std::uint64_t z = (x += 0x9E3779B97F4A7C15ULL);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
    return z ^ (z >> 31);
}

int main() {
    std::string first;
    std::cin >> first;
    std::size_t n;
    long long k;
    std::vector<long long> a;
    if (first == "gen") {
        std::uint64_t seed;
        std::cin >> n >> k >> seed;
        a.assign(n * n, 0);
        for (std::size_t i = 0; i < n; ++i)
            for (std::size_t j = 0; j < n; ++j) {
                long long up = i ? a[(i - 1) * n + j] : 0, left = j ? a[i * n + j - 1] : 0;
                a[i * n + j] = std::max(up, left) + static_cast<long long>(splitmix64(seed) % 10);
            }
    } else {
        n = std::stoul(first);
        std::cin >> k;
        a.resize(n * n);
        for (auto& x : a) std::cin >> x;
    }
    // count(x) = number of elements <= x, by a staircase walk from the bottom-left corner.
    auto countLE = [&](long long x) {
        long long cnt = 0;
        std::size_t j = 0;
        for (std::size_t i = n; i-- > 0;) {
            while (j < n && a[i * n + j] <= x) ++j;
            cnt += static_cast<long long>(j);
        }
        return cnt;
    };
    long long lo = a[0], hi = a[n * n - 1];
    while (lo < hi) {
        long long mid = lo + (hi - lo) / 2;
        if (countLE(mid) >= k) hi = mid;
        else lo = mid + 1;
    }
    std::cout << lo << '\n';
}
```

```hint
Binary search on the **value**: the answer is the smallest `x` such that at least `k` elements are
`<= x`. That predicate is monotone in `x`.
```

```hint
Counting elements `<= x` takes `O(n)`: start at the bottom-left; in each row (going up) the boundary
column can only move right, because columns are sorted too.
```

```hint
The smallest `x` with `count(x) >= k` is always a value present in the matrix, so no extra step is
needed.
```

```stdin
3 8
1 5 9
10 11 13
12 13 15
```

```expected
13
```

```stdin
2 3
1 2
1 3
```

```expected
2
```

```stdin
1 1
-7
```

```expected hidden
-7
```

```stdin
gen 2000 1999999 7
```

```expected hidden
13119
```

```stdin
gen 1500 1 99
```

```expected hidden
3
```
:::
