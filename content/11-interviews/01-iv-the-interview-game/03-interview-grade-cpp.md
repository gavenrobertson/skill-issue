---
title: Interview-Grade C++
summary: Fast I/O, the standard library containers and algorithms you should reach for first, and the idioms (composite sort keys, structured bindings, min-heaps, erase-remove, sort-unique) that let you write correct C++ quickly at a whiteboard.
---

Interviewers don't expect you to remember every overload, but they do expect you to **use the standard
library instead of reinventing it**, and to know the cost of what you call. A candidate who writes a
bubble sort, or a hand-rolled hash table, burns ten minutes and signals unfamiliarity with the language.

## Fast I/O

For online assessments and judge-style problems, start every `main` with two lines:

```cpp
std::ios::sync_with_stdio(false);   // stop synchronizing iostreams with C stdio
std::cin.tie(nullptr);              // don't flush cout before every cin read
```

and end lines with `'\n'`, not `std::endl` (which **flushes** the stream every time). With these, reading
and writing 10⁶ numbers takes milliseconds; without them it can take most of a second. After
`sync_with_stdio(false)`, don't mix `printf`/`scanf` with `std::cout`/`std::cin`. In a live interview on
a shared editor this matters less, but writing it shows you know.

## The toolkit

| Need | Reach for | Cost |
| --- | --- | --- |
| dynamic array | `std::vector` | `O(1)` amortized `push_back`, `O(1)` index |
| queue / both ends | `std::deque`, `std::queue` | `O(1)` at both ends |
| stack | `std::vector` (`push_back`/`back`/`pop_back`) or `std::stack` | `O(1)` |
| ordered set / map, floor & ceiling | `std::set`, `std::map`, `lower_bound`, `upper_bound` | `O(log n)` |
| lookup by key, counting | `std::unordered_map`, `std::unordered_set` | `O(1)` average |
| repeatedly take the smallest / largest | `std::priority_queue` | `O(log n)` push and pop |
| sort, with any order | `std::sort` (+ lambda), `std::stable_sort` | `O(n log n)` |
| k smallest | `std::partial_sort`, `std::nth_element` | `O(n log k)`, `O(n)` average |
| binary search in sorted data | `std::lower_bound`, `std::upper_bound`, `std::binary_search` | `O(log n)` |
| sums, ranges | `std::accumulate`, `std::partial_sum`, `std::iota`, `std::min_element`, `std::max_element` | `O(n)` |
| dedupe | `std::sort` + `std::unique` + `erase` | `O(n log n)` |
| bit tricks | `std::popcount`, `std::countr_zero`, `std::bit_width` (`<bit>`, C++20) | `O(1)` |

> **Note:** `std::map` iterates in key order; `std::unordered_map` iterates in an unspecified order that
> differs between compilers. If your output depends on iteration order, use `std::map` or sort first.
> That is also why every problem in this track defines a unique output order.

## Idioms that save time

### Composite sort keys

"Sort by frequency descending, then by name ascending" is one line if you compare **tuples**, which compare
lexicographically:

```cpp run
#include <algorithm>
#include <iostream>
#include <string>
#include <tuple>
#include <vector>

struct Player {
    std::string name;
    int score;
    int age;
};

int main() {
    std::vector<Player> ps = {{"cara", 90, 30}, {"abe", 90, 25}, {"dan", 75, 22}, {"bea", 90, 25}};
    std::sort(ps.begin(), ps.end(), [](const Player& a, const Player& b) {
        // score descending, then age ascending, then name ascending
        return std::tuple(-a.score, a.age, a.name) < std::tuple(-b.score, b.age, b.name);
    });
    for (const auto& [name, score, age] : ps) std::cout << name << ' ' << score << ' ' << age << '\n';
}
```

```output
abe 90 25
bea 90 25
cara 90 30
dan 75 22
```

Negating a number flips its order. For strings (which you can't negate), swap `a` and `b` for that
component, or use `std::tie` with the fields arranged accordingly. Since C++20 you can also give a struct a
defaulted `operator<=>` and compare whole objects.

### A min-heap

`std::priority_queue` is a **max**-heap. For a min-heap pass `std::greater<>`:

```cpp run
#include <functional>
#include <iostream>
#include <queue>
#include <utility>
#include <vector>

int main() {
    // (distance, node): the smallest distance comes out first
    std::priority_queue<std::pair<int, int>, std::vector<std::pair<int, int>>, std::greater<>> pq;
    pq.push({5, 1});
    pq.push({2, 7});
    pq.push({9, 3});
    pq.push({2, 4});
    while (!pq.empty()) {
        auto [d, node] = pq.top();
        pq.pop();
        std::cout << d << ':' << node << ' ';
    }
    std::cout << '\n';
}
```

```output
2:4 2:7 5:1 9:3
```

### Dedupe, count and search sorted data

```cpp run
#include <algorithm>
#include <iostream>
#include <numeric>
#include <vector>

int main() {
    std::vector<int> v = {5, 3, 8, 3, 1, 8, 8, 2};
    std::sort(v.begin(), v.end());                      // 1 2 3 3 5 8 8 8
    auto [lo, hi] = std::equal_range(v.begin(), v.end(), 8);
    std::cout << "eights: " << (hi - lo) << '\n';
    auto it = std::lower_bound(v.begin(), v.end(), 4);  // first element >= 4
    std::cout << "first >= 4 is " << *it << " at index " << (it - v.begin()) << '\n';
    long long sum = std::accumulate(v.begin(), v.end(), 0LL);   // 0LL: accumulate in long long
    std::cout << "sum " << sum << '\n';
    v.erase(std::unique(v.begin(), v.end()), v.end());  // unique only removes ADJACENT duplicates
    for (int x : v) std::cout << x << ' ';
    std::cout << '\n';
    std::erase_if(v, [](int x) { return x % 2 == 0; });  // C++20: remove all evens
    for (int x : v) std::cout << x << ' ';
    std::cout << '\n';
}
```

```output
eights: 3
first >= 4 is 5 at index 4
sum 38
1 2 3 5 8
1 3 5
```

Two details interviewers notice: the `0LL` in `std::accumulate` (the accumulator's type is the type of the
initial value, so `0` would sum in `int` and could overflow), and that `std::unique` needs sorted input to
remove *all* duplicates.

### Counting with a map

`++count[key]` is the idiom for frequency counting: `operator[]` value-initializes a missing entry to `0`
and then increments it. That insertion is exactly what you want here, and exactly what you *don't* want
when you only meant to look a key up (the next lesson's pitfalls).

```cpp run
#include <iostream>
#include <map>
#include <sstream>
#include <string>

int main() {
    std::istringstream in("the cat and the hat and the bat");
    std::map<std::string, int> count;
    for (std::string w; in >> w;) ++count[w];
    for (const auto& [word, c] : count) std::cout << word << '=' << c << ' ';
    std::cout << '\n';
}
```

```output
and=2 bat=1 cat=1 hat=1 the=3
```

### Small helpers, not giant mains

Split the program into a function that solves the problem and a `main` that does I/O. Interviewers can
then ask "what does `solve` return for an empty input?" and you can test it in isolation. Pass inputs by
`const&`, return results by value (copy elision makes that free), and prefer `auto` for iterator types.

:::quiz
What does this print?

```cpp
std::vector<int> v = {3, 1, 3, 2, 1};
v.erase(std::unique(v.begin(), v.end()), v.end());
std::cout << v.size();
```

- [ ] `3`
- [x] `5`
- [ ] `4`
- [ ] It does not compile

No two equal elements are adjacent, so `std::unique` removes nothing. Sort first to deduplicate.
:::

:::quiz
You need the 10 smallest of 10⁶ values, in sorted order. Which is the most direct choice?

- [ ] `std::sort` the whole vector and take the first 10
- [x] `std::partial_sort(v.begin(), v.begin() + 10, v.end())`
- [ ] `std::nth_element(v.begin(), v.begin() + 10, v.end())` alone
- [ ] Insert everything into a `std::set`

`partial_sort` is `O(n log k)` and leaves the first `k` elements sorted. `nth_element` alone puts the right
10 elements in front but not in order; full sorting works but does more than needed.
:::

## Exercises

:::exercise Top k frequent words {easy}
**Input:** `n` and `k`, then `n` lowercase words (`1 ≤ n ≤ 10⁵`, `k ≥ 1`).

**Output:** the `k` most frequent words, one per line as `WORD COUNT`, ordered by count descending and,
for equal counts, alphabetically. If there are fewer than `k` distinct words, print all of them.

**Example:** `n = 6, k = 2`, words `b a c a b d` print `a 2` then `b 2`.

Count with a map, copy the entries into a vector, and sort with a composite key.

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    int n, k;
    std::cin >> n >> k;
    std::map<std::string, int> count;
    for (int i = 0; i < n; ++i) {
        std::string w;
        std::cin >> w;
        ++count[w];
    }
    // sort the entries by (count desc, word asc) and print the first k
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    int n, k;
    std::cin >> n >> k;
    std::map<std::string, int> count;
    for (int i = 0; i < n; ++i) {
        std::string w;
        std::cin >> w;
        ++count[w];
    }
    std::vector<std::pair<std::string, int>> entries(count.begin(), count.end());
    std::sort(entries.begin(), entries.end(), [](const auto& a, const auto& b) {
        if (a.second != b.second) return a.second > b.second;
        return a.first < b.first;
    });
    for (int i = 0; i < k && i < static_cast<int>(entries.size()); ++i)
        std::cout << entries[i].first << ' ' << entries[i].second << '\n';
}
```

```stdin
6 2
b a c a b d
```

```expected
a 2
b 2
```

```stdin
10 3
to be or not to be that is the question
```

```expected
be 2
to 2
is 1
```

```stdin
3 5
zeta alpha zeta
```

```expected hidden
zeta 2
alpha 1
```
:::

:::exercise K closest points {medium}
**Input:** `n` and `k` (`1 ≤ k ≤ n ≤ 2·10⁵`), then `n` points `x y` with `|x|, |y| ≤ 10⁹`.

**Output:** the `k` points closest to the origin `(0, 0)` by Euclidean distance, one per line as `x y`,
ordered by distance, then by `x`, then by `y`. (Equal points are printed as many times as they appear.)

**Example:** points `(1, 3) (-2, 2) (2, -2) (0, 1)` with `k = 3` print `0 1`, `-2 2`, `2 -2`.

Compare **squared** distances in integers: no `sqrt`, no floating point. But `x²` can be 10¹⁸, so the
squared distance needs 64 bits. Aim for `O(n log k)` with `std::partial_sort`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n, k;
    std::cin >> n >> k;
    std::vector<std::pair<int, int>> pts(n);
    for (auto& [x, y] : pts) std::cin >> x >> y;
    for (int i = 0; i < k; ++i) std::cout << pts[i].first << ' ' << pts[i].second << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <tuple>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    int n, k;
    std::cin >> n >> k;
    std::vector<std::pair<long long, long long>> pts(n);
    for (auto& [x, y] : pts) std::cin >> x >> y;
    auto key = [](const std::pair<long long, long long>& p) {
        return std::tuple(p.first * p.first + p.second * p.second, p.first, p.second);
    };
    std::partial_sort(pts.begin(), pts.begin() + k, pts.end(),
                      [&](const auto& a, const auto& b) { return key(a) < key(b); });
    for (int i = 0; i < k; ++i) std::cout << pts[i].first << ' ' << pts[i].second << '\n';
}
```

```hint
Read the coordinates into `long long` so that `x * x` is computed in 64 bits. With `int x`, `x * x`
overflows (undefined behavior) before it is ever widened.
```

```stdin
4 3
1 3
-2 2
2 -2
0 1
```

```expected
0 1
-2 2
2 -2
```

```stdin
3 2
1000000000 1000000000
-1000000000 -1000000000
999999999 -1000000000
```

```expected
999999999 -1000000000
-1000000000 -1000000000
```

```stdin
5 5
3 4
-3 4
0 -5
5 0
4 -3
```

```expected hidden
-3 4
0 -5
3 4
4 -3
5 0
```
:::

:::exercise Leaderboard {medium}
Maintain a game leaderboard.

**Input:** commands, one per line:

- `add NAME DELTA`: add `DELTA` (possibly negative) to `NAME`'s score; a new player starts at 0
- `remove NAME`: the player leaves (ignore unknown names)
- `top K`: print the best `K` players (fewer if there aren't `K`)

There are up to 10⁵ commands, `K ≤ 10`.

**Output:** for each `top`, one line: `top:` followed by ` NAME=SCORE` for each player, ordered by score
descending, then name ascending. With no players the line is just `top:`.

Each command must be `O(log n)` plus the size of its output: keep a `std::map<std::string, long long>` of
scores **and** a `std::set<std::pair<long long, std::string>>` ordered for the leaderboard, and update
both together.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "add") {
            std::string name;
            long long delta;
            std::cin >> name >> delta;
        } else if (cmd == "remove") {
            std::string name;
            std::cin >> name;
        } else if (cmd == "top") {
            int k;
            std::cin >> k;
            std::cout << "top:\n";
        }
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <utility>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::map<std::string, long long> score;
    std::set<std::pair<long long, std::string>> board;   // (-score, name): best first
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "add") {
            std::string name;
            long long delta;
            std::cin >> name >> delta;
            auto it = score.find(name);
            long long old = 0;
            if (it != score.end()) {
                old = it->second;
                board.erase({-old, name});
            }
            score[name] = old + delta;
            board.insert({-(old + delta), name});
        } else if (cmd == "remove") {
            std::string name;
            std::cin >> name;
            auto it = score.find(name);
            if (it == score.end()) continue;
            board.erase({-it->second, name});
            score.erase(it);
        } else if (cmd == "top") {
            int k;
            std::cin >> k;
            std::cout << "top:";
            int printed = 0;
            for (auto it = board.begin(); it != board.end() && printed < k; ++it, ++printed)
                std::cout << ' ' << it->second << '=' << -it->first;
            std::cout << '\n';
        }
    }
}
```

```hint
Storing `-score` in the set makes the default `std::pair` ordering exactly "score descending, then name
ascending". Updating a score means erasing the old pair and inserting the new one.
```

```stdin
add ann 10
add bob 20
add cid 10
top 2
add ann 15
top 5
remove bob
remove nobody
top 1
```

```expected
top: bob=20 ann=10
top: ann=25 bob=20 cid=10
top: ann=25
```

```stdin
top 3
add zed -5
add amy -5
top 3
remove zed
remove amy
top 3
```

```expected
top:
top: amy=-5 zed=-5
top:
```

```stdin
add a 5
add b 5
add a -5
add b -5
add c 0
top 10
add c 1000000000000
add a 999999999999
top 2
```

```expected hidden
top: a=0 b=0 c=0
top: c=1000000000000 a=999999999999
```
:::
