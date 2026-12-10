---
title: Formats, Scoring and the Framework
summary: The interview formats you will meet (online assessments, phone screens, onsite loops, take-homes, pair programming), what interviewers actually score, and a seven-step framework you can run on any problem.
---

A technical interview is not an exam where the only thing that matters is the final answer. It is a
**structured sample of how you work**, taken under time pressure by someone filling in a rubric. Knowing
what is being sampled, and in which format, changes how you should spend your 45 minutes.

> **Note:** This track is about *interviewing*. The algorithms themselves (why binary search works, how
> Dijkstra is proved correct) are taught in the **Algorithms** track. Here you learn to recognize which
> tool a problem needs, to explain it, to code it in clean C++ and to defend it against follow-up questions.

## The formats

| Format | Typical length | Who evaluates | What decides it |
| --- | --- | --- | --- |
| **Online assessment (OA)** | 60-120 min, 2-4 problems | an automatic judge with hidden tests | correctness on hidden tests, sometimes time taken |
| **Phone / video screen** | 45-60 min, 1-2 problems | one engineer, shared editor | reaching a working, reasonably efficient solution while communicating |
| **Onsite loop** (often virtual) | 4-6 interviews of 45-60 min | several engineers, then a debrief | consistent signal across coding, design and behavioral rounds |
| **Take-home** | hours to days | reviewers reading your repository | code quality, tests, structure, a clear README |
| **Pair programming** | 60-90 min | an engineer working *with* you | collaboration, reading existing code, incremental progress |

**Online assessments** are the most mechanical. A judge runs your program against tests you cannot see,
and each test is a pass or a fail. Many platforms group tests into **subtasks**: you get a subtask's
points only if every test in it passes. That rule is why an OA solution that handles the examples but
crashes on an empty array or overflows on large values can score zero for a whole group. In an OA, the
edge cases *are* the score.

**Phone screens** are a filter: can this person solve a medium problem in a real language while
explaining what they do? Interviewers usually expect a working solution with the optimal or near-optimal
complexity, and they leave time for a follow-up.

**Onsite loops** combine several coding rounds with system design and behavioral interviews. After the
loop, the interviewers meet in a **debrief** (or send written feedback to a hiring committee). Each one
reports a score on a scale like *strong no hire / no hire / hire / strong hire* with evidence. One strong
negative signal often outweighs a weak positive one, which is why consistency matters more than one
brilliant round.

**Take-homes** reward engineering hygiene over cleverness: build instructions that work, tests, error
handling, and honest notes about trade-offs. **Pair programming** rounds often hand you an existing
codebase and a bug or feature; they score how you read code, ask questions and make small verified steps.

## What the rubric scores

Most companies score coding interviews on four axes, with wording that varies:

1. **Problem solving**: did you understand the problem, find an approach, and improve it? Did you need
   many hints?
2. **Coding**: is the code correct, idiomatic and readable? Do you know your language's library?
3. **Communication**: could the interviewer follow your reasoning at every point? Did you ask the right
   questions?
4. **Verification**: did you test your own code, find your own bugs, and state the complexity correctly?

Notice that only one of the four is "got the answer". A candidate who silently types a perfect solution
scores well on coding and poorly on communication; a candidate who explains a clear brute force, improves
it, codes it cleanly and catches an off-by-one during their own dry run often scores higher than one who
jumps to the optimal solution with a bug they never noticed.

:::quiz
An OA problem has three subtasks worth 20, 30 and 50 points. Your solution passes every test except one
test in the third subtask (a test with `n = 1`). What is your score, if subtasks are all-or-nothing?

- [ ] 99, because only one test failed
- [ ] 80, minus a penalty for the failed test
- [x] 50
- [ ] 0, because the solution is not fully correct

The first two subtasks pass completely (20 + 30). The third has a failing test, so it scores nothing. A
single unhandled edge case cost half the points.
:::

## A seven-step framework

You need a procedure you can run on autopilot when you are nervous. This one works for nearly every
coding round:

1. **Clarify.** Restate the problem in your own words. Ask about input sizes, value ranges (negative?
   zero? duplicates? up to 10⁹?), what to return when there is no answer, and whether the input can be
   empty or modified in place.
2. **Examples.** Work through one normal example by hand, then invent an edge case or two. Agree on the
   expected outputs with the interviewer *before* coding.
3. **Brute force.** State the obvious solution and its complexity, even if it is slow. It proves you
   understand the problem and gives you a fallback.
4. **Optimize.** Look for the bottleneck in the brute force: repeated work, a nested scan, a sort that
   could be avoided. Name the pattern (two pointers, hashing, a heap...) and the new complexity. Agree on
   the approach before typing.
5. **Code.** Write clean code with good names, using the standard library. Talk while you write, but
   don't narrate every keystroke.
6. **Test.** Dry-run your code on the small example, then on the edge cases. Read it line by line, as if
   reviewing someone else's code.
7. **Analyze.** State the final time and space complexity and the trade-offs, and invite the follow-up.

### The framework on a real problem

*"Given the price of a stock on each of `n` days, find the maximum profit from buying once and selling
once later. If no profit is possible, return 0."*

**Clarify:** Can prices be equal on consecutive days? (Yes.) Must you buy before you sell? (Yes, and not on
the same day, though same-day gives 0 anyway.) `n` can be 1? (Yes, answer 0.) Prices up to 10⁹, `n` up to
10⁵.

**Examples:** `7 1 5 3 6 4` gives 5 (buy at 1, sell at 6). `7 6 4 3 1` gives 0.

**Brute force:** try every pair `i < j`, keep the best `p[j] - p[i]`. That is `O(n²)` time, `O(1)` space:
about 5·10⁹ steps for `n = 10⁵`, too slow.

**Optimize:** for a fixed selling day `j`, the best buying day is simply the **minimum price before `j`**.
The brute force recomputes that minimum for every `j`; keep it as you go instead. One pass, `O(n)` time,
`O(1)` space.

```cpp run
#include <algorithm>
#include <iostream>
#include <vector>

long long bestProfit(const std::vector<long long>& prices) {
    long long best = 0;
    long long minSoFar = prices.empty() ? 0 : prices[0];
    for (long long p : prices) {
        best = std::max(best, p - minSoFar);   // sell today
        minSoFar = std::min(minSoFar, p);      // or remember today as a cheaper buy
    }
    return best;
}

int main() {
    std::cout << bestProfit({7, 1, 5, 3, 6, 4}) << '\n';
    std::cout << bestProfit({7, 6, 4, 3, 1}) << '\n';
    std::cout << bestProfit({5}) << '\n';
    std::cout << bestProfit({}) << '\n';
}
```

```output
5
0
0
0
```

**Test:** walk through `7 1 5 3 6 4` updating `best` and `minSoFar` aloud; then the decreasing case; then
`n = 1`. Note the order of the two lines in the loop: updating the minimum first would also be correct
here (selling on the buying day yields 0), but say *why* when you reorder steps like that.

**Analyze:** `O(n)` time, `O(1)` extra space. Then expect the follow-up: *"What if you can make at most two
trades?"* or *"unlimited trades?"* Good candidates see that the second one is just summing every positive
day-to-day difference.

> **Tip:** When you are stuck at step 4, ask yourself: *what does the brute force compute repeatedly?*
> Most optimizations remember something (a minimum, a count, a set of seen values) instead of recomputing it.

:::quiz
You have just explained a correct `O(n²)` brute force. The interviewer says "OK, can we do better?" What
is the best next move?

- [ ] Start coding the brute force so you at least have something
- [x] Identify what the brute force recomputes, propose a faster approach with its complexity, and agree on it before coding
- [ ] Ask the interviewer which data structure they have in mind
- [ ] Say that `O(n²)` is usually fast enough in C++

The question is an invitation to optimize. Coding the brute force first is sometimes reasonable, but only
after agreeing on that with the interviewer; asking for the answer costs you problem-solving signal.
:::

## Exercises

:::exercise Grade an online assessment {easy}
An OA is divided into subtask groups. A group earns its points only if **every** test in it passed.

**Input:** an integer `g`, then `g` groups. Each group is a line `NAME POINTS K` followed by a line of `K`
verdicts, each `pass`, `fail` or `tle` (time limit exceeded).

**Output:** one line per group, `NAME: EARNED/POINTS`, then `total: E/T` where `E` is the sum of earned
points and `T` the sum of all points.

**Example:**

```text
2
small 30 2
pass pass
large 70 3
pass tle pass
```

prints

```text
small: 30/30
large: 0/70
total: 30/100
```

```cpp starter
#include <iostream>
#include <string>

int main() {
    int g;
    std::cin >> g;
    // for each group: read NAME POINTS K, then K verdicts
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    int g;
    std::cin >> g;
    long long earned = 0, total = 0;
    for (int i = 0; i < g; ++i) {
        std::string name;
        long long points;
        int k;
        std::cin >> name >> points >> k;
        bool allPass = true;
        for (int t = 0; t < k; ++t) {
            std::string verdict;
            std::cin >> verdict;
            if (verdict != "pass") allPass = false;   // keep reading the rest of the line
        }
        long long got = allPass ? points : 0;
        std::cout << name << ": " << got << '/' << points << '\n';
        earned += got;
        total += points;
    }
    std::cout << "total: " << earned << '/' << total << '\n';
}
```

```hint
Don't `break` out of the verdict loop at the first failure: the remaining verdicts are still on the input
and would be read as the next group's name.
```

```stdin
2
small 30 2
pass pass
large 70 3
pass tle pass
```

```expected
small: 30/30
large: 0/70
total: 30/100
```

```stdin
4
samples 0 2
pass pass
edge 25 4
pass pass pass fail
medium 25 1
pass
huge 50 3
tle tle tle
```

```expected
samples: 0/0
edge: 0/25
medium: 25/25
huge: 0/50
total: 25/100
```

```stdin
1
only 100 5
pass pass pass pass pass
```

```expected hidden
only: 100/100
total: 100/100
```
:::

:::exercise Best single trade {easy}
Implement the stock problem from the lesson.

**Input:** `n` (`1 ≤ n ≤ 10⁵`), then `n` prices (`1 ≤ price ≤ 10⁹`).

**Output:** the maximum profit of buying on one day and selling on a strictly later day, or `0` if no
trade makes a profit.

**Example:** `6` / `7 1 5 3 6 4` prints `5`.

Your solution must be `O(n)`: keep the cheapest price seen so far.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> p(n);
    for (auto& x : p) std::cin >> x;
    long long best = 0;
    // one pass
    std::cout << best << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> p(n);
    for (auto& x : p) std::cin >> x;
    long long best = 0, minSoFar = p[0];
    for (long long x : p) {
        best = std::max(best, x - minSoFar);
        minSoFar = std::min(minSoFar, x);
    }
    std::cout << best << '\n';
}
```

```stdin
6
7 1 5 3 6 4
```

```expected
5
```

```stdin
5
7 6 4 3 1
```

```expected
0
```

```stdin
1
42
```

```expected hidden
0
```

```stdin
4
1000000000 1 999999999 1000000000
```

```expected hidden
999999999
```
:::

:::exercise Majority or none {medium}
Clarifying questions matter: the classic "find the majority element" problem usually *promises* a
majority exists. This version doesn't.

**Input:** `n` (`1 ≤ n ≤ 2·10⁵`), then `n` integers in `[-10⁹, 10⁹]`.

**Output:** the value that occurs **strictly more than `n / 2`** times (that is, `count * 2 > n`), or
`none` if there is no such value.

**Examples:** `5` / `2 2 1 1 2` prints `2`. `4` / `3 3 1 1` prints `none` (exactly half is not a majority).

Use `O(n)` time. For full marks use `O(1)` extra space: the Boyer-Moore voting algorithm finds the only
possible candidate in one pass (keep a candidate and a counter; a matching value increments the counter,
a different value decrements it, and a zero counter adopts the next value), and a second pass checks
whether the candidate really is a majority.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> a(n);
    for (auto& x : a) std::cin >> x;
    std::cout << a[0] << '\n';
}
```

```cpp solution
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> a(n);
    for (auto& x : a) std::cin >> x;
    long long candidate = 0;
    int counter = 0;
    for (long long x : a) {
        if (counter == 0) candidate = x;
        counter += (x == candidate) ? 1 : -1;
    }
    long long count = 0;
    for (long long x : a) count += (x == candidate);
    if (count * 2 > n) std::cout << candidate << '\n';
    else std::cout << "none\n";
}
```

```hint
Boyer-Moore's first pass always produces *some* candidate, even when there is no majority. That is why
the verification pass is required.
```

```stdin
5
2 2 1 1 2
```

```expected
2
```

```stdin
4
3 3 1 1
```

```expected
none
```

```stdin
1
-1000000000
```

```expected hidden
-1000000000
```

```stdin
7
1 2 3 1 2 1 3
```

```expected hidden
none
```

```stdin
7
5 9 5 9 5 9 5
```

```expected hidden
5
```
:::
