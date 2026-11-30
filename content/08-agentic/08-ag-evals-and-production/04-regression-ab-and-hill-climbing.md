---
title: Regression Tests, A/B Comparisons and Hill-Climbing
summary: Recorded transcripts as deterministic regression tests, comparing two agent versions with a paired design and a significance rule stated in advance, and improving an agent against an eval without overfitting to it.
---

Evals earn their keep when something changes: a new prompt, a new model, a new tool, a refactored harness.
This lesson is about the three activities around a change: making sure nothing broke (**regression**),
deciding whether the new version is better (**A/B comparison**), and improving the agent step by step
(**hill-climbing**) without fooling yourself.

## Regression tests from recorded transcripts

Recall record-and-replay from module 3: a **transcript** stores every model response and tool result of a
run. Replaying it feeds the recorded model responses back instead of calling the model. That gives you two
very different kinds of test:

- **Harness regression tests (replay).** When you change the *harness* (the loop, the tools, the parsing, the
  permission engine), replay recorded transcripts. The model's side is fixed, so the run is deterministic,
  free and fast, and any difference in tool calls or final output is caused by your change. Run these in CI on
  every commit.
- **Behaviour regression tests (live).** When you change the *prompt or model*, the model's responses change,
  so you must run live and compare **metrics** (pass rate, cost, latency) and **trajectories** against the
  previous version's results, not byte-for-byte outputs.

Golden files are great for the first kind and poor for the second: treat a changed trajectory from a live
run as something to *review* (did it find a better path, or did it skip the tests?) rather than an automatic
failure. Diffing the old and new trajectories, call by call, is the fastest way to see what changed.

## A/B comparison with a paired design

To compare version A with version B, run **both on the same cases** (with the same repetitions) and compare
case by case. A paired design removes the biggest source of noise, which is that some cases are simply
harder than others.

For pass/fail outcomes, the per-case comparison gives three kinds of case: A wins (A passes, B fails), B
wins, and ties (both pass or both fail). Ties say nothing about which is better. Under the hypothesis that
A and B are equally good, each non-tied case is a coin flip, so the number of B wins among the `m` non-tied
cases follows a Binomial(`m`, 1/2) distribution. The **exact sign test** (McNemar's exact test, for paired
pass/fail data) turns that into a p-value:

```text
m = wins(A) + wins(B),  s = min(wins(A), wins(B))
p = min(1, 2 * sum_{i=0..s} C(m, i) / 2^m)          (two-sided)
```

**State the decision rule before you look at the results**, for example: "B ships if it has more wins and
`p < 0.05`, and its cost per task is no more than 10% higher". Deciding the threshold afterwards, or running
"a few more cases" until the number looks good, quietly turns noise into conclusions. Also require
**practical** significance: a statistically clear 1-point improvement may not be worth a 30% cost increase.

## Hill-climbing without overfitting

Hill-climbing is the loop of: run the eval, read the failures, change the agent (prompt, tools, harness),
run again. It works, and it has a well-known trap: after enough rounds, you have tuned the agent to *these
cases*, including their quirks, and the score no longer predicts behaviour on new inputs.

The defence is the same as in machine learning:

- **Split the cases** into a **train** set you look at and change things for, and a **held-out test** set you
  only run, rarely, to check that gains are real.
- **Split at random** (stratified by tag if you can), never by score. Picking the worst cases as the train set
  guarantees regression to the mean: they "improve" on re-run by chance alone.
- **Split deterministically**, by hashing each case's id, so a case stays in the same set when you add new
  cases or re-run the split on another machine.
- **Watch for the signature of overfitting**: train score rising while the test score stays flat or falls.
- **Keep the test set honest**: when a test case teaches you something, add a *new* similar case to train
  rather than tuning against the test case itself.

A good hash for this is **FNV-1a (32-bit)**: start with `h = 2166136261`; for each byte `b` of the id,
`h = (h XOR b) * 16777619` modulo 2^32. Then `h % 100` is a stable bucket from 0 to 99.

```cpp run
#include <cstdint>
#include <iostream>
#include <string>

std::uint32_t fnv1a(const std::string& s) {
    std::uint32_t h = 2166136261u;
    for (unsigned char c : s) {
        h ^= c;
        h *= 16777619u;   // unsigned arithmetic wraps modulo 2^32
    }
    return h;
}

int main() {
    for (std::string id : {"refund-001", "refund-002", "shipping-014"})
        std::cout << id << " -> bucket " << fnv1a(id) % 100 << (fnv1a(id) % 100 < 70 ? " (train)" : " (test)") << '\n';
}
```

```output
refund-001 -> bucket 25 (train)
refund-002 -> bucket 68 (train)
shipping-014 -> bucket 23 (train)
```

:::quiz
Version B beats version A on 9 cases, A beats B on 3, and 38 cases are ties. What does the exact sign test
use?

- [ ] All 50 cases, counting ties as half a win each
- [x] Only the 12 non-tied cases: is 9 versus 3 surprising for a fair coin?
- [ ] Only B's 9 wins
- [ ] The difference in pass rates divided by 50

Ties carry no information about which version is better. The test asks how likely a split at least as
lopsided as 9-3 is among 12 fair coin flips (two-sided p is about 0.146 here, so not significant at 0.05).
:::

:::exercise First divergence between transcripts {easy}
Compare a recorded trajectory with a replayed one and report where they first differ.

**Input:** the recorded trajectory, a line `---`, then the new trajectory; one tool call per line.

**Output:** if the two are identical, `identical (N calls)`. Otherwise
`diverged at call K: expected "X" got "Y"`, where `K` is the first position (from 1) where they differ, and
`X` or `Y` is `<end>` when that trajectory has already ended. Then
`recorded R calls, replayed P calls`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line) && line != "---") {
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> a, b;
    std::string line;
    while (std::getline(std::cin, line) && line != "---") a.push_back(line);
    while (std::getline(std::cin, line)) b.push_back(line);
    std::size_t n = std::max(a.size(), b.size());
    for (std::size_t i = 0; i < n; ++i) {
        std::string x = i < a.size() ? a[i] : "<end>";
        std::string y = i < b.size() ? b[i] : "<end>";
        if (x != y) {
            std::cout << "diverged at call " << i + 1 << ": expected \"" << x << "\" got \"" << y << "\"\n";
            std::cout << "recorded " << a.size() << " calls, replayed " << b.size() << " calls\n";
            return 0;
        }
    }
    std::cout << "identical (" << a.size() << " calls)\n";
}
```

```hint
Walk both vectors up to the longer length, substituting `<end>` for positions past the end of either.
```

```stdin
read_file src/http.cpp
edit_file src/http.cpp
run_tests
---
read_file src/http.cpp
edit_file src/http.cpp
run_tests
```

```expected
identical (3 calls)
```

```stdin
grep retry
read_file src/http.cpp
edit_file src/http.cpp
run_tests
---
grep retry
read_file src/http.cpp
run_tests
```

```expected
diverged at call 3: expected "edit_file src/http.cpp" got "run_tests"
recorded 4 calls, replayed 3 calls
```

```stdin
a
---
a
b
```

```expected hidden
diverged at call 2: expected "<end>" got "b"
recorded 1 calls, replayed 2 calls
```
:::

:::exercise Deterministic train/test split {medium}
Split eval cases into train and test sets with a stable hash, and check the split per tag.

**Input:** the first line is `train_percent P` (0 to 100). Each following line is `CASE_ID TAG`.

**Rules:** a case's bucket is `fnv1a(CASE_ID) % 100` (32-bit FNV-1a as in the lesson, over the id's bytes).
It goes to **train** if `bucket < P`, otherwise to **test**.

**Output:** one line per case in input order: `CASE_ID: bucket B -> train|test`. Then, for each tag in
alphabetical order, `TAG: train X, test Y`, then `total: train X, test Y`. Finally, for every tag that has no
cases in one of the two sets, `warning: TAG has no train cases` (or `no test cases`), alphabetically, train
warning first.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    int p;
    std::cin >> word >> p;
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <map>
#include <string>
#include <utility>

std::uint32_t fnv1a(const std::string& s) {
    std::uint32_t h = 2166136261u;
    for (unsigned char c : s) {
        h ^= c;
        h *= 16777619u;
    }
    return h;
}

int main() {
    std::string word, id, tag;
    unsigned p = 0;
    std::cin >> word >> p;
    std::map<std::string, std::pair<int, int>> byTag;
    int train = 0, test = 0;
    while (std::cin >> id >> tag) {
        unsigned bucket = fnv1a(id) % 100;
        bool isTrain = bucket < p;
        std::cout << id << ": bucket " << bucket << " -> " << (isTrain ? "train" : "test") << '\n';
        (isTrain ? byTag[tag].first : byTag[tag].second) += 1;
        (isTrain ? train : test) += 1;
    }
    for (const auto& [t, v] : byTag) std::cout << t << ": train " << v.first << ", test " << v.second << '\n';
    std::cout << "total: train " << train << ", test " << test << '\n';
    for (const auto& [t, v] : byTag) {
        if (v.first == 0) std::cout << "warning: " << t << " has no train cases\n";
        if (v.second == 0) std::cout << "warning: " << t << " has no test cases\n";
    }
}
```

```hint
Use `std::uint32_t` for the hash: unsigned 32-bit multiplication wraps modulo 2^32 automatically, which is
exactly what FNV-1a needs (and is well-defined, unlike signed overflow).
```

```stdin
train_percent 70
refund-001 refunds
refund-002 refunds
refund-003 refunds
shipping-014 shipping
shipping-015 shipping
login-7 auth
```

```expected
refund-001: bucket 25 -> train
refund-002: bucket 68 -> train
refund-003: bucket 87 -> test
shipping-014: bucket 23 -> train
shipping-015: bucket 4 -> train
login-7: bucket 6 -> train
auth: train 1, test 0
refunds: train 2, test 1
shipping: train 2, test 0
total: train 5, test 1
warning: auth has no test cases
warning: shipping has no test cases
```

```stdin
train_percent 0
a x
b y
```

```expected hidden
a: bucket 20 -> test
b: bucket 77 -> test
x: train 0, test 1
y: train 0, test 1
total: train 0, test 2
warning: x has no train cases
warning: y has no train cases
```

```checks
must uint32_t|unsigned :: Use an unsigned 32-bit type for the hash so the multiplication wraps safely.
```
:::

:::exercise Paired A/B with an exact sign test {hard}
Decide between two agent versions with a paired comparison and a significance rule fixed in advance.

**Input:** the first line is `alpha A` (a decimal such as `0.05`). Each following line is
`CASE A_RESULTS B_RESULTS`, where each results field is a string of `P` (pass) and `F` (fail), one letter per
repetition (both versions have the same number of repetitions for a case, at least one).

**Per case:** each version's score is its fraction of passes. The version with the higher score **wins** the
case; equal scores are a tie.

**Output:**

```text
A: mean pass rate X.XXX
B: mean pass rate Y.YYY
wins: A=WA B=WB ties=T
p-value: P.PPPP
decision: ...
```

- the mean pass rate is the average over cases of the per-case score, 3 decimals, rounded half up from the
  exact fraction
- the two-sided exact sign test uses `m = WA + WB` and `s = min(WA, WB)`:
  `p = min(1, 2 * (C(m,0) + ... + C(m,s)) / 2^m)`, and `p = 1` when `m = 0`; print it with 4 decimals,
  rounded half up from the exact fraction
- `decision: B is better` if `WB > WA` and `p < alpha` (compared exactly), `decision: A is better` in the
  mirrored case, otherwise `decision: no significant difference`

At most 60 cases.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word, alpha;
    std::cin >> word >> alpha;
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

using u128 = unsigned __int128;

u128 choose(unsigned n, unsigned k) {
    u128 r = 1;
    for (unsigned i = 0; i < k; ++i) r = r * (n - i) / (i + 1);
    return r;
}

u128 gcd(u128 a, u128 b) {
    while (b) {
        u128 t = a % b;
        a = b;
        b = t;
    }
    return a;
}

std::string str(u128 v) {
    std::string s = v ? "" : "0";
    for (; v; v /= 10) s.insert(s.begin(), static_cast<char>('0' + static_cast<int>(v % 10)));
    return s;
}

std::string fixedN(u128 num, u128 den, int digits) {
    u128 scale = 1;
    for (int i = 0; i < digits; ++i) scale *= 10;
    u128 q = (num * scale * 2 + den) / (2 * den);
    std::string frac = str(q % scale);
    return str(q / scale) + "." + std::string(static_cast<std::size_t>(digits) - frac.size(), '0') + frac;
}

int main() {
    std::string word, alpha;
    std::cin >> word >> alpha;
    u128 aNum = 0, aDen = 1;   // alpha as a fraction
    bool dot = false;
    for (char c : alpha) {
        if (c == '.') { dot = true; continue; }
        aNum = aNum * 10 + static_cast<unsigned>(c - '0');
        if (dot) aDen *= 10;
    }
    std::string id, ra, rb;
    u128 sumA = 0, sumB = 0, den = 1;   // exact sums of per-case scores, over a common denominator
    unsigned winsA = 0, winsB = 0, ties = 0, cases = 0;
    while (std::cin >> id >> ra >> rb) {
        u128 r = ra.size(), pa = 0, pb = 0;
        for (char c : ra) pa += c == 'P';
        for (char c : rb) pb += c == 'P';
        if (pa > pb) ++winsA;
        else if (pb > pa) ++winsB;
        else ++ties;
        // sum += p / r  (keep reduced)
        sumA = sumA * r + pa * den;
        sumB = sumB * r + pb * den;
        den *= r;
        u128 g = gcd(gcd(sumA, sumB), den);
        sumA /= g;
        sumB /= g;
        den /= g;
        ++cases;
    }
    if (cases == 0) cases = 1;
    std::cout << "A: mean pass rate " << fixedN(sumA, den * cases, 3) << '\n';
    std::cout << "B: mean pass rate " << fixedN(sumB, den * cases, 3) << '\n';
    std::cout << "wins: A=" << winsA << " B=" << winsB << " ties=" << ties << '\n';
    unsigned m = winsA + winsB, s = std::min(winsA, winsB);
    u128 pNum = 1, pDen = 1;
    if (m > 0) {
        u128 tail = 0;
        for (unsigned i = 0; i <= s; ++i) tail += choose(m, i);
        pNum = 2 * tail;
        pDen = static_cast<u128>(1) << m;
        if (pNum > pDen) pNum = pDen;
    }
    std::cout << "p-value: " << fixedN(pNum, pDen, 4) << '\n';
    bool significant = pNum * aDen < aNum * pDen;
    if (significant && winsB > winsA) std::cout << "decision: B is better\n";
    else if (significant && winsA > winsB) std::cout << "decision: A is better\n";
    else std::cout << "decision: no significant difference\n";
}
```

```hint
Everything here can be exact: binomials up to `C(60, 30)` and `2^60` fit in `unsigned __int128`, and so do
the cross-multiplications for comparing `p` with `alpha` (`pNum * alphaDen < alphaNum * pDen`).
```

```hint
For the mean pass rates, keep a running fraction and reduce it with the gcd after each case; per-case
denominators are the repetition counts.
```

```stdin
alpha 0.05
c1 PPP PPP
c2 FFF PPF
c3 PFF PPP
c4 FFF FFF
c5 PPF PPP
c6 PFF PPF
c7 FPF PPP
c8 FFF PFF
c9 PPP PPF
c10 FFF FFP
c11 FFF PPP
c12 PFF PPP
```

```expected
A: mean pass rate 0.333
B: mean pass rate 0.722
wins: A=1 B=9 ties=2
p-value: 0.0215
decision: B is better
```

```stdin
alpha 0.05
a P F
b F P
c P P
```

```expected
A: mean pass rate 0.667
B: mean pass rate 0.667
wins: A=1 B=1 ties=1
p-value: 1.0000
decision: no significant difference
```

```stdin
alpha 0.01
q1 F P
q2 F P
q3 F P
q4 F P
q5 F P
q6 F P
q7 F P
q8 P F
```

```expected hidden
A: mean pass rate 0.125
B: mean pass rate 0.875
wins: A=1 B=7 ties=0
p-value: 0.0703
decision: no significant difference
```

```stdin
alpha 0.5
x PF FP
```

```expected hidden
A: mean pass rate 0.500
B: mean pass rate 0.500
wins: A=0 B=0 ties=1
p-value: 1.0000
decision: no significant difference
```
:::
