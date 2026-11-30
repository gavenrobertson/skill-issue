---
title: A Debugging Method
summary: Debugging as a repeatable process instead of guesswork - reproduce, minimize, hypothesize, verify, fix the root cause and lock it in with a regression test - plus the habits that make it fast, how to print-debug properly, and why some bugs vanish when you look at them.
---

Beginners debug by staring at the code and changing things until the symptom goes away. Professionals
follow a **method**. It feels slower for the first five minutes and is much faster for anything that takes
longer than that, which is most real bugs. The method is the scientific method applied to a program:

1. **Reproduce** the failure reliably.
2. **Minimize** the input and the code involved.
3. **Hypothesize** a cause that explains *all* the evidence.
4. **Verify** the hypothesis with an experiment that could prove it wrong.
5. **Fix** the root cause, and **lock it in** with a regression test.

## 1. Reproduce

You can't fix what you can't make happen. Get a **command** that shows the bug, ideally automatically:

```console
$ ./invoice --input bug-1234.csv | diff - expected.txt     # exit status tells you pass/fail
```

Write down everything that might matter: input, flags, build type (Debug/Release), compiler version,
environment variables, time zone, locale, number of threads, machine. If the bug only shows up sometimes,
that's information: **intermittent** failures usually mean uninitialized memory, a data race, undefined
behavior that depends on optimization, timing, or dependence on the outside world (clock, network, file
system order, hash seeds). Run it in a loop to measure how often it fails:

```console
$ for i in $(seq 100); do ./tests --gtest_filter=Cache.* > /dev/null || echo "fail $i"; done | wc -l
7
```

and turn on the tools that make it deterministic: ASan/UBSan for memory and UB, TSan for races (previous
module).

## 2. Minimize

A 50,000-line input and a 200-file program are too big to think about. Shrink both while the bug still
reproduces:

- Cut the input in half; keep the half that still fails. Repeat. (Lesson 4 automates this as **delta
  debugging**.)
- Stub out parts of the program, or copy the failing function into a small test.
- If it worked last week, find the commit that broke it with **git bisect** (lesson 4).

A minimal reproduction often makes the cause obvious, and it's the first thing to attach to a bug report.

## 3. Hypothesize

Read the evidence first: the **full** error message, the stack trace, the sanitizer report, the log lines
just before the failure. Then form a specific, testable hypothesis:

- Bad: "something is wrong with the parser".
- Good: "the parser drops the last field when the line doesn't end with a newline".

Question your assumptions explicitly. "This function is never called with an empty vector", "this value
can't be negative", "this config file is the one being read": each is a hypothesis too. Check the cheap
ones first. And ask **what changed**: new input, new compiler, new dependency version, new machine.

## 4. Verify

Design an experiment whose outcome you can predict *before* running it, and that would **disprove** the
hypothesis if it's wrong: feed a line with and without a trailing newline; add an `assert` that the
assumption holds; set a breakpoint and inspect the value; add a log line. Change **one thing at a time**,
or you won't know which change mattered.

If the experiment refutes the hypothesis, good: you learned something. Go back to step 3. Keep short notes
of what you tried; after two hours nobody remembers which hypotheses were already ruled out.

## 5. Fix and lock in

Fix the **cause**, not the symptom. If a function crashes on an empty vector, the fix might be in the
function (handle empty input) or in the caller (it should never pass an empty vector), but wrapping the
call in `try`/`catch (...)` is neither. Then:

- Add a **regression test** that fails without the fix and passes with it. Run it **before** applying the
  fix to see it fail; a test that never failed proves nothing.
- Ask whether the same mistake exists elsewhere (search for the pattern).
- Ask how it could have been caught earlier: a warning flag, a sanitizer in CI, a type that makes the
  mistake impossible.

## Print debugging, done properly

Printing values is a legitimate experiment, not a confession. Do it well:

```cpp
// Use std::cerr: it's unbuffered, so the line appears even if the program crashes right after.
std::cerr << "[debug] parse_line: fields=" << fields.size() << " line='" << line << "'\n";
```

- Print to `std::cerr`, not `std::cout` (which is buffered and mixed with real output).
- Quote strings (`'...'`) so leading/trailing spaces and empty strings are visible.
- Print *at the boundaries*: inputs and outputs of the suspect function.
- Remove the prints afterwards (or turn the useful ones into real logging, lesson 3).

When you need to inspect many values or step through logic, a **debugger** is faster (lesson 2).

## Heisenbugs

A **heisenbug** disappears when you try to observe it: adding a print or building in Debug makes it go
away. That's almost always **undefined behavior** (an uninitialized variable, out-of-bounds access, use
after free) or a **race**. Adding code changes the memory layout or the timing, not the bug. Don't celebrate
when the symptom vanishes; run the sanitizers.

## Rubber ducking

Explaining the problem, line by line, to someone else (or to a rubber duck on your desk) forces you to state
every assumption, and the wrong one often jumps out mid-sentence. Writing the bug report for a colleague
works the same way: half the time you find the bug while writing it.

## Common mistakes

- Changing code before reproducing the bug ("I think I know what it is").
- Changing several things at once, then not knowing which one fixed it, or what else broke.
- Stopping when the symptom disappears, without understanding why.
- Ignoring the first error message and reading the last one (later errors are often consequences).
- No regression test, so the same bug comes back six months later.

:::quiz
A test fails about 1 run in 20, only in the Release build, and never under the debugger. What should you
try first?

- [ ] Add `std::cout` prints until it stops failing
- [x] Run the test in a loop under AddressSanitizer/UBSan (and ThreadSanitizer if it's multithreaded)
- [ ] Mark the test as flaky and rerun it in CI
- [ ] Rewrite the function under test

Intermittent, optimization-dependent failures that vanish when observed are the signature of undefined
behavior or a data race. Sanitizers turn those into deterministic reports with a line number.
:::

:::quiz
You found and fixed a bug. In what order should you work with the regression test?

- [ ] Fix the bug, then write a test and check that it passes
- [x] Write the test, watch it fail on the unfixed code, apply the fix, watch it pass
- [ ] Skip the test: the fix is obviously correct

A test that has never failed might not test anything (wrong input, wrong assertion, not even run). Seeing it
fail first proves it detects the bug.
:::

:::exercise Fix the statistics {easy}
This program has three bugs. Reproduce each with a small input, then fix them.

**Input:** integers separated by whitespace, until the end of input (possibly none).

**Output:** if there are no numbers, the single line `no data`. Otherwise four lines:

```text
count: N
min: SMALLEST
max: LARGEST
mean: MEAN
```

with the mean printed with exactly two decimals. The values fit in an `int`, and there are at most 1000 of
them.

```cpp starter
#include <algorithm>
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::vector<int> values;
    int x;
    while (std::cin >> x) values.push_back(x);

    if (values.empty()) {
        std::cout << "count: 0\n";
        return 0;
    }
    int smallest = 0, largest = 0;
    long long sum = 0;
    for (int v : values) {
        smallest = std::min(smallest, v);
        largest = std::max(largest, v);
        sum += v;
    }
    long long count = static_cast<long long>(values.size());
    std::cout << "count: " << count << '\n';
    std::cout << "min: " << smallest << '\n';
    std::cout << "max: " << largest << '\n';
    std::cout << "mean: " << std::fixed << std::setprecision(2) << sum / count << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::vector<int> values;
    int x;
    while (std::cin >> x) values.push_back(x);

    if (values.empty()) {
        std::cout << "no data\n";
        return 0;
    }
    int smallest = values.front(), largest = values.front();
    long long sum = 0;
    for (int v : values) {
        smallest = std::min(smallest, v);
        largest = std::max(largest, v);
        sum += v;
    }
    long long count = static_cast<long long>(values.size());
    std::cout << "count: " << count << '\n';
    std::cout << "min: " << smallest << '\n';
    std::cout << "max: " << largest << '\n';
    std::cout << "mean: " << std::fixed << std::setprecision(2) << static_cast<double>(sum) / count << '\n';
}
```

```hint
Try `3 5 7`: what does `min` print, and why? Then try all-negative numbers for `max`.
```

```hint
`sum / count` with two integers is integer division: `7 / 2` is `3`, not `3.5`. Convert one side to
`double` first.
```

```stdin
3 5 7
```

```expected
count: 3
min: 3
max: 7
mean: 5.00
```

```stdin
-4 -2 -9
```

```expected
count: 3
min: -9
max: -2
mean: -5.00
```

```stdin
```

```expected hidden
no data
```

```stdin
7 8
```

```expected hidden
count: 2
min: 7
max: 8
mean: 7.50
```
:::

:::exercise The missing last word {medium}
A word-frequency tool gives wrong counts for some inputs. Find inputs that reproduce the problems, then fix
the program.

**Input:** arbitrary text until the end of input.

**Output:** words are maximal runs of ASCII letters (`A`-`Z`, `a`-`z`) and are compared case-insensitively
(print them in lowercase). Print the three most frequent words as `WORD COUNT`, most frequent first, ties
broken alphabetically; print fewer lines if there are fewer distinct words, or `no words` if there are none.

```cpp starter
#include <algorithm>
#include <cctype>
#include <iostream>
#include <iterator>
#include <map>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::string text((std::istreambuf_iterator<char>(std::cin)), std::istreambuf_iterator<char>());
    std::map<std::string, int> counts;
    std::string word;
    for (char c : text) {
        if (std::isalpha(static_cast<unsigned char>(c))) {
            word += c;
        } else if (!word.empty()) {
            ++counts[word];
            word.clear();
        }
    }
    std::vector<std::pair<std::string, int>> sorted(counts.begin(), counts.end());
    std::sort(sorted.begin(), sorted.end(), [](const auto& a, const auto& b) { return a.second > b.second; });
    if (sorted.empty()) std::cout << "no words\n";
    for (std::size_t i = 0; i < sorted.size() && i < 3; ++i)
        std::cout << sorted[i].first << ' ' << sorted[i].second << '\n';
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <iterator>
#include <map>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::string text((std::istreambuf_iterator<char>(std::cin)), std::istreambuf_iterator<char>());
    std::map<std::string, int> counts;
    std::string word;
    auto flush = [&] {
        if (!word.empty()) ++counts[word];
        word.clear();
    };
    for (char c : text) {
        if (std::isalpha(static_cast<unsigned char>(c))) word += static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        else flush();
    }
    flush();    // the text may end in the middle of a word
    std::vector<std::pair<std::string, int>> sorted(counts.begin(), counts.end());
    std::stable_sort(sorted.begin(), sorted.end(), [](const auto& a, const auto& b) { return a.second > b.second; });
    if (sorted.empty()) std::cout << "no words\n";
    for (std::size_t i = 0; i < sorted.size() && i < 3; ++i)
        std::cout << sorted[i].first << ' ' << sorted[i].second << '\n';
}
```

```hint
Minimize: does `a b` count `b`? Does `a b ` (with a trailing space)? The difference tells you exactly which
code path is missing.
```

```hint
There are three separate problems: the last word, upper/lower case, and the tie order. `std::sort` is not
stable: equal counts can come out in any order, even though the map gave them to you alphabetically.
```

```stdin
the cat and The dog and THE end
```

```expected
the 3
and 2
cat 1
```

```stdin
b a c b a c d d e
```

```expected
a 2
b 2
c 2
```

```stdin
123 ... !!!
```

```expected hidden
no words
```

```stdin
Zebra zebra apple-pie APPLE
pie
```

```expected hidden
apple 2
pie 2
zebra 2
```
:::

:::exercise Debug the binary search {medium}
A hand-written lower bound gives wrong answers. Find failing inputs, form a hypothesis, and fix it (or
replace it with `std::lower_bound`).

**Input:** `N`, then `N` integers in non-decreasing order, then queries (integers) until the end of input.

**Output:** for each query `q`, the index (0-based) of the **first** element that is `>= q`, or `none` if
every element is smaller than `q`.

```cpp starter
#include <iostream>
#include <vector>

int firstAtLeast(const std::vector<int>& a, int q) {
    int lo = 0, hi = static_cast<int>(a.size()) - 1;
    while (lo < hi) {
        int mid = (lo + hi) / 2;
        if (a[mid] <= q) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int& x : a) std::cin >> x;
    int q;
    while (std::cin >> q) {
        int i = firstAtLeast(a, q);
        if (i == n) std::cout << "none\n";
        else std::cout << i << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <vector>

// Invariant: every index < lo holds a value < q; every index >= hi holds a value >= q.
int firstAtLeast(const std::vector<int>& a, int q) {
    int lo = 0, hi = static_cast<int>(a.size());
    while (lo < hi) {
        int mid = lo + (hi - lo) / 2;
        if (a[mid] < q) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

int main() {
    int n;
    std::cin >> n;
    std::vector<int> a(n);
    for (int& x : a) std::cin >> x;
    int q;
    while (std::cin >> q) {
        int i = firstAtLeast(a, q);
        if (i == n) std::cout << "none\n";
        else std::cout << i << '\n';
    }
}
```

```hint
Try a query equal to an element, and a query larger than every element. Write down what `lo` and `hi` are
at each step for `a = {1, 3, 5}`, `q = 3`.
```

```hint
State the invariant: "everything before `lo` is `< q`, everything from `hi` on is `>= q`". Then `hi` must
start at `size()` (the "none" answer is a valid result), and the comparison must be `a[mid] < q`.
```

```stdin
5
1 3 3 5 9
3
4
1
0
```

```expected
1
3
0
0
```

```stdin
3
2 4 6
7
6
5
```

```expected
none
2
2
```

```stdin
0
5
```

```expected hidden
none
```

```stdin
6
1 1 1 2 2 2
1
2
3
```

```expected hidden
0
3
none
```
:::
