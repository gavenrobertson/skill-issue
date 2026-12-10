---
title: "DP, Greedy and Search Patterns: Challenges"
summary: A timed 60-minute round of four hard problems - weighted job scheduling, regular expression matching, minimum refueling stops and the smallest range covering k lists - each with the follow-up an interviewer would ask next.
---

## The round

Treat this as a real onsite: **60 minutes for all four problems**, about 15 each. Set a timer. For each
one, before coding, say (or write down) the pattern you recognized, the state or the greedy invariant, and
the complexity. Then code it, test it on the examples by hand, and only then run it.

Each problem ends with a **Follow-up:** paragraph. In a real interview that is what you would be asked in
the last five minutes; you don't have to implement it, but you should be able to describe the change in
two or three sentences. If you finish early, implement it.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
std::vector<int> dp(6, 0);
dp[0] = 1;
for (int c : {2, 3})
    for (int a = 5; a >= c; --a) dp[a] += dp[a - c];
std::cout << dp[5];
```

- [x] `1`
- [ ] `2`
- [ ] `3`
- [ ] `0`

The capacity loop goes **down**, so each coin is used at most once: this counts subsets of `{2, 3}` with
sum 5, and only `{2, 3}` itself works. (For amount 6 the direction would matter: going up counts the
multisets `{3, 3}` and `{2, 2, 2}`, going down counts none.)
:::

:::quiz
`lo = 1, hi = 10`, and `feasible(x)` is true exactly for `x >= 8`. This loop runs:

```cpp
while (lo < hi) {
    int mid = (lo + hi) / 2;
    if (feasible(mid)) hi = mid - 1; else lo = mid + 1;
}
```

What is `lo` at the end?

- [ ] `8`
- [x] `7`
- [ ] `9`
- [ ] The loop never terminates

Trace it: mid 5 is false, so lo = 6; mid 8 is true, so hi = 7 (the answer 8 is now **outside** the
range); mid 6 is false, so lo = 7; now lo == hi and the loop stops at 7. With `hi = mid - 1` the
invariant "the answer is in `[lo, hi]`" is broken. Use `hi = mid` for "first true" searches.
:::

## Problems

:::exercise Weighted job scheduling {hard}
Each job has a start time, an end time and a profit. Choose a set of jobs that don't overlap (a job may
start exactly when another ends) and maximize the total profit.

**Input:** either `n` followed by `n` lines `start end profit`, or `gen n seed`, which generates job `i`
as `start = r1 % 1000000000`, `end = start + 1 + r2 % 1000000`, `profit = 1 + r3 % 10000`, where `r1, r2,
r3` are three consecutive splitmix64 outputs (state starts at `seed`; the splitmix64 from lesson 2).
`n <= 2 * 10^5`, `start < end`.

**Output:** the maximum total profit.

**Example:** jobs `(1,3,50) (2,4,10) (3,5,40) (3,6,70)` give `120` (`(1,3)` and `(3,6)`).

**Follow-up:** "Now print which jobs you chose." Store, for each `dp` index, whether the job was taken, and
walk back from the end. "Now you have **two** machines." The state needs both machines' free times, which
no longer fits this sort-and-binary-search shape; the standard answer is min-cost flow, or a DP over a
small number of machines if times are small. Saying that the problem changes class is the right answer.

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
#include <algorithm>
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

struct Job {
    long long start, end, profit;
};

int main() {
    std::string first;
    std::cin >> first;
    std::vector<Job> jobs;
    if (first == "gen") {
        std::size_t n;
        std::uint64_t seed;
        std::cin >> n >> seed;
        for (std::size_t i = 0; i < n; ++i) {
            long long s = static_cast<long long>(splitmix64(seed) % 1000000000);
            long long e = s + 1 + static_cast<long long>(splitmix64(seed) % 1000000);
            long long p = 1 + static_cast<long long>(splitmix64(seed) % 10000);
            jobs.push_back({s, e, p});
        }
    } else {
        jobs.resize(std::stoul(first));
        for (auto& j : jobs) std::cin >> j.start >> j.end >> j.profit;
    }
    std::sort(jobs.begin(), jobs.end(), [](const Job& a, const Job& b) { return a.end < b.end; });
    std::vector<long long> ends(jobs.size());
    for (std::size_t i = 0; i < jobs.size(); ++i) ends[i] = jobs[i].end;
    // dp[i] = best profit using only the first i jobs (by end time)
    std::vector<long long> dp(jobs.size() + 1, 0);
    for (std::size_t i = 0; i < jobs.size(); ++i) {
        // number of jobs that end at or before this job's start
        std::size_t p = std::upper_bound(ends.begin(), ends.begin() + i, jobs[i].start) - ends.begin();
        dp[i + 1] = std::max(dp[i], dp[p] + jobs[i].profit);
    }
    std::cout << dp[jobs.size()] << '\n';
}
```

```hint
Sort by end time. `dp[i]` = best profit using only the first `i` jobs. Job `i` is either skipped
(`dp[i]`) or taken together with the best of all jobs that end by its start.
```

```hint
"All jobs that end by its start" is a prefix of the sorted order: find its length with `upper_bound` on
the end times. `O(n log n)` overall.
```

```stdin
4
1 3 50
2 4 10
3 5 40
3 6 70
```

```expected
120
```

```stdin
5
1 2 50
3 5 20
6 19 100
2 100 200
1 1000000000 299
```

```expected
299
```

```stdin
3
1 2 5
1 2 7
2 3 1
```

```expected hidden
8
```

```stdin
gen 200000 2024
```

```expected hidden
70218032
```
:::

:::exercise Regular expression matching {hard}
Implement full-string matching for patterns with `.` (any single character) and `*` (zero or more of the
**preceding** element).

**Input:** lines `s p`, where `-` stands for an empty string. `s` has lowercase letters, `p` has lowercase
letters, `.` and `*`; every `*` follows a letter or `.`. Lengths `<= 1000`.

**Output:** `true` or `false` per line.

**Examples:** `aa a` false; `aa a*` true; `ab .*` true; `aab c*a*b` true; `mississippi mis*is*p*.`
false.

**Follow-up:** "Now `*` means any sequence of characters on its own, and `?` any one character" (wildcard
matching). The DP is the same shape, with `dp[i][j] = dp[i][j-1] || dp[i-1][j]` for `*`. A greedy
two-pointer with backtracking to the last `*` also works in `O(|s| * |p|)` worst case and `O(1)` memory,
and is a classic second answer.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string s, p;
    while (std::cin >> s >> p) std::cout << (s == p ? "true" : "false") << '\n';
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

bool match(const std::string& s, const std::string& p) {
    std::size_t n = s.size(), m = p.size();
    // dp[i][j]: s[0..i) matches p[0..j)
    std::vector<std::vector<char>> dp(n + 1, std::vector<char>(m + 1, 0));
    dp[0][0] = 1;
    for (std::size_t i = 0; i <= n; ++i)
        for (std::size_t j = 1; j <= m; ++j) {
            if (p[j - 1] == '*') {
                bool zero = j >= 2 && dp[i][j - 2];
                bool more = i > 0 && j >= 2 && (p[j - 2] == '.' || p[j - 2] == s[i - 1]) && dp[i - 1][j];
                dp[i][j] = zero || more;
            } else if (i > 0 && (p[j - 1] == '.' || p[j - 1] == s[i - 1])) {
                dp[i][j] = dp[i - 1][j - 1];
            }
        }
    return dp[n][m];
}

int main() {
    std::string s, p;
    while (std::cin >> s >> p) {
        if (s == "-") s.clear();
        if (p == "-") p.clear();
        std::cout << (match(s, p) ? "true" : "false") << '\n';
    }
}
```

```hint
`dp[i][j]` = the first `i` characters of `s` match the first `j` of `p`. A normal character or `.` needs
`dp[i-1][j-1]` and a matching character.
```

```hint
For `x*` at `p[j-2..j)`: either it matches **zero** copies (`dp[i][j-2]`), or `s[i-1]` matches `x` and
the same `x*` also matched the shorter `s` (`dp[i-1][j]`). Note `dp[0][j]` can be true (`a*b*` matches
the empty string), so the `i = 0` row must be computed too.
```

```stdin
aa a
aa a*
ab .*
aab c*a*b
mississippi mis*is*p*.
```

```expected
false
true
true
true
false
```

```stdin
- -
- a*b*.*
- .
ab .*c
aaa a*a
aaa ab*a*c*a
```

```expected
true
true
false
false
true
true
```

```stdin
aaaaaaaaaaaaaaaaaaaaaaaaaaaaab a*a*a*a*a*a*a*a*a*a*c
abcd d*
a .*..a*
bbbba .*a*a
```

```expected hidden
false
false
false
true
```
:::

:::exercise Minimum refueling stops {hard}
A car travels from position `0` to `target`, using one unit of fuel per unit of distance, and starts with
`startFuel`. Stations along the way are at increasing positions, each with some fuel; stopping at a station
takes **all** of its fuel (the tank is unlimited). Return the minimum number of stops to reach `target`,
or `-1`.

**Input:** `target startFuel n`, then `n` lines `position fuel` with strictly increasing positions
`0 < position < target` (`n <= 2 * 10^5`, values `<= 10^9`).

**Output:** the minimum number of stops, or `-1`.

**Example:** target `100`, start `10`, stations `(10,60) (20,30) (30,30) (60,40)` gives `2` (stop at 10,
then at 60).

**Follow-up:** "Each station now charges a price per unit and you may take any amount; minimize cost." The
greedy changes: at each station, buy only enough to reach the next cheaper station (or the target), which
a monotonic stack or a heap of "cheapest fuel seen so far" implements. Also be ready for "what if `n` is
small but positions are huge?": the `O(n^2)` DP `dp[k]` = farthest reach with `k` stops is the other
standard answer and easier to prove.

```cpp starter
#include <iostream>

int main() {
    long long target, fuel;
    int n;
    std::cin >> target >> fuel >> n;
    std::cout << (fuel >= target ? 0 : -1) << '\n';
}
```

```cpp solution
#include <iostream>
#include <queue>
#include <vector>

int main() {
    long long target, fuel;
    int n;
    std::cin >> target >> fuel >> n;
    std::vector<long long> pos(n), gas(n);
    for (int i = 0; i < n; ++i) std::cin >> pos[i] >> gas[i];
    // Drive as far as possible; when stuck, retroactively "stop" at the passed station with the most fuel.
    std::priority_queue<long long> passed;
    long long reach = fuel;
    int stops = 0, i = 0;
    while (reach < target) {
        while (i < n && pos[i] <= reach) passed.push(gas[i++]);
        if (passed.empty()) {
            std::cout << -1 << '\n';
            return 0;
        }
        reach += passed.top();
        passed.pop();
        ++stops;
    }
    std::cout << stops << '\n';
}
```

```hint
Don't decide at each station. Drive until you run out; every station you passed is a stop you **could**
have made. If you must refuel, pretend you stopped at the passed station with the most fuel.
```

```hint
Keep the fuel of all passed, unused stations in a max-heap. Exchange argument: any solution with `k` stops
can be changed to use the `k` largest available amounts without reaching less far.
```

```stdin
100 10 4
10 60
20 30
30 30
60 40
```

```expected
2
```

```stdin
100 1 1
10 100
```

```expected
-1
```

```stdin
1 1 0
```

```expected
0
```

```stdin
1000 299 4
13 21
26 115
100 47
225 99
```

```expected hidden
-1
```

```stdin
100 25 3
25 25
50 25
75 25
```

```expected hidden
3
```
:::

:::exercise Smallest range covering k lists {hard}
You have `k` sorted lists. Find the smallest range `[a, b]` that contains at least one number from each
list. A range is smaller if `b - a` is smaller, or if the widths are equal and `a` is smaller.

**Input:** `k`, then `k` lines, each `m` followed by `m` sorted integers (`m >= 1`, total `<= 2 * 10^5`,
`|values| <= 10^9`).

**Output:** `a b`.

**Example:** lists `[4 10 15 24 26]`, `[0 9 12 20]`, `[5 18 22 30]` give `20 24`.

**Follow-up:** "The lists are streams that are too large for memory." The heap solution already reads each
list strictly in order, so it works unchanged with one cursor per stream and `O(k)` memory. "Now find
the smallest range covering at least `t` of the `k` lists": merge everything into one sorted sequence of
`(value, list)` and use a sliding window with per-list counts.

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
    std::cout << lists[0][0] << ' ' << lists[0][0] << '\n';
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
    using Entry = std::tuple<long long, int, std::size_t>;
    std::priority_queue<Entry, std::vector<Entry>, std::greater<>> heap;
    long long curMax = lists[0][0];
    for (int i = 0; i < k; ++i) {
        heap.push({lists[i][0], i, 0});
        curMax = std::max(curMax, lists[i][0]);
    }
    long long bestA = 0, bestB = 0;
    bool have = false;
    while (true) {
        auto [v, li, idx] = heap.top();
        heap.pop();
        // The window [v, curMax] holds one element of every list.
        if (!have || curMax - v < bestB - bestA || (curMax - v == bestB - bestA && v < bestA)) {
            bestA = v;
            bestB = curMax;
            have = true;
        }
        if (idx + 1 == lists[li].size()) break;   // can't advance the minimum any more
        long long next = lists[li][idx + 1];
        curMax = std::max(curMax, next);
        heap.push({next, li, idx + 1});
    }
    std::cout << bestA << ' ' << bestB << '\n';
}
```

```hint
Keep one pointer per list. The range `[min of pointed values, max of pointed values]` covers all lists.
The only way to possibly shrink it is to advance the pointer at the **minimum**.
```

```hint
A min-heap gives the minimum; track the maximum in a variable (it only grows). Stop when the list holding
the minimum is exhausted.
```

```stdin
3
5 4 10 15 24 26
4 0 9 12 20
4 5 18 22 30
```

```expected
20 24
```

```stdin
3
3 1 2 3
3 1 2 3
3 1 2 3
```

```expected
1 1
```

```stdin
1
3 7 8 9
```

```expected hidden
7 7
```

```stdin
2
3 1 5 9
3 4 8 12
```

```expected hidden
4 5
```

```stdin
3
2 -1000000000 1000000000
1 0
2 -5 5
```

```expected hidden
-1000000000 0
```
:::
