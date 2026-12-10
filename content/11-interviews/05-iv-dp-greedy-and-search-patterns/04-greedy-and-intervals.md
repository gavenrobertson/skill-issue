---
title: Greedy Choices and Interval Problems
summary: When a greedy algorithm is correct and how to justify it in two sentences with an exchange argument, plus the interval family interviewers love - merge, insert, meeting rooms and minimum removals - and the sort key each one needs.
---

A greedy algorithm makes one locally best choice at each step and never reconsiders it. It is usually
shorter and faster than a DP, and it is usually **wrong** unless you can say why it is right. Interviewers
know this, so the moment you propose a greedy you should expect: "how do you know that's optimal?"

## Justifying a greedy: the exchange argument

The standard proof fits in a few sentences, and you should say it out loud:

1. Take **any optimal solution** `O`.
2. If it doesn't make the greedy's first choice `g`, show you can **exchange** its first choice for `g`
   without making it worse (and keeping it valid).
3. Now `O` agrees with greedy on the first choice; repeat on the remaining subproblem.

Example, "maximum number of non-overlapping meetings": greedy sorts by **end time** and takes every
meeting that starts after the last one taken ended. Exchange: the optimal schedule's first meeting ends no
earlier than the greedy's first meeting `g` (which ends earliest of all). Replace it with `g`; `g` ends
sooner, so nothing that followed now conflicts. Same count, now starting with `g`.

The same sentence pattern fails for "sort by start time" or "sort by shortest duration", and a single
counterexample is how you show it. A short meeting `[5, 6]` can block both `[1, 5.5]` and `[5.5, 10]`:
"shortest first" picks 1 meeting where 2 were possible.

> **Tip:** If you can't find the exchange in a minute or two, try a small counterexample to the greedy. If
> you find one, say so and switch to DP. Interviewers reward that more than a confident wrong greedy.

## The interval family

Almost every interval problem starts with **sorting**, and the choice of sort key is the whole trick:

| Problem | Sort by | Then |
| --- | --- | --- |
| merge overlapping intervals | start | extend the last merged interval while the next start `<=` its end |
| insert into sorted, disjoint intervals | (already sorted) | copy those ending before, merge the overlapping ones, copy the rest |
| max non-overlapping / min removals | **end** | take an interval if it starts at or after the last taken end |
| min meeting rooms | start (plus a min-heap of end times), or a sweep over events | rooms = max number simultaneously open |
| min arrows to burst balloons | end | one arrow at the end of each chosen interval |

Meeting rooms II is the one asked most. Two standard solutions, both `O(n log n)`:

```cpp run
#include <algorithm>
#include <functional>
#include <iostream>
#include <queue>
#include <utility>
#include <vector>

int roomsWithHeap(std::vector<std::pair<int, int>> m) {
    std::sort(m.begin(), m.end());                                   // by start
    std::priority_queue<int, std::vector<int>, std::greater<>> ends; // end times of rooms in use
    for (auto [s, e] : m) {
        if (!ends.empty() && ends.top() <= s) ends.pop();            // reuse the room that frees first
        ends.push(e);
    }
    return static_cast<int>(ends.size());
}

int roomsWithSweep(const std::vector<std::pair<int, int>>& m) {
    std::vector<std::pair<int, int>> events;                         // (time, +1 start / -1 end)
    for (auto [s, e] : m) {
        events.push_back({s, +1});
        events.push_back({e, -1});
    }
    std::sort(events.begin(), events.end());                         // at equal times, -1 sorts first
    int open = 0, best = 0;
    for (auto [t, d] : events) best = std::max(best, open += d);
    return best;
}

int main() {
    std::vector<std::pair<int, int>> meetings{{0, 30}, {5, 10}, {15, 20}, {10, 15}, {25, 35}};
    std::cout << roomsWithHeap(meetings) << ' ' << roomsWithSweep(meetings) << '\n';
}
```

```output
2 2
```

Note the tie rule, which interviewers check: a meeting ending at 10 and one starting at 10 can share a
room, so ends must be processed **before** starts at the same time. With `pair<int,int>` and `-1` for
ends, the default sort does that for free; say so.

## Other greedy classics worth knowing

- **Jump game** (can you reach the end?): track the farthest reachable index; if `i` ever exceeds it, no.
- **Jump game II** (fewest jumps): BFS by levels without a queue: the current jump covers `[lo, hi]`,
  the next covers up to the farthest index reachable from it.
- **Gas station**: if total gas `>=` total cost, a start exists, and it is the index right after the last
  point where the running tank went negative.
- **Task scheduler with cooldown**: the most frequent task dictates the frame; count the idle slots it
  forces.

Each has a two-sentence justification, and an interviewer will ask for it.

:::quiz
You must remove the minimum number of intervals so that the rest don't overlap. Which greedy is correct?

- [ ] Sort by start; drop the interval that starts later when two overlap
- [x] Sort by end; keep an interval if it starts at or after the last kept end, otherwise remove it
- [ ] Sort by length; keep the shortest intervals first
- [ ] Remove the interval that overlaps the most others, repeatedly

Minimum removals = `n` minus the maximum non-overlapping set, and the earliest-end greedy is optimal by
the exchange argument. Shortest-first fails on `[1,6] [5,7] [6,10]`.
:::

:::quiz
In the event sweep for meeting rooms, events are `(time, +1)` for starts and `(time, -1)` for ends,
sorted as pairs. Meetings `[1, 5]` and `[5, 8]`. What does the sweep report?

- [x] 1 room
- [ ] 2 rooms
- [ ] It depends on the input order

`(5, -1)` sorts before `(5, +1)`, so the first meeting closes before the second opens. Encoding starts as
`-1` and ends as `+1` would report 2.
:::

:::exercise Merge intervals {easy}
Merge all overlapping intervals and print the result sorted by start. Intervals that only **touch**
(`[1,4]` and `[4,5]`) also merge.

**Input:** `n`, then `n` pairs `start end` (`start <= end`, `n <= 10^5`, values fit in `int`).

**Output:** one merged interval per line, `start end`.

```cpp starter
#include <iostream>

int main() {
    int n;
    std::cin >> n;
    for (int i = 0; i < n; ++i) {
        int s, e;
        std::cin >> s >> e;
        std::cout << s << ' ' << e << '\n';
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <utility>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::pair<int, int>> v(n);
    for (auto& [s, e] : v) std::cin >> s >> e;
    std::sort(v.begin(), v.end());
    std::vector<std::pair<int, int>> out;
    for (auto [s, e] : v) {
        if (!out.empty() && s <= out.back().second) out.back().second = std::max(out.back().second, e);
        else out.push_back({s, e});
    }
    for (auto [s, e] : out) std::cout << s << ' ' << e << '\n';
}
```

```hint
Sort by start. Then each interval either overlaps the last merged one (`start <= last.end`) and extends
it with `max`, or starts a new one.
```

```stdin
4
1 3
8 10
2 6
15 18
```

```expected
1 6
8 10
15 18
```

```stdin
5
1 4
4 5
-3 -1
2 3
6 6
```

```expected hidden
-3 -1
1 5
6 6
```
:::

:::exercise Gas station {medium}
Stations `0..n-1` are on a circular route. Station `i` gives `gas_i` units, and driving from `i` to
`i+1` (mod `n`) costs `cost_i`. You start with an empty tank. Find the starting station from which you can
complete the circle once, or `-1`. If several stations work, print the smallest index.

**Input:** `n`, then `n` gas values, then `n` costs (`n <= 2 * 10^5`, values `<= 10^4`).

**Output:** the station index or `-1`. Must run in `O(n)`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> gas(n), cost(n);
    for (auto& x : gas) std::cin >> x;
    for (auto& x : cost) std::cin >> x;
    std::cout << 0 << '\n';
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> gas(n), cost(n);
    for (auto& x : gas) std::cin >> x;
    for (auto& x : cost) std::cin >> x;
    long long total = 0;
    for (int i = 0; i < n; ++i) total += gas[i] - cost[i];
    if (total < 0) {
        std::cout << -1 << '\n';
        return 0;
    }
    // The unique answer of the one-pass greedy is the start after the last failure. If it is not 0,
    // smaller indices all fail, so it is also the smallest valid start. When it is 0, 0 is valid and smallest.
    long long tank = 0;
    int start = 0;
    for (int i = 0; i < n; ++i) {
        tank += gas[i] - cost[i];
        if (tank < 0) {
            tank = 0;
            start = i + 1;
        }
    }
    std::cout << start << '\n';
}
```

```hint
If the total of `gas - cost` is negative, no start works. Otherwise one does.
```

```hint
Drive from a candidate start; if the tank goes negative at station `i`, then **no** station between the
start and `i` can work either (each would arrive at `i` with less fuel), so the next candidate is `i + 1`.
```

```stdin
5
1 2 3 4 5
3 4 5 1 2
```

```expected
3
```

```stdin
3
2 3 4
3 4 3
```

```expected
-1
```

```stdin
4
1 1 1 1
1 1 1 1
```

```expected hidden
0
```

```stdin
4
0 0 5 0
1 1 1 1
```

```expected hidden
2
```
:::

:::exercise Jump game II {medium}
`a_i` is the maximum jump length from index `i`. Starting at index 0, return the minimum number of jumps to
reach index `n-1`, or `-1` if it can't be reached.

**Input:** `n`, then `n` non-negative integers (`1 <= n <= 2 * 10^5`).

**Output:** the jump count or `-1`. Must run in `O(n)`.

**Example:** `2 3 1 1 4` needs `2` jumps (0 to 1, then 1 to 4).

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (auto& x : a) std::cin >> x;
    std::cout << n - 1 << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> a(n);
    for (auto& x : a) std::cin >> x;
    long long jumps = 0, curEnd = 0, farthest = 0;   // curEnd: last index reachable with `jumps` jumps
    for (int i = 0; i < n - 1; ++i) {
        if (i > farthest) break;                     // stuck
        farthest = std::max(farthest, i + a[i]);
        if (i == curEnd) {                           // must jump again to go further
            ++jumps;
            curEnd = farthest;
            if (curEnd >= n - 1) break;
        }
    }
    std::cout << (n == 1 ? 0 : farthest >= n - 1 ? jumps : -1) << '\n';
}
```

```hint
Think BFS by levels: with `j` jumps you can reach a contiguous range `[lo, hi]`. With `j + 1` jumps you
reach up to `max(i + a[i])` over that range. Count levels until `hi >= n - 1`.
```

```hint
A zero you can't jump past makes `i > farthest` at some point: then the answer is `-1`. With `n == 1`
you are already there: `0` jumps.
```

```stdin
5
2 3 1 1 4
```

```expected
2
```

```stdin
5
3 2 1 0 4
```

```expected
-1
```

```stdin
1
0
```

```expected hidden
0
```

```stdin
7
1 1 1 1 1 1 1
```

```expected hidden
6
```
:::

:::exercise Task scheduler with cooldown {medium}
A CPU runs tasks labelled `A`-`Z`, one per time unit. Two runs of the **same** task must be at least
`n` units apart (`n` other slots in between, which may be idle). Return the minimum total time, and the
number of idle slots.

**Input:** test cases, one per line: a string of task letters, then `n` (`0 <= n <= 100`, string length
`<= 10^5`).

**Output:** `time T, idle I` per line.

**Example:** `AAABBB 2` gives `time 8, idle 2`: `A B _ A B _ A B`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string tasks;
    int n;
    while (std::cin >> tasks >> n) std::cout << "time " << tasks.size() << ", idle 0\n";
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <iostream>
#include <string>

int main() {
    std::string tasks;
    long long n;
    while (std::cin >> tasks >> n) {
        std::array<long long, 26> cnt{};
        for (char c : tasks) ++cnt[c - 'A'];
        long long maxCount = *std::max_element(cnt.begin(), cnt.end());
        long long tied = std::count(cnt.begin(), cnt.end(), maxCount);
        long long frame = (maxCount - 1) * (n + 1) + tied;   // forced by the most frequent tasks
        long long total = std::max(frame, static_cast<long long>(tasks.size()));
        std::cout << "time " << total << ", idle " << total - static_cast<long long>(tasks.size()) << '\n';
    }
}
```

```hint
The most frequent task (count `m`) needs `m - 1` gaps of length `n` between its runs: a frame of
`(m - 1) * (n + 1)` slots plus one final slot per task that ties for the maximum count.
```

```hint
Other tasks fill the gaps. If there are more tasks than the frame has slots, no idle time is needed at
all and the answer is just the number of tasks.
```

```stdin
AAABBB 2
AAABBB 0
```

```expected
time 8, idle 2
time 6, idle 0
```

```stdin
AAAAAABCDEFG 2
ABCDE 4
```

```expected
time 16, idle 4
time 5, idle 0
```

```stdin
A 50
AAABBBCCCDD 2
```

```expected hidden
time 1, idle 0
time 11, idle 0
```
:::
