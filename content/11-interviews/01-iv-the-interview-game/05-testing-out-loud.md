---
title: Testing Your Own Code Out Loud
summary: Dry runs with a trace table, the edge-case checklists for arrays, strings, numbers, trees and graphs, sentinel bugs, stress testing against a brute force, and writing checkers for problems with many correct answers.
---

"Done, I think it works" is the weakest sentence you can say in an interview. Interviewers score
**verification** separately, and the strongest signal is a candidate who finds their own bug before the
interviewer points at it. This lesson is a procedure for doing that every time.

## Dry run with a trace table

After writing the code, pick the small example you agreed on and **execute the code, not your intention**.
Write a table of the variables after each iteration, reading each line as it is written. Here is a
two-pointer "is it a palindrome?" on `"abca"` with a planted bug:

```cpp
bool isPalindrome(const std::string& s) {
    int i = 0, j = static_cast<int>(s.size());   // bug: should be s.size() - 1
    while (i < j) {
        if (s[i] != s[j]) return false;
        ++i; --j;
    }
    return true;
}
```

| step | `i` | `j` | `s[i]` | `s[j]` |
| --- | --- | --- | --- | --- |
| 1 | 0 | 4 | `a` | `'\0'` (one past the end!) |

The very first row exposes it: `j` starts outside the string. You only see this if you trace *the code*;
reading the intention ("compare the ends") hides the bug. Say the values out loud as you go; the
interviewer follows along and gives you credit for the process even before you find anything.

## Edge-case checklists

Run through the list that matches the input type. You won't test all of them; name the relevant ones and
test two or three.

**Arrays and numbers**

- empty, one element, two elements
- all equal; already sorted; reverse sorted
- negatives, zeros, the extreme values (`INT_MIN`, `INT_MAX`, 10⁹ times 10⁵ elements: overflow?)
- duplicates of the answer (two equally good answers: which one is expected?)
- the target is at the very first or very last position

**Strings**

- empty string, one character, all the same character
- spaces (leading, trailing, repeated), punctuation, uppercase vs lowercase
- the pattern is longer than the text; the pattern equals the text

**Trees and linked lists**

- null / empty; a single node
- a completely skewed tree (a linked list in disguise: recursion depth!)
- duplicates of the key; the target is the root, or missing

**Graphs and grids**

- one node, no edges; disconnected components
- self-loops, parallel edges, cycles
- a 1×1 grid, a single row, a single column; start equals target; target unreachable

## Sentinel bugs

A **sentinel** is a fake value that means "nothing yet", such as `INT_MIN` for "no maximum yet" or `-1`
for "not found". Sentinels are bugs waiting for an input that contains the sentinel value. Prefer
`std::optional`, a separate boolean, or initializing from the first real element:

```cpp run
#include <climits>
#include <iostream>
#include <optional>
#include <vector>

// Buggy: INT_MIN means both "no value" and the real value INT_MIN.
int maxWithSentinel(const std::vector<int>& v) {
    int best = INT_MIN;
    for (int x : v) if (x > best) best = x;
    return best;   // for {} returns INT_MIN, indistinguishable from {INT_MIN}
}

std::optional<int> maxOrNothing(const std::vector<int>& v) {
    std::optional<int> best;
    for (int x : v) if (!best || x > *best) best = x;
    return best;
}

int main() {
    std::cout << maxWithSentinel({}) << ' ' << maxWithSentinel({INT_MIN}) << '\n';
    auto a = maxOrNothing({});
    auto b = maxOrNothing({INT_MIN});
    std::cout << (a ? "has value" : "empty") << ' ' << (b ? "has value" : "empty") << '\n';
}
```

```output
-2147483648 -2147483648
empty has value
```

## Stress testing

When the interview format allows running code (most OAs, many virtual onsites), the most powerful test is
a **stress test**: generate thousands of small random inputs, run your fast solution and an obviously
correct brute force on each, and stop at the first difference. The **Algorithms** track (module 1) covers
this in depth; in an interview, even mentioning "I'd verify this against the `O(n²)` brute force on random
small arrays" earns credit. The whole thing fits in one program:

```cpp run
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <vector>

std::uint64_t state = 1;
std::uint64_t next() {
    std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
    return z ^ (z >> 31);
}

// Fast: maximum subarray sum (Kadane), but written with a bug: best starts at 0.
long long fast(const std::vector<int>& a) {
    long long best = 0, cur = 0;
    for (int x : a) {
        cur = std::max<long long>(x, cur + x);
        best = std::max(best, cur);
    }
    return best;
}

long long brute(const std::vector<int>& a) {
    long long best = a[0];
    for (std::size_t i = 0; i < a.size(); ++i) {
        long long sum = 0;
        for (std::size_t j = i; j < a.size(); ++j) best = std::max(best, sum += a[j]);
    }
    return best;
}

int main() {
    for (int test = 1; test <= 1000; ++test) {
        std::vector<int> a(next() % 5 + 1);
        for (int& x : a) x = static_cast<int>(next() % 21) - 10;
        if (fast(a) != brute(a)) {
            std::cout << "test " << test << " fails on:";
            for (int x : a) std::cout << ' ' << x;
            std::cout << "\nfast = " << fast(a) << ", brute = " << brute(a) << '\n';
            return 0;
        }
    }
    std::cout << "all tests passed\n";
}
```

```output
test 1 fails on: -3
fast = 0, brute = -3
```

Small inputs (here at most 5 elements with values in `[-10, 10]`) are the point: the failing case is short
enough to trace by hand. The counterexample says it all: an array of only negative numbers.

## Checkers: when many answers are correct

"Return any pair of indices that sums to `t`" has many correct outputs, so a judge can't compare against
one expected answer. It runs a **checker**: a program that reads the input and your output and decides
whether your output is valid. Writing a checker in your head is also how you test such problems in an
interview: instead of "is it equal to what I expected?", ask "does it satisfy every condition of the
problem, and is 'no answer' really impossible?"

:::quiz
Your function finds the first index of the maximum in an array. Which test is the **least** useful to add?

- [ ] An array whose maximum appears twice
- [ ] An array of one element
- [ ] An array whose maximum is the last element
- [x] A second random array of length 1 000 with distinct values

The other three each probe a boundary (ties, minimum size, last position). Another large random array
with distinct values exercises the same path as the first.
:::

:::quiz
A stress test compares your solution against a brute force on 10 000 random inputs and finds no
difference. Which conclusion is justified?

- [ ] The solution is correct
- [x] No bug shows on small random inputs; bugs that need large values (overflow) or special structure may remain
- [ ] The brute force is correct
- [ ] The solution is fast enough

Random small inputs rarely contain `INT_MAX`, very long runs or deep recursion. Add targeted tests for
those, and a timing test at the maximum size.
:::

## Exercises

:::exercise Second largest, carefully {easy}
**Input:** `n` (`0 ≤ n ≤ 10⁵`), then `n` integers, each in the full `int` range `[-2³¹, 2³¹ - 1]`.

**Output:** the second largest **distinct** value, or `none` if there are fewer than two distinct values.

**Examples:** `4` / `3 1 3 2` prints `2`. `3` / `5 5 5` prints `none`.

The starter uses `INT_MIN` as a sentinel. Find the input that breaks it, then fix it.

```cpp starter
#include <climits>
#include <iostream>

int main() {
    int n;
    std::cin >> n;
    int first = INT_MIN, second = INT_MIN;
    for (int i = 0; i < n; ++i) {
        int x;
        std::cin >> x;
        if (x > first) {
            second = first;
            first = x;
        } else if (x > second && x != first) {
            second = x;
        }
    }
    if (second == INT_MIN) std::cout << "none\n";
    else std::cout << second << '\n';
}
```

```cpp solution
#include <iostream>
#include <optional>

int main() {
    int n;
    std::cin >> n;
    std::optional<int> first, second;
    for (int i = 0; i < n; ++i) {
        int x;
        std::cin >> x;
        if (!first || x > *first) {
            second = first;
            first = x;
        } else if (x != *first && (!second || x > *second)) {
            second = x;
        }
    }
    if (second) std::cout << *second << '\n';
    else std::cout << "none\n";
}
```

```hint
Try `2` / `-2147483648 7`. The real second largest is `-2147483648`, which the starter can't tell apart
from "nothing yet".
```

```stdin
4
3 1 3 2
```

```expected
2
```

```stdin
3
5 5 5
```

```expected
none
```

```stdin
2
-2147483648 7
```

```expected hidden
-2147483648
```

```stdin
0
```

```expected hidden
none
```

```stdin
5
2147483647 -2147483648 2147483647 -2147483648 0
```

```expected hidden
0
```
:::

:::exercise Run-length encoding {medium}
The starter passes the example the interviewer gave, and still has two bugs. Find them with the edge-case
checklist, then fix them.

**Input:** several lines, each a (possibly empty) string of lowercase letters.

**Output:** for each line, its run-length encoding: every maximal run of a character `c` repeated `k`
times becomes `c` followed by `k` in decimal (`"aaab"` becomes `"a3b1"`). If the encoding is **not
strictly shorter** than the original, print the original instead. An empty line prints an empty line.

**Example:** `aaaabbbcc` prints `a4b3c2`; `abc` prints `abc` (`a1b1c1` is longer).

```cpp starter
#include <iostream>
#include <string>

std::string encode(const std::string& s) {
    std::string out;
    for (std::size_t i = 1; i < s.size(); ++i) {
        std::size_t start = i - 1;
        while (i < s.size() && s[i] == s[start]) ++i;
        out += s[start];
        out += static_cast<char>('0' + (i - start));
    }
    return out.size() < s.size() ? out : s;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) std::cout << encode(line) << '\n';
}
```

```cpp solution
#include <iostream>
#include <string>

std::string encode(const std::string& s) {
    std::string out;
    std::size_t i = 0;
    while (i < s.size()) {
        std::size_t j = i;
        while (j < s.size() && s[j] == s[i]) ++j;
        out += s[i];
        out += std::to_string(j - i);
        i = j;
    }
    return out.size() < s.size() ? out : s;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) std::cout << encode(line) << '\n';
}
```

```hint
Trace the starter on `"aab"`: after the `while` loop ends a run, the `for` loop's `++i` runs too. What
happens to the last run? Then trace it on twelve `a`s: what character is `'0' + 12`?
```

```stdin
aaaabbbcc
abc
```

```expected
a4b3c2
abc
```

```stdin
aaaaaaaaaaaabb
zzzzy
```

```expected
a12b2
z4y1
```

```stdin
a
aaa

bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbc
aabbccdd
```

```expected hidden
a
a3

b100c1
aabbccdd
```
:::

:::exercise Write the checker {hard}
Write the judge's checker for this problem: *"Given an array `a` of `n` integers and a target `t`, print
two indices `i j` (0-based) with `i < j` and `a[i] + a[j] = t`, or `none` if no such pair exists. Any
valid pair is accepted."*

**Input:** line 1 is `n t` (`1 ≤ n ≤ 10⁵`, `|t| ≤ 2·10⁹`); line 2 has the `n` values (`|a[i]| ≤ 10⁹`);
line 3 is the contestant's output line, **exactly as printed** (it may be empty or garbage).

**Output:** exactly one verdict, checking in this order:

1. `WRONG: malformed answer` unless the line, split on spaces, is exactly one token `none`, or exactly two
   tokens that are each an optional `-` followed by one or more digits.
2. `WRONG: index out of range` if an index is negative or `≥ n` (a token with more than 9 digits is out
   of range).
3. `WRONG: need i < j` if `i ≥ j`.
4. `WRONG: a[i] + a[j] != t` if the sum is wrong.
5. `WRONG: answer is none but a pair exists` if the line is `none` and some valid pair exists.
6. Otherwise `OK`.

**Example:** with `a = 2 7 11 15` and `t = 9`: `0 1` is `OK`, `1 0` is `WRONG: need i < j`, and `none` is
`WRONG: answer is none but a pair exists`.

The "none" check must be `O(n)` or `O(n log n)`: with `n = 10⁵`, checking all pairs is 5·10⁹ steps.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    long long n, t;
    std::cin >> n >> t;
    std::vector<long long> a(n);
    for (auto& x : a) std::cin >> x;
    std::string answer;
    std::getline(std::cin, answer);   // finish line 2
    std::getline(std::cin, answer);   // the contestant's line (may fail: then treat it as empty)
    std::cout << "OK\n";
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <unordered_set>
#include <vector>

bool isInteger(const std::string& tok) {
    std::size_t start = (!tok.empty() && tok[0] == '-') ? 1 : 0;
    if (start == tok.size()) return false;
    for (std::size_t i = start; i < tok.size(); ++i)
        if (tok[i] < '0' || tok[i] > '9') return false;
    return true;
}

// Parses a validated integer token; returns -1 for anything out of [0, n).
long long toIndex(const std::string& tok, long long n) {
    if (tok[0] == '-') return -1;
    if (tok.size() > 9) return -1;
    long long v = std::stoll(tok);
    return v < n ? v : -1;
}

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    long long n, t;
    std::cin >> n >> t;
    std::vector<long long> a(n);
    for (auto& x : a) std::cin >> x;
    std::string line;
    std::getline(std::cin, line);
    if (!std::getline(std::cin, line)) line.clear();
    std::istringstream in(line);
    std::vector<std::string> tokens;
    for (std::string tok; in >> tok;) tokens.push_back(tok);

    if (tokens.size() == 1 && tokens[0] == "none") {
        std::unordered_set<long long> seen;
        for (long long x : a) {
            if (seen.count(t - x)) {
                std::cout << "WRONG: answer is none but a pair exists\n";
                return 0;
            }
            seen.insert(x);
        }
        std::cout << "OK\n";
        return 0;
    }
    if (tokens.size() != 2 || !isInteger(tokens[0]) || !isInteger(tokens[1])) {
        std::cout << "WRONG: malformed answer\n";
        return 0;
    }
    long long i = toIndex(tokens[0], n), j = toIndex(tokens[1], n);
    if (i < 0 || j < 0) std::cout << "WRONG: index out of range\n";
    else if (i >= j) std::cout << "WRONG: need i < j\n";
    else if (a[i] + a[j] != t) std::cout << "WRONG: a[i] + a[j] != t\n";
    else std::cout << "OK\n";
}
```

```hint
Split the line with an `std::istringstream`: that handles repeated and trailing spaces. Validate tokens
character by character before converting; `std::stoi("12abc")` happily returns 12, and `std::stoi` on a
20-digit token throws.
```

```hint
To decide whether *any* pair exists in `O(n)`, scan once with a hash set of values seen so far and look
for `t - x`. Values reach 10⁹ and `t` reaches 2·10⁹, so use `long long`.
```

```stdin
4 9
2 7 11 15
0 1
```

```expected
OK
```

```stdin
4 9
2 7 11 15
1 0
```

```expected
WRONG: need i < j
```

```stdin
4 9
2 7 11 15
none
```

```expected
WRONG: answer is none but a pair exists
```

```stdin
3 6
3 1 4
none
```

```expected hidden
OK
```

```stdin
3 6
3 1 3
  0   2  
```

```expected hidden
OK
```

```stdin
3 6
3 1 3
0 2 1
```

```expected hidden
WRONG: malformed answer
```

```stdin
3 6
3 1 3
0 99999999999999999999
```

```expected hidden
WRONG: index out of range
```

```stdin
3 6
3 1 3
-0 x
```

```expected hidden
WRONG: malformed answer
```

```stdin
2 2000000000
1000000000 1000000000
0 1
```

```expected hidden
OK
```

```stdin
3 -5
-1 -2 -4
1 2
```

```expected hidden
WRONG: a[i] + a[j] != t
```

```stdin
2 3
1 1
```

```expected hidden
WRONG: malformed answer
```
:::
