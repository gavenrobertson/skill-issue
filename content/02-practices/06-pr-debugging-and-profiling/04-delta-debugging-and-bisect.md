---
title: Minimizing Inputs and Bisecting History
summary: Two binary-search techniques that find bugs mechanically - delta debugging (ddmin) to shrink a failing input to its essence, with tools like C-Reduce and fuzzer minimizers, and git bisect to find the commit that introduced a regression, including bisect run, skip and writing a good bisect script.
---

Two of the most effective debugging techniques require no insight at all, just a test you can run and a bit
of patience (or a script). Both are **binary search**:

- **Delta debugging** searches the *input*: which part of this 40,000-line file is needed to trigger the
  crash?
- **git bisect** searches the *history*: which of these 600 commits broke the test?

## Minimizing a failing input

A fuzzer finds a 12 KB input that crashes your parser. A customer sends a 3 MB CSV that produces a wrong
total. Before you start reading code, **shrink the input** while keeping it failing. A 20-byte input that
crashes is usually enough to see the bug.

By hand, you cut the input in half and check whether either half still fails, then repeat. That breaks down
when the failure needs two pieces that are far apart (say, an opening tag on line 3 and a bad attribute on
line 30,000): neither half fails on its own. **Delta debugging** (Andreas Zeller's `ddmin` algorithm)
handles this by also trying **complements** (everything *except* one chunk) and by increasing the
granularity when nothing can be removed.

### The ddmin algorithm

`test(input)` returns whether the input still fails. The input is a sequence (of characters, tokens or
lines):

```text
ddmin(input):
    n = 2                                   # granularity: number of chunks
    while length(input) >= 2:
        chunk = length(input) / n           # integer division
        reduced = false
        for start = 0, chunk, 2*chunk, ... while start < length(input):
            complement = input without the elements [start, start + chunk)
            if test(complement) fails:
                input = complement          # keep the smaller failing input
                n = max(n - 1, 2)           # and continue at about the same granularity
                reduced = true
                break
        if not reduced:
            if n == length(input): break    # single elements, nothing removable: done
            n = min(2 * n, length(input))   # try smaller chunks
    return input
```

(This is the formulation from Zeller's *The Debugging Book*. Removing one of `n` chunks is the same as
keeping the complement; at `n = 2` the complements are exactly the two halves.)

The result is **1-minimal**: removing any single element makes the test pass. It's not necessarily the
smallest possible failing input, but it's usually tiny, and it needs roughly `O(n log n)` tests in good cases
(more when the failure depends on many scattered elements).

Things that make reducers effective in practice:

- **Choose the granularity.** Lines for source files, tokens for programs, bytes for binary formats.
- **Check the failure is the same one.** A reducer that only checks "it crashes" happily turns your parser
  crash into a different crash, or an input that fails to open. Check the *specific* signature: the
  assertion message, the sanitizer report kind and top frame.
- **Make the test fast**, since it runs hundreds of times.

### Tools

- **C-Reduce** and **cvise** reduce C/C++ source files that crash or miscompile a compiler, with
  C++-aware transformations (removing functions, simplifying expressions). Every serious compiler bug report
  is reduced this way.
- **libFuzzer** minimizes crashing inputs: `./fuzzer -minimize_crash=1 -runs=10000 crash-1a2b3c`.
- Property-based testing frameworks **shrink** failing cases automatically (the "Testing C++" module
  builds one).

## git bisect

"It worked in v2.3, it fails on `main`, and there are 600 commits in between." Testing them one by one
takes all day. Binary search needs about `log2(600)`, roughly 10 tests:

```console
$ git bisect start
$ git bisect bad                    # the current commit (HEAD) is bad
$ git bisect good v2.3.0            # this one was good
Bisecting: 299 revisions left to test after this (roughly 8 steps)
[4c1e9a7d2f...] Merge branch 'feature/csv-import'
$ ./build-and-test.sh               # test the commit git checked out
$ git bisect good                   # or: git bisect bad
Bisecting: 149 revisions left to test after this (roughly 7 steps)
...
3f9e2d1c8b... is the first bad commit
commit 3f9e2d1c8b...
Author: Sam <sam@example.com>
Date:   Tue Nov 4 10:12:44 2026 +0100

    Parse quantities as unsigned
$ git bisect reset                  # back to where you started
```

### Automate it with `git bisect run`

Give git a script and walk away:

```console
$ git bisect start main v2.3.0      # bad first, then good
$ git bisect run ./bisect-test.sh
```

The script's **exit code** tells git what happened:

| Exit code | Meaning |
| --- | --- |
| `0` | good |
| `1`-`127`, except `125` | bad |
| `125` | this commit can't be tested: **skip** it |
| anything else (`128`-`255`, e.g. a crash of the script itself) | abort the bisect |

```bash
#!/bin/sh
# bisect-test.sh: build, then run only the test that shows the regression
cmake --build build -j8 > /dev/null 2>&1 || exit 125   # doesn't build: not this commit's fault, skip it
./build/tests --gtest_filter='Orders.NegativeQuantity'  # gtest exits 0 on pass, 1 on failure
```

Pitfalls:

- A test binary that **crashes** is killed by a signal, and the shell reports `128 + signal` (139 for a
  segfault), which **aborts** the bisect. If a crash means "bad", map it: `./tests || exit 1`.
- If you mark untestable commits as bad (instead of skipping), bisect points at the wrong commit.
- When the bad commit's neighbours are all skipped, git can only say "the first bad commit could be any of
  these". That's why every commit should build and pass the tests ("Professional Workflow": small,
  self-contained commits).
- For something that isn't good/bad, like "slow/fast", rename the terms:
  `git bisect start --term-old=fast --term-new=slow`.
- On a history with merges, `git bisect start --first-parent` only tests the merge commits on `main`.

## Common mistakes

- Reducing with a predicate that's too loose, ending with a different bug.
- Bisecting with a flaky test: one wrong answer sends the search into the wrong half and the result is
  meaningless. Make the test deterministic first (or run it several times inside the script).
- Starting a bisect with the good and bad commits swapped.
- Forgetting `git bisect reset` and continuing to work on a detached HEAD.

:::quiz
How many tests does a bisect over 1,000 candidate commits need, roughly?

- [ ] About 500
- [ ] About 100
- [x] About 10
- [ ] About 3

Each test halves the range: 2^10 = 1024, so about 10 tests (a few more if some commits have to
be skipped).
:::

:::quiz
Your bisect script runs `./tests` as its last command, and on the bad commits the tests segfault. What
happens?

- [ ] Git marks those commits as bad
- [ ] Git skips those commits
- [x] The bisect aborts, because the exit status is 139
- [ ] Nothing: git ignores exit codes above 127

A segfault gives exit status 128 + 11 = 139, outside the range git treats as "bad", so `git bisect run`
stops. End the script with `./tests || exit 1` to turn any failure into "bad".
:::

:::exercise How many bisect steps? {easy}
When git starts bisecting, it prints an estimate like "(roughly 9 steps)". Compute git's estimate.

**Input:** integers `N` (the number of candidate commits), one per line, until the end of input. `N` is
between 1 and 10^9.

**Rule** (from git's `estimate_bisect_steps`): if `N < 3`, the estimate is `0`. Otherwise let `n` be the
largest integer with `2^n <= N`, `e = 2^n` and `x = N - e`. The estimate is `n` if `e < 3 * x`, else `n - 1`.

**Output:** for each `N`: `N commits: roughly S steps`.

```cpp starter
#include <iostream>

int main() {
    long long n;
    while (std::cin >> n) {
        std::cout << n << " commits: roughly 0 steps\n";
    }
}
```

```cpp solution
#include <iostream>

long long estimateSteps(long long all) {
    if (all < 3) return 0;
    long long n = 0;
    while ((2LL << n) <= all) ++n;   // largest n with 2^n <= all
    long long e = 1LL << n;
    long long x = all - e;
    return (e < 3 * x) ? n : n - 1;
}

int main() {
    long long all;
    while (std::cin >> all) std::cout << all << " commits: roughly " << estimateSteps(all) << " steps\n";
}
```

```hint
Find `n` with a loop that doubles: start at `n = 0` and increase it while `2^(n+1) <= N`. Use `long long`
so `3 * x` can't overflow.
```

```stdin
600
1000
2
3
```

```expected
600 commits: roughly 8 steps
1000 commits: roughly 9 steps
2 commits: roughly 0 steps
3 commits: roughly 1 steps
```

```stdin
4
5
6
1024
1365
1366
```

```expected
4 commits: roughly 1 steps
5 commits: roughly 1 steps
6 commits: roughly 2 steps
1024 commits: roughly 9 steps
1365 commits: roughly 9 steps
1366 commits: roughly 10 steps
```

```stdin
1
1000000000
```

```expected hidden
1 commits: roughly 0 steps
1000000000 commits: roughly 29 steps
```
:::

:::exercise Run a bisect {medium}
Simulate `git bisect run` on a linear history.

**Input:** `N` (at least 2), then `N` lines `COMMIT CODE`, oldest first: the commit's name and the exit code
the test script returns on it. The first commit is known **good** and the last known **bad**; neither is
tested. No commit returns `125`.

**Algorithm:** keep `good = 0` and `bad = N - 1` (indices). While `bad - good > 1`: test
`mid = (good + bad) / 2` and print `testing COMMIT: exit CODE -> RESULT`, where `RESULT` is `good` for
exit code 0 (set `good = mid`) and `bad` for exit codes 1 to 127 (set `bad = mid`). Any other exit code
prints `testing COMMIT: exit CODE -> abort` and then `bisect run failed: exit code CODE`, and the program
stops.

**Output** at the end (unless aborted): `COMMIT is the first bad commit` (the commit at index `bad`), then
`tested T commits`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> commits(n);
    std::vector<int> codes(n);
    for (int i = 0; i < n; ++i) std::cin >> commits[i] >> codes[i];
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> commits(n);
    std::vector<int> codes(n);
    for (int i = 0; i < n; ++i) std::cin >> commits[i] >> codes[i];

    int good = 0, bad = n - 1, tested = 0;
    while (bad - good > 1) {
        int mid = (good + bad) / 2;
        int code = codes[mid];
        ++tested;
        std::cout << "testing " << commits[mid] << ": exit " << code << " -> ";
        if (code == 0) {
            std::cout << "good\n";
            good = mid;
        } else if (code >= 1 && code <= 127) {
            std::cout << "bad\n";
            bad = mid;
        } else {
            std::cout << "abort\nbisect run failed: exit code " << code << '\n';
            return 0;
        }
    }
    std::cout << commits[bad] << " is the first bad commit\n";
    std::cout << "tested " << tested << " commits\n";
}
```

```hint
The invariant is: the commit at `good` is good and the commit at `bad` is bad, so the first bad commit is
somewhere in `(good, bad]`. When they are neighbours, it's `bad`.
```

```stdin
8
a1 0
b2 0
c3 0
d4 0
e5 1
f6 1
g7 1
h8 1
```

```expected
testing d4: exit 0 -> good
testing f6: exit 1 -> bad
testing e5: exit 1 -> bad
e5 is the first bad commit
tested 3 commits
```

```stdin
6
v1 0
c1 1
c2 1
c3 2
c4 1
head 1
```

```expected
testing c2: exit 1 -> bad
testing c1: exit 1 -> bad
c1 is the first bad commit
tested 2 commits
```

```stdin
2
good 0
bad 1
```

```expected hidden
bad is the first bad commit
tested 0 commits
```

```stdin
7
r0 0
r1 0
r2 0
r3 139
r4 1
r5 1
r6 1
```

```expected hidden
testing r3: exit 139 -> abort
bisect run failed: exit code 139
```
:::

:::exercise Reduce one element at a time {medium}
Before ddmin, there's the simplest reducer of all: try removing each element in turn, keep every removal
that still fails, and repeat until nothing more can be removed.

The "program under test" fails on a list of integers when **its sum is at least `T` and it contains at least
one negative number**.

**Input:** `T` on the first line, then the failing list (at least one integer, guaranteed to fail) on the
second line.

**Algorithm:**

```text
repeat
    removed_any = false
    i = 0
    while i < length(list):
        candidate = list without element i
        tests = tests + 1
        if candidate fails: list = candidate, removed_any = true     (i stays the same)
        else: i = i + 1
until not removed_any
```

**Output:** `minimized: ` followed by the remaining numbers separated by spaces, then `tests: N`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    long long target;
    std::cin >> target;
    std::vector<long long> list;
    long long x;
    while (std::cin >> x) list.push_back(x);
}
```

```cpp solution
#include <iostream>
#include <numeric>
#include <vector>

bool fails(const std::vector<long long>& v, long long target) {
    bool hasNegative = false;
    for (long long x : v)
        if (x < 0) hasNegative = true;
    return hasNegative && std::accumulate(v.begin(), v.end(), 0LL) >= target;
}

int main() {
    long long target;
    std::cin >> target;
    std::vector<long long> list;
    long long x;
    while (std::cin >> x) list.push_back(x);

    long long tests = 0;
    bool removedAny = true;
    while (removedAny) {
        removedAny = false;
        std::size_t i = 0;
        while (i < list.size()) {
            std::vector<long long> candidate = list;
            candidate.erase(candidate.begin() + static_cast<std::ptrdiff_t>(i));
            ++tests;
            if (fails(candidate, target)) {
                list = candidate;
                removedAny = true;
            } else {
                ++i;
            }
        }
    }
    std::cout << "minimized:";
    for (long long v : list) std::cout << ' ' << v;
    std::cout << "\ntests: " << tests << '\n';
}
```

```hint
Follow the pseudo-code literally: build the candidate as a copy without element `i`, count the test, and
only advance `i` when the removal had to be undone.
```

```hint
Why repeat the pass? Removing a negative number raises the sum, which can make it possible to remove a
positive number that had to stay earlier in the same pass.
```

```stdin
10
4 -1 8 3 -2 5
```

```expected
minimized: 8 -2 5
tests: 9
```

```stdin
0
-5 10 -3 1
```

```expected
minimized: 10 -3
tests: 6
```

```stdin
5
-1 6
```

```expected hidden
minimized: -1 6
tests: 2
```

```stdin
3
1 1 -1 1 1 1 -1 2
```

```expected hidden
minimized: 1 1 -1 2
tests: 12
```
:::
