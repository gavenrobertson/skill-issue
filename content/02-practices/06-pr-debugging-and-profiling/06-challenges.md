---
title: "Debugging and Profiling: Challenges"
summary: Hard problems that build debugging and profiling tools - a ddmin test-case minimizer, git bisect with skipped commits, a text flame graph with pruning, crash-report bucketing by stack signature, and a profile diff that flags regressions.
---

These problems turn the techniques of this module into tools. Each specification is exact, because tools
are only useful when their output is predictable: follow the algorithms literally (including the order in
which candidates are tried), and pay attention to ties and empty cases. Hidden tests cover them.

## Warm-up: predict the output

:::quiz
ddmin (as given in lesson 4) runs on the input `a b c d` with a test that fails whenever the input contains
both `b` and `d`. Which candidate does it test **first**, and does that candidate fail?

- [ ] `a b`, fails
- [x] `c d` (the complement of the first half), passes
- [ ] `b d`, fails
- [ ] `a b c`, passes

At `n = 2` the chunk size is 2, and the first complement removes `[0, 2)`, leaving `c d`, which lacks `b`
and passes. The next complement removes `[2, 4)`, leaving `a b`, which also passes; then the granularity
doubles to 4 and single elements are removed one at a time: `b c d` fails, and so on, ending at `b d`.
:::

:::quiz
A bisect script exits with `125` on commits that don't compile. Between the last good commit and the first
bad one, every commit was skipped. What does git report?

- [ ] The first skipped commit as the first bad commit
- [ ] The bad commit as the first bad commit
- [x] That the first bad commit could be any of the skipped commits or the bad one
- [ ] An error, and the bisect is reset

Git can't decide between commits it couldn't test, so it lists all candidates: "There are only 'skip'ped
commits left to test. The first bad commit could be any of: ..."
:::

## Problems

:::exercise Delta debugging minimizer {hard}
Implement ddmin and use it to minimize a failing input against a configurable test.

**Input:** the first line describes when the test **fails**:

| First line | The test fails when the input... |
| --- | --- |
| `subsequence T1 T2 ... Tk` | contains `T1`, `T2`, ..., `Tk` in this order (not necessarily adjacent) |
| `count TOKEN K` | contains `TOKEN` at least `K` times |
| `all T1 T2 ... Tk` | contains every `Ti` at least once (in any order) |

The second line is the failing input: one or more tokens separated by spaces. It is guaranteed to fail.

**Algorithm** (exactly this; the number of tests depends on it):

```text
n = 2
while length(input) >= 2:
    chunk = length(input) / n                   (integer division)
    reduced = false
    start = 0
    while start < length(input):
        complement = input without the elements at positions start .. start + chunk - 1
        tests = tests + 1
        if complement fails:
            input = complement
            n = max(n - 1, 2)
            reduced = true
            stop this inner loop
        start = start + chunk
    if not reduced:
        if n == length(input): stop
        n = min(2 * n, length(input))
```

(Removing positions beyond the end of the input simply removes fewer elements.)

**Output:** `minimized: ` followed by the remaining tokens separated by spaces, then `tests: N`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string predicate, input;
    std::getline(std::cin, predicate);
    std::getline(std::cin, input);
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

using Tokens = std::vector<std::string>;

Tokens split(const std::string& s) {
    std::istringstream in(s);
    Tokens t;
    std::string w;
    while (in >> w) t.push_back(w);
    return t;
}

class Predicate {
public:
    explicit Predicate(const std::string& line) {
        Tokens t = split(line);
        kind_ = t.at(0);
        args_.assign(t.begin() + 1, t.end());
    }

    bool fails(const Tokens& input) const {
        if (kind_ == "subsequence") {
            std::size_t k = 0;
            for (const auto& tok : input)
                if (k < args_.size() && tok == args_[k]) ++k;
            return k == args_.size();
        }
        if (kind_ == "count") {
            long long need = std::stoll(args_.at(1));
            return std::count(input.begin(), input.end(), args_.at(0)) >= need;
        }
        for (const auto& a : args_)   // "all"
            if (std::find(input.begin(), input.end(), a) == input.end()) return false;
        return true;
    }

private:
    std::string kind_;
    Tokens args_;
};

int main() {
    std::string predicateLine, inputLine;
    std::getline(std::cin, predicateLine);
    std::getline(std::cin, inputLine);
    Predicate test(predicateLine);
    Tokens input = split(inputLine);

    long long tests = 0;
    std::size_t n = 2;
    while (input.size() >= 2) {
        std::size_t chunk = input.size() / n;
        bool reduced = false;
        for (std::size_t start = 0; start < input.size(); start += chunk) {
            Tokens complement(input.begin(), input.begin() + static_cast<std::ptrdiff_t>(start));
            std::size_t end = std::min(start + chunk, input.size());
            complement.insert(complement.end(), input.begin() + static_cast<std::ptrdiff_t>(end), input.end());
            ++tests;
            if (test.fails(complement)) {
                input = complement;
                n = std::max<std::size_t>(n - 1, 2);
                reduced = true;
                break;
            }
        }
        if (!reduced) {
            if (n == input.size()) break;
            n = std::min(2 * n, input.size());
        }
    }
    std::cout << "minimized:";
    for (const auto& t : input) std::cout << ' ' << t;
    std::cout << "\ntests: " << tests << '\n';
}
```

```hint
Keep the predicate separate from the algorithm: a small class with a `fails(const Tokens&)` member. Then
the main loop is a direct transcription of the pseudo-code.
```

```hint
Note the order: the outer loop condition is checked first (an input of length 1 runs no tests), and when a
complement fails the inner loop stops immediately and the next round starts with the new, shorter input.
```

```hint
For `subsequence`, walk the input once with an index into the pattern: advance the index whenever the
current token equals the next pattern token.
```

```stdin
all b d
a b c d
```

```expected
minimized: b d
tests: 7
```

```stdin
subsequence open write close
open read write seek write close flush open
```

```expected
minimized: open write close
tests: 14
```

```stdin
count x 3
x y x z x x y
```

```expected hidden
minimized: x x x
tests: 14
```

```stdin
all only
only
```

```expected hidden
minimized: only
tests: 0
```

```stdin
subsequence a a
b a c a d a e
```

```expected hidden
minimized: a a
tests: 10
```
:::

:::exercise Bisect with skips {hard}
Simulate `git bisect run` on a linear history where some commits can't be tested.

**Input:** `N` (at least 2), then `N` lines `COMMIT CODE`, oldest first, with the exit code the bisect script
returns on that commit. The first commit is known **good**, the last known **bad**; neither is tested.

**Algorithm:** keep indices `good = 0`, `bad = N - 1` and a set of skipped commits.
1. If `bad - good == 1`, stop: the commit at `bad` is the first bad commit.
2. The **candidates** are the indices strictly between `good` and `bad` that are not skipped. If there are
   none, print

   ```text
   There are only 'skip'ped commits left to test.
   The first bad commit could be any of:
   ```

   then each commit from `good + 1` to `bad` (inclusive) on its own line, then `We cannot bisect more!`, and
   stop the program.
3. Let `mid = (good + bad) / 2`. Test the candidate closest to `mid` (ties: the smaller index). Print
   `testing COMMIT: exit CODE -> RESULT`, where for exit code 0 the result is `good` (`good` becomes that
   index), for 125 it's `skip` (the commit is skipped), for 1 to 127 it's `bad` (`bad` becomes that index),
   and for anything else it's `abort`: then print `bisect run failed: exit code CODE` and stop the program.
4. Go back to step 1.

**Output** when a first bad commit is found: `COMMIT is the first bad commit`, then
`tested T commits, skipped S` (T counts every tested commit, skipped ones included).

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <cstdlib>
#include <iostream>
#include <set>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> commits(n);
    std::vector<int> codes(n);
    for (int i = 0; i < n; ++i) std::cin >> commits[i] >> codes[i];

    int good = 0, bad = n - 1, tested = 0, skippedCount = 0;
    std::set<int> skipped;
    while (bad - good > 1) {
        int mid = (good + bad) / 2;
        int best = -1;
        for (int i = good + 1; i < bad; ++i) {
            if (skipped.count(i)) continue;
            if (best == -1 || std::abs(i - mid) < std::abs(best - mid)) best = i;   // ties keep the smaller index
        }
        if (best == -1) {
            std::cout << "There are only 'skip'ped commits left to test.\n"
                         "The first bad commit could be any of:\n";
            for (int i = good + 1; i <= bad; ++i) std::cout << commits[i] << '\n';
            std::cout << "We cannot bisect more!\n";
            return 0;
        }
        int code = codes[best];
        ++tested;
        std::cout << "testing " << commits[best] << ": exit " << code << " -> ";
        if (code == 0) {
            std::cout << "good\n";
            good = best;
        } else if (code == 125) {
            std::cout << "skip\n";
            skipped.insert(best);
            ++skippedCount;
        } else if (code >= 1 && code <= 127) {
            std::cout << "bad\n";
            bad = best;
        } else {
            std::cout << "abort\nbisect run failed: exit code " << code << '\n';
            return 0;
        }
    }
    std::cout << commits[bad] << " is the first bad commit\n";
    std::cout << "tested " << tested << " commits, skipped " << skippedCount << '\n';
}
```

```hint
Recompute the candidates in every round: after a skip, the next closest candidate to the **same** `mid`
gets tested; after a good or bad result, `mid` moves.
```

```hint
Scanning candidates from left to right and only replacing the best one on a strictly smaller distance
gives the "smaller index wins ties" rule for free.
```

```stdin
8
a1 0
b2 0
c3 125
d4 125
e5 1
f6 1
g7 1
h8 1
```

```expected
testing d4: exit 125 -> skip
testing c3: exit 125 -> skip
testing e5: exit 1 -> bad
testing b2: exit 0 -> good
There are only 'skip'ped commits left to test.
The first bad commit could be any of:
c3
d4
e5
We cannot bisect more!
```

```stdin
6
v1 0
c1 0
c2 125
c3 125
c4 125
head 1
```

```expected
testing c2: exit 125 -> skip
testing c1: exit 0 -> good
testing c3: exit 125 -> skip
testing c4: exit 125 -> skip
There are only 'skip'ped commits left to test.
The first bad commit could be any of:
c2
c3
c4
head
We cannot bisect more!
```

```stdin
10
r0 0
r1 0
r2 0
r3 0
r4 125
r5 0
r6 1
r7 125
r8 1
r9 1
```

```expected hidden
testing r4: exit 125 -> skip
testing r3: exit 0 -> good
testing r6: exit 1 -> bad
testing r5: exit 0 -> good
r6 is the first bad commit
tested 4 commits, skipped 1
```

```stdin
5
g 0
x 125
y 255
z 1
b 1
```

```expected hidden
testing y: exit 255 -> abort
bisect run failed: exit code 255
```

```stdin
3
g 0
m 125
b 1
```

```expected hidden
testing m: exit 125 -> skip
There are only 'skip'ped commits left to test.
The first bad commit could be any of:
m
b
We cannot bisect more!
```
:::

:::exercise Text flame graph {hard}
Render folded stacks as an indented flame-graph tree, pruning the noise.

**Input:** the first line is `min-percent P` (an integer from 0 to 100). Then folded lines `STACK COUNT`
(frames root first, joined by `;`; repeated stacks add up), until the end of input. There is at least one
sample.

**The tree:** a virtual root `all` holds every sample. Each frame position in the stacks is a node; a node's
**inclusive** count is the total count of the stacks passing through it, its **self** count is the total
count of stacks that end at it.

**Output:** print the root as `all N (100.0%)`, then its children, recursively, depth first:
- A node at depth `d` (the root's children have depth 1) is printed as `2*d` spaces, then
  `NAME COUNT (PCT%)` (inclusive count), followed by ` self S` if its self count is positive.
- Children are visited in order of inclusive count (highest first), then name.
- A child is **pruned** (not printed, and neither is its subtree) if `COUNT * 100 < P * N`. If at least one
  child of a node is pruned, after that node's visible children print `2*(d+1)` spaces and
  `[other] SUM (PCT%)`, where `SUM` is the total inclusive count of its pruned children.
- Percentages are relative to `N`, computed as `tenths = (1000 * count + N / 2) / N` and printed as
  `tenths / 10`, `.`, `tenths % 10`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    int minPercent;
    std::cin >> word >> minPercent;
    std::string stack;
    long long count;
    while (std::cin >> stack >> count) {
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <memory>
#include <sstream>
#include <string>
#include <vector>

struct Node {
    long long inclusive = 0;
    long long self = 0;
    std::map<std::string, std::unique_ptr<Node>> children;
};

long long total = 0;
long long minPercent = 0;

std::string percent(long long count) {
    long long tenths = (1000 * count + total / 2) / total;
    return std::to_string(tenths / 10) + '.' + std::to_string(tenths % 10) + '%';
}

void print(const std::string& name, const Node& node, int depth) {
    std::cout << std::string(2 * depth, ' ') << name << ' ' << node.inclusive << " (" << percent(node.inclusive) << ')';
    if (node.self > 0) std::cout << " self " << node.self;
    std::cout << '\n';

    std::vector<std::pair<std::string, const Node*>> kids;
    for (const auto& [childName, child] : node.children) kids.emplace_back(childName, child.get());
    std::stable_sort(kids.begin(), kids.end(),
                     [](const auto& a, const auto& b) { return a.second->inclusive > b.second->inclusive; });
    long long pruned = 0;
    bool anyPruned = false;
    for (const auto& [childName, child] : kids) {
        if (child->inclusive * 100 < minPercent * total) {
            pruned += child->inclusive;
            anyPruned = true;
        } else {
            print(childName, *child, depth + 1);
        }
    }
    if (anyPruned) std::cout << std::string(2 * (depth + 1), ' ') << "[other] " << pruned << " (" << percent(pruned) << ")\n";
}

int main() {
    std::string word;
    std::cin >> word >> minPercent;
    Node root;
    std::string stack;
    long long count;
    while (std::cin >> stack >> count) {
        root.inclusive += count;
        Node* node = &root;
        std::istringstream in(stack);
        std::string frame;
        while (std::getline(in, frame, ';')) {
            auto& child = node->children[frame];
            if (!child) child = std::make_unique<Node>();
            node = child.get();
            node->inclusive += count;
        }
        node->self += count;
    }
    total = root.inclusive;
    print("all", root, 0);
}
```

```hint
Build the tree first (each node: inclusive, self, and a `std::map` of children), then print it with a
recursive function that takes the depth.
```

```hint
Sorting children: copy them out of the map (already in name order) and `std::stable_sort` by inclusive
count, so ties stay alphabetical.
```

```stdin
min-percent 0
main;eval 30
main;hash 10
main;parse 15
main;parse;lex 45
```

```expected
all 100 (100.0%)
  main 100 (100.0%)
    parse 60 (60.0%) self 15
      lex 45 (45.0%) self 45
    eval 30 (30.0%) self 30
    hash 10 (10.0%) self 10
```

```stdin
min-percent 10
main;parse;lex 40
main;parse;intern 5
main;parse;alloc 4
main;eval;call 30
main;eval 6
main;log 8
idle 7
```

```expected
all 100 (100.0%)
  main 93 (93.0%)
    parse 49 (49.0%)
      lex 40 (40.0%) self 40
      [other] 9 (9.0%)
    eval 36 (36.0%) self 6
      call 30 (30.0%) self 30
    [other] 8 (8.0%)
  [other] 7 (7.0%)
```

```stdin
min-percent 50
a;b 1
a;c 1
d 1
```

```expected hidden
all 3 (100.0%)
  a 2 (66.7%)
    [other] 2 (66.7%)
  [other] 1 (33.3%)
```

```stdin
min-percent 0
main;f;f;f 3
main;f 1
main;f;f;f 2
```

```expected hidden
all 6 (100.0%)
  main 6 (100.0%)
    f 6 (100.0%) self 1
      f 5 (83.3%)
        f 5 (83.3%) self 5
```
:::

:::exercise Crash bucketing {hard}
A crash-reporting service receives thousands of stack traces a day. It groups them into **buckets** by a
signature built from the top frames that belong to your code, so that each bucket is one bug.

**Input:** crash reports until the end of input. Each report is

```text
crash ID
#0 FRAME
#1 FRAME
...
end
```

A frame line is `#N FUNCTION` or `#N FUNCTION at LOCATION` (split at the **last** ` at `). `FUNCTION` may
contain spaces and an argument list.

**Signature:**
- The **name** of a frame is its function with everything from the first `(` removed
  (`Parser::parse(std::string const&)` becomes `Parser::parse`).
- A frame is **noise** if it has no location, or its location is `??`, or its name starts with `std::` or
  `__`, or its name is `raise`, `abort` or `_start`, or starts with `operator new` or `operator delete`.
- The signature is the names of the first **three** non-noise frames (fewer if there aren't three), in
  frame order, joined by ` < `. With no non-noise frames, the signature is `<unknown>`.

**Output:** buckets sorted by number of crashes (highest first), then signature (as strings). For the
`k`-th bucket (from 1):

```text
bucket k: C crashes: SIGNATURE
  ids: ID ID ...
```

with the ids in input order. Finally `N crashes in B buckets`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

bool isNoise(const std::string& name, const std::string& location) {
    if (location.empty() || location == "??") return true;
    if (name.rfind("std::", 0) == 0 || name.rfind("__", 0) == 0) return true;
    if (name == "raise" || name == "abort" || name == "_start") return true;
    return name.rfind("operator new", 0) == 0 || name.rfind("operator delete", 0) == 0;
}

int main() {
    std::map<std::string, std::vector<std::string>> buckets;   // signature -> ids
    std::string id;
    std::vector<std::string> names;
    int crashes = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.rfind("crash ", 0) == 0) {
            id = line.substr(6);
            names.clear();
        } else if (line == "end") {
            std::string signature;
            for (std::size_t i = 0; i < names.size() && i < 3; ++i) signature += (i ? " < " : "") + names[i];
            if (signature.empty()) signature = "<unknown>";
            buckets[signature].push_back(id);
            ++crashes;
        } else if (!line.empty() && line[0] == '#') {
            std::size_t sp = line.find(' ');
            if (sp == std::string::npos) continue;
            std::string rest = line.substr(sp + 1);
            std::string function = rest, location;
            if (std::size_t at = rest.rfind(" at "); at != std::string::npos) {
                function = rest.substr(0, at);
                location = rest.substr(at + 4);
            }
            std::string name = function.substr(0, function.find('('));
            if (!isNoise(name, location)) names.push_back(name);
        }
    }
    std::vector<std::pair<std::string, std::vector<std::string>>> sorted(buckets.begin(), buckets.end());
    std::stable_sort(sorted.begin(), sorted.end(),
                     [](const auto& a, const auto& b) { return a.second.size() > b.second.size(); });
    for (std::size_t k = 0; k < sorted.size(); ++k) {
        std::cout << "bucket " << k + 1 << ": " << sorted[k].second.size() << " crashes: " << sorted[k].first << "\n  ids:";
        for (const auto& i : sorted[k].second) std::cout << ' ' << i;
        std::cout << '\n';
    }
    std::cout << crashes << " crashes in " << sorted.size() << " buckets\n";
}
```

```hint
Collect each report's non-noise names while reading its frames, and build the signature when you reach
`end`. A `std::map<std::string, std::vector<std::string>>` from signature to ids keeps signatures sorted
and ids in input order.
```

```hint
Split the frame at the **last** ` at `: a function such as `wait at barrier(int)` would break a split at the
first one. Then cut the name at the first `(`.
```

```stdin
crash 1001
#0 raise at ../sysdeps/unix/sysv/linux/raise.c:50
#1 abort at abort.c:79
#2 Parser::parse(std::string const&) at parser.cpp:88
#3 Loader::load(Config const&) at loader.cpp:41
#4 main at main.cpp:12
#5 __libc_start_main at libc-start.c:308
end
crash 1002
#0 std::vector<int, std::allocator<int> >::operator[](unsigned long) at stl_vector.h:1125
#1 Grid::at(int, int) at grid.cpp:30
#2 Solver::step() at solver.cpp:77
#3 Solver::run() at solver.cpp:102
#4 main at main.cpp:20
end
crash 1003
#0 __GI_raise at raise.c:50
#1 abort at abort.c:79
#2 Parser::parse(std::string const&) at parser.cpp:91
#3 Loader::load(Config const&) at loader.cpp:41
#4 main at main.cpp:12
end
```

```expected
bucket 1: 2 crashes: Parser::parse < Loader::load < main
  ids: 1001 1003
bucket 2: 1 crashes: Grid::at < Solver::step < Solver::run
  ids: 1002
3 crashes in 2 buckets
```

```stdin
crash a
#0 0x00007f00 in ??
#1 operator new(unsigned long) at new_op.cc:50
#2 Cache::grow() at cache.cpp:12
end
crash b
#0 memcpy
#1 Cache::grow() at cache.cpp:12
end
crash c
#0 ?? at ??
end
crash d
#0 Cache::grow() at cache.cpp:14
#1 Cache::insert(Key const&) at cache.cpp:40
end
crash e
#0 Cache::grow() at cache.cpp:12
#1 Cache::insert(Key const&) at cache.cpp:40
end
```

```expected
bucket 1: 2 crashes: Cache::grow
  ids: a b
bucket 2: 2 crashes: Cache::grow < Cache::insert
  ids: d e
bucket 3: 1 crashes: <unknown>
  ids: c
5 crashes in 3 buckets
```

```stdin
crash only
#0 _start at start.S:120
end
```

```expected hidden
bucket 1: 1 crashes: <unknown>
  ids: only
1 crashes in 1 buckets
```

```stdin
crash x1
#0 wait at barrier(int) at sync.cpp:9
#1 Pool::drain() at pool.cpp:3
end
crash x2
#0 wait at barrier(int) at sync.cpp:10
#1 Pool::drain() at pool.cpp:4
#2 __cxa_throw at eh_throw.cc:90
#3 main at main.cpp:1
end
crash x3
#0 __pthread_kill_implementation at pthread_kill.c:44
#1 Pool::drain() at pool.cpp:3
end
```

```expected hidden
bucket 1: 1 crashes: Pool::drain
  ids: x3
bucket 2: 1 crashes: wait at barrier < Pool::drain
  ids: x1
bucket 3: 1 crashes: wait at barrier < Pool::drain < main
  ids: x2
3 crashes in 3 buckets
```
:::

:::exercise Profile diff {hard}
A performance CI job compares the profile of a pull request with the profile of `main` and flags functions
whose share of the run time changed.

**Input:** the first line is `threshold X.Y` (a decimal with exactly one digit after the point). Then a line
`[before]` followed by folded lines `STACK COUNT`, then a line `[after]` followed by folded lines. Each
profile has at least one sample; repeated stacks add up.

**Computation:** for each profile, a function's **self** count is the total count of the stacks whose last
frame it is, and its **share** in tenths of a percent is `(1000 * self + N / 2) / N` (integer division,
`N` = that profile's total samples). A function that is never a leaf in a profile has share 0 there. The
**change** is `after share - before share` (in tenths).

**Output:**
1. For every function (appearing as a leaf in either profile) with `|change|` at least the threshold
   (in tenths), sorted by change (largest first), then name:
   `SIGN CHANGE% NAME (BEFORE% -> AFTER%)`, e.g. `+3.5% parse (10.0% -> 13.5%)` or `-2.0% lex (...)`.
   `SIGN` is `-` for a negative change and `+` otherwise; all percentages are written as tenths divided by
   10 with one decimal. If no function qualifies, print `no significant changes`.
2. `before: N samples, after: M samples`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <algorithm>
#include <cstdlib>
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Profile {
    std::map<std::string, long long> self;
    long long total = 0;

    long long shareTenths(const std::string& fn) const {
        auto it = self.find(fn);
        long long s = (it == self.end()) ? 0 : it->second;
        return (1000 * s + total / 2) / total;
    }
};

std::string tenthsText(long long t) {
    return std::to_string(t / 10) + '.' + std::to_string(t % 10) + '%';
}

int main() {
    std::string line;
    std::getline(std::cin, line);
    std::string number = line.substr(line.find(' ') + 1);
    std::size_t dot = number.find('.');
    long long threshold = std::stoll(number.substr(0, dot)) * 10 + std::stoll(number.substr(dot + 1));

    Profile before, after;
    Profile* current = nullptr;
    while (std::getline(std::cin, line)) {
        if (line == "[before]") { current = &before; continue; }
        if (line == "[after]") { current = &after; continue; }
        std::istringstream in(line);
        std::string stack;
        long long count;
        if (!current || !(in >> stack >> count)) continue;
        current->total += count;
        current->self[stack.substr(stack.rfind(';') + 1)] += count;   // rfind npos + 1 == 0: whole string
    }

    std::set<std::string> functions;
    for (const auto& [fn, s] : before.self) functions.insert(fn);
    for (const auto& [fn, s] : after.self) functions.insert(fn);

    struct Row {
        std::string name;
        long long b, a, change;
    };
    std::vector<Row> rows;
    for (const auto& fn : functions) {
        long long b = before.shareTenths(fn), a = after.shareTenths(fn);
        if (std::llabs(a - b) >= threshold) rows.push_back({fn, b, a, a - b});
    }
    std::stable_sort(rows.begin(), rows.end(), [](const Row& x, const Row& y) { return x.change > y.change; });
    if (rows.empty()) std::cout << "no significant changes\n";
    for (const auto& r : rows)
        std::cout << (r.change < 0 ? '-' : '+') << tenthsText(std::llabs(r.change)) << ' ' << r.name << " ("
                  << tenthsText(r.b) << " -> " << tenthsText(r.a) << ")\n";
    std::cout << "before: " << before.total << " samples, after: " << after.total << " samples\n";
}
```

```hint
Parse the threshold without floating point: split `X.Y` at the dot and compute `10 * X + Y` tenths. Then
everything stays in integers, and the output is exactly reproducible.
```

```hint
Print a negative change by printing the sign yourself and then the **absolute** value: `-35` tenths is
`-` followed by `3.5%`.
```

```stdin
threshold 2.0
[before]
main;parse;lex 40
main;eval 40
main;hash 20
[after]
main;parse;lex 60
main;eval 30
main;hash 10
main;log 5
```

```expected
+17.1% lex (40.0% -> 57.1%)
+4.8% log (0.0% -> 4.8%)
-10.5% hash (20.0% -> 9.5%)
-11.4% eval (40.0% -> 28.6%)
before: 100 samples, after: 105 samples
```

```stdin
threshold 5.0
[before]
a 10
b 10
[after]
a 21
b 19
```

```expected
no significant changes
before: 20 samples, after: 40 samples
```

```stdin
threshold 0.0
[before]
x;y 1
[after]
x;y 1
x 1
z 2
```

```expected hidden
+50.0% z (0.0% -> 50.0%)
+25.0% x (0.0% -> 25.0%)
-75.0% y (100.0% -> 25.0%)
before: 1 samples, after: 4 samples
```

```stdin
threshold 10.0
[before]
main;old_algo 90
main;io 10
[after]
main;new_algo 30
main;io 10
main;io 10
```

```expected hidden
+60.0% new_algo (0.0% -> 60.0%)
+30.0% io (10.0% -> 40.0%)
-90.0% old_algo (90.0% -> 0.0%)
before: 100 samples, after: 50 samples
```
:::
