---
title: "Evals & Production: Challenges"
summary: Hard eval-infrastructure problems - a results harness with exact pass@k, percentiles and infra-error accounting, LCS diffs of tool trajectories, LLM-judge calibration with Cohen's kappa and position bias, hill-climbing with a held-out split, and choosing the cheapest configuration that meets the bar.
---

These problems are the analysis layer of an eval system: the code that turns thousands of result rows into
the few numbers a decision rests on. Getting them exactly right matters more than it seems; a mean that
silently includes timeouts, or a percentile computed two different ways, is how teams ship regressions with
confidence. All arithmetic that can be exact should be.

## Warm-up: predict the output

:::quiz
A case has 6 attempts: 2 passed, 3 failed and 1 hit an API timeout (an infrastructure error). What is its
unbiased pass@2?

- [ ] 1 - C(4, 2) / C(6, 2) = 0.6
- [x] 1 - C(3, 2) / C(5, 2) = 0.7
- [ ] 2/6 ≈ 0.333
- [ ] 2/5 = 0.4

The timeout is not a scored attempt, so `n = 5` and `c = 2`: `1 - 3/10 = 0.7`. Counting it as a failure
(`n = 6`, four failures) would give 0.6 and punish the agent for the network.
:::

:::quiz
A human and an LLM judge each label 10 outputs. Both say "pass" on 9 of them, and they agree on 8 of the 10
cases. What is Cohen's kappa?

- [ ] 0.8
- [ ] 0.0
- [x] about -0.11
- [ ] 1.0

Observed agreement is 0.8. Chance agreement is `0.9 * 0.9 + 0.1 * 0.1 = 0.82`, so kappa is
`(0.8 - 0.82) / (1 - 0.82) ≈ -0.11`: worse than chance. With labels this lopsided, raw agreement says almost
nothing; that's why kappa exists.
:::

## Problems

:::exercise Eval results harness {hard}
Summarise raw eval result rows: exact pass@1 and pass@k per case, latency percentiles, and cost, keeping
infrastructure failures out of the scores but in the bill.

**Input:** the first line is `k K`. Each following line is one attempt:
`CASE REP STATUS LATENCY_MS COST` where `STATUS` is `pass`, `fail`, `error` or `timeout`, and `COST` is in
micro-dollars (integers). `error` and `timeout` are infrastructure failures: they are **not scored** (they
don't count in `n`, and their latency is excluded), but their cost counts.

**Per case**, sorted by case id: `CASE: n=N c=C pass@1=X pass@K=Y`, where `pass@1 = c / n` and pass@K is the
unbiased estimator `1 - C(n-c, K) / C(n, K)`; both are printed with 4 decimals, rounded half up from the exact
fractions. If `n = 0`, print `pass@1=n/a`; if `n < K`, print `pass@K=n/a`.

**Then:**

```text
mean pass@1 = X over A cases
mean pass@K = Y over B cases
latency p50=L p90=L p99=L
cost total $T (infrastructure failures $F)
infrastructure failures: error=E timeout=T
```

The means are exact averages over the cases where the value is defined (4 decimals, half up; `n/a` when
there are none). Latency percentiles use nearest rank over scored attempts (`latency n/a` if there are none).
Costs are printed in dollars with 6 decimals.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    int k;
    std::cin >> word >> k;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

using u128 = unsigned __int128;

u128 choose(unsigned long long n, unsigned long long k) {
    if (k > n) return 0;
    u128 r = 1;
    for (unsigned long long i = 0; i < k; ++i) r = r * (n - i) / (i + 1);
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
std::string fixed4(u128 num, u128 den) {
    u128 q = (num * 20000 + den) / (2 * den);
    std::string frac = str(q % 10000);
    return str(q / 10000) + "." + std::string(4 - frac.size(), '0') + frac;
}
std::string dollars(unsigned long long micro) {
    std::string frac = std::to_string(micro % 1000000);
    return "$" + std::to_string(micro / 1000000) + "." + std::string(6 - frac.size(), '0') + frac;
}

struct Mean {
    u128 num = 0, den = 1;
    unsigned count = 0;
    void add(u128 n, u128 d) {
        num = num * d + n * den;
        den *= d;
        u128 g = gcd(num, den);
        num /= g;
        den /= g;
        ++count;
    }
    std::string text() const { return count ? fixed4(num, den * count) : std::string("n/a"); }
};

int main() {
    std::string word, id, status;
    unsigned long long k = 1, rep, latency, cost;
    std::cin >> word >> k;
    std::map<std::string, std::pair<unsigned long long, unsigned long long>> cases;   // n, c
    std::vector<unsigned long long> latencies;
    unsigned long long total = 0, infraCost = 0, errors = 0, timeouts = 0;
    while (std::cin >> id >> rep >> status >> latency >> cost) {
        total += cost;
        auto& nc = cases[id];
        if (status == "error" || status == "timeout") {
            infraCost += cost;
            ++(status == "error" ? errors : timeouts);
            continue;
        }
        ++nc.first;
        if (status == "pass") ++nc.second;
        latencies.push_back(latency);
    }
    Mean m1, mk;
    for (const auto& [name, nc] : cases) {
        auto [n, c] = nc;
        std::cout << name << ": n=" << n << " c=" << c << " pass@1=";
        if (n == 0) std::cout << "n/a";
        else {
            std::cout << fixed4(c, n);
            m1.add(c, n);
        }
        std::cout << " pass@" << k << '=';
        if (n < k || n == 0) std::cout << "n/a";
        else {
            u128 den = choose(n, k), num = den - choose(n - c, k);
            u128 g = gcd(num, den);
            std::cout << fixed4(num / g, den / g);
            mk.add(num / g, den / g);
        }
        std::cout << '\n';
    }
    std::cout << "mean pass@1 = " << m1.text() << " over " << m1.count << " cases\n";
    std::cout << "mean pass@" << k << " = " << mk.text() << " over " << mk.count << " cases\n";
    if (latencies.empty()) {
        std::cout << "latency n/a\n";
    } else {
        std::sort(latencies.begin(), latencies.end());
        auto pct = [&](unsigned long long p) {
            unsigned long long n = latencies.size(), rank = (p * n + 99) / 100;
            return latencies[std::max(1ULL, rank) - 1];
        };
        std::cout << "latency p50=" << pct(50) << " p90=" << pct(90) << " p99=" << pct(99) << '\n';
    }
    std::cout << "cost total " << dollars(total) << " (infrastructure failures " << dollars(infraCost) << ")\n";
    std::cout << "infrastructure failures: error=" << errors << " timeout=" << timeouts << '\n';
}
```

```hint
Accumulate per case `(n, c)` in a `std::map` (sorted by id). Infrastructure failures touch only the cost
totals and their counters.
```

```hint
For exact means, keep a running fraction `num / den`, reduce it with the gcd after each addition, and divide
by the count at the end.
```

```stdin
k 3
login 1 pass 4100 21000
login 2 pass 3900 20500
login 3 fail 9800 40000
login 4 pass 4300 22000
refund 1 fail 7000 35000
refund 2 timeout 60000 12000
refund 3 pass 6100 30000
refund 4 fail 5200 28000
search 1 error 0 0
search 2 pass 2500 9000
```

```expected
login: n=4 c=3 pass@1=0.7500 pass@3=1.0000
refund: n=3 c=1 pass@1=0.3333 pass@3=1.0000
search: n=1 c=1 pass@1=1.0000 pass@3=n/a
mean pass@1 = 0.6944 over 3 cases
mean pass@3 = 1.0000 over 2 cases
latency p50=4300 p90=9800 p99=9800
cost total $0.217500 (infrastructure failures $0.012000)
infrastructure failures: error=1 timeout=1
```

```stdin
k 2
a 1 error 10 5
a 2 timeout 20 7
```

```expected
a: n=0 c=0 pass@1=n/a pass@2=n/a
mean pass@1 = n/a over 0 cases
mean pass@2 = n/a over 0 cases
latency n/a
cost total $0.000012 (infrastructure failures $0.000012)
infrastructure failures: error=1 timeout=1
```

```stdin
k 2
x 1 pass 100 1
x 2 pass 200 1
y 1 fail 300 1
y 2 fail 400 1
y 3 fail 500 1
z 1 pass 50 999999
```

```expected hidden
x: n=2 c=2 pass@1=1.0000 pass@2=1.0000
y: n=3 c=0 pass@1=0.0000 pass@2=0.0000
z: n=1 c=1 pass@1=1.0000 pass@2=n/a
mean pass@1 = 0.6667 over 3 cases
mean pass@2 = 0.5000 over 2 cases
latency p50=200 p90=500 p99=500
cost total $1.000004 (infrastructure failures $0.000000)
infrastructure failures: error=0 timeout=0
```
:::

:::exercise Diff tool trajectories with LCS {hard}
Show how an agent's behaviour changed between a baseline run and a candidate run, case by case, as a
minimal diff of tool calls.

**Input:** cases, each starting with `=== case ID`, followed by lines `B CALL` (a call in the baseline
trajectory) and `C CALL` (a call in the candidate trajectory), in order; the two kinds may be interleaved in
the input but each keeps its own order.

**Diff:** compute a longest common subsequence (LCS) of the two call lists (calls compared as whole
strings). Print the diff by walking both lists from the start with a suffix-LCS table: if the current calls
are equal, print `  CALL` and advance both; otherwise, if dropping the baseline call keeps at least as long an
LCS as dropping the candidate call, print `- CALL` (baseline) and advance the baseline; else print `+ CALL`
(candidate) and advance the candidate. Remaining calls at the end are `-` or `+`.

**Output** per case: `ID: unchanged (N calls)` if the lists are equal, else `ID: changed (+A -R)` followed by
the diff lines. Finally `changed X of Y cases`.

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
#include <iostream>
#include <string>
#include <utility>
#include <vector>

struct Case {
    std::string id;
    std::vector<std::string> base, cand;
};

int main() {
    std::vector<Case> cases;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.rfind("=== case ", 0) == 0) cases.push_back({line.substr(9), {}, {}});
        else if (!cases.empty() && line.size() >= 2 && line[1] == ' ' && (line[0] == 'B' || line[0] == 'C'))
            (line[0] == 'B' ? cases.back().base : cases.back().cand).push_back(line.substr(2));
    }
    int changed = 0;
    for (const Case& c : cases) {
        const auto& a = c.base;
        const auto& b = c.cand;
        if (a == b) {
            std::cout << c.id << ": unchanged (" << a.size() << " calls)\n";
            continue;
        }
        ++changed;
        std::size_t n = a.size(), m = b.size();
        std::vector<std::vector<int>> L(n + 1, std::vector<int>(m + 1, 0));   // L[i][j] = LCS of a[i..], b[j..]
        for (std::size_t i = n; i-- > 0;)
            for (std::size_t j = m; j-- > 0;)
                L[i][j] = a[i] == b[j] ? L[i + 1][j + 1] + 1 : std::max(L[i + 1][j], L[i][j + 1]);
        std::vector<std::string> out;
        int adds = 0, removes = 0;
        std::size_t i = 0, j = 0;
        while (i < n || j < m) {
            if (i < n && j < m && a[i] == b[j]) {
                out.push_back("  " + a[i]);
                ++i;
                ++j;
            } else if (j == m || (i < n && L[i + 1][j] >= L[i][j + 1])) {
                out.push_back("- " + a[i++]);
                ++removes;
            } else {
                out.push_back("+ " + b[j++]);
                ++adds;
            }
        }
        std::cout << c.id << ": changed (+" << adds << " -" << removes << ")\n";
        for (const auto& o : out) std::cout << o << '\n';
    }
    std::cout << "changed " << changed << " of " << cases.size() << " cases\n";
}
```

```hint
Build the table of suffix LCS lengths, `L[i][j]` for `a[i..]` and `b[j..]`, from the bottom-right corner;
then the walk from `(0, 0)` can decide each step by comparing `L[i+1][j]` with `L[i][j+1]`.
```

```hint
The tie-break (prefer `-` when both choices keep the LCS) makes the output deterministic. Without a fixed rule
two correct diffs can differ, and a test can't compare them.
```

```stdin
=== case fix-null-check
B grep NullPointer
B read_file src/a.java
B edit_file src/a.java
B run_tests
C grep NullPointer
C read_file src/a.java
C read_file src/b.java
C edit_file src/a.java
C run_tests
=== case rename
B read_file x
C read_file x
=== case flaky
B run_tests
B run_tests
B run_tests
C run_tests
C edit_file y
```

```expected
fix-null-check: changed (+1 -0)
  grep NullPointer
  read_file src/a.java
+ read_file src/b.java
  edit_file src/a.java
  run_tests
rename: unchanged (1 calls)
flaky: changed (+1 -2)
  run_tests
- run_tests
- run_tests
+ edit_file y
changed 2 of 3 cases
```

```stdin
=== case empty-candidate
B a
B b
=== case empty-baseline
C a
=== case both-empty
=== case swap
B x
B y
C y
C x
```

```expected hidden
empty-candidate: changed (+0 -2)
- a
- b
empty-baseline: changed (+1 -0)
+ a
both-empty: unchanged (0 calls)
swap: changed (+1 -1)
- x
  y
+ x
changed 3 of 4 cases
```

```stdin
=== case interleaved
C b
B a
C c
B b
B c
```

```expected hidden
interleaved: changed (+0 -1)
- a
  b
  c
changed 1 of 1 cases
```
:::

:::exercise Calibrate an LLM judge {hard}
Before trusting an LLM judge, measure it against human labels and test it for position bias.

**Input** lines, in any order:

- `human ID pass|fail` and `judge ID pass|fail`: labels for the same outputs
- `pair ID W1 W2`: a pairwise comparison judged twice with the candidates' order swapped; `W1` is the
  position the judge preferred (`first` or `second`) in the original order and `W2` in the swapped order
- `require AGREEMENT KAPPA BIAS`: thresholds (decimals): the minimum agreement, the minimum kappa, and the
  maximum share of position-inconsistent pairs

**Labels:** only ids with both a human and a judge label are scored; print `unpaired ID` for the others
(sorted by id). For scored ids, in id order, print `disagree ID: human=H judge=J` for every disagreement.
Then with `n` scored ids, `po` = agreements / n, and
`pe = (human_pass * judge_pass + human_fail * judge_fail) / n^2`, print

```text
agreement A/N = X.XXX
kappa = Y.YYY
```

where `kappa = (po - pe) / (1 - pe)` is printed with 3 decimals, rounded half away from zero (negative values
keep their sign), or `n/a` if `pe = 1` or `n = 0`; agreement is `n/a` too when `n = 0`.

**Pairs:** a pair is consistent if `W1 != W2` (the judge preferred the same candidate both times). An
inconsistent pair with `first first` is a first-position bias, with `second second` a second-position bias.
Print `position: consistent C/P, first-bias F, second-bias S` (or `position: no pairs`).

**Verdict:** `judge usable` if agreement >= `AGREEMENT`, kappa >= `KAPPA` and inconsistent pairs / P <= `BIAS`
(all compared exactly; with no pairs the bias check passes; `n/a` values fail their check). Otherwise
`judge needs work:` followed by the failed checks, comma-separated, from `agreement`, `kappa`,
`position bias`.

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
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

using i128 = __int128;

// "0.85" -> 85/100
void parseDecimal(const std::string& s, i128& num, i128& den) {
    num = 0;
    den = 1;
    bool dot = false;
    for (char c : s) {
        if (c == '.') { dot = true; continue; }
        num = num * 10 + (c - '0');
        if (dot) den *= 10;
    }
}

std::string str(i128 v) {
    std::string s = v ? "" : "0";
    for (; v; v /= 10) s.insert(s.begin(), static_cast<char>('0' + static_cast<int>(v % 10)));
    return s;
}

// num/den (den > 0) with 3 decimals, half away from zero
std::string fixed3(i128 num, i128 den) {
    bool neg = num < 0;
    if (neg) num = -num;
    i128 q = (num * 2000 + den) / (2 * den);
    std::string frac = str(q % 1000);
    return std::string(neg && q ? "-" : "") + str(q / 1000) + "." + std::string(3 - frac.size(), '0') + frac;
}

int main() {
    std::map<std::string, std::string> human, judge;
    std::vector<std::pair<std::string, std::string>> pairs;
    std::string reqA = "1", reqK = "1", reqB = "0";
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, a, b, c;
        if (!(in >> kind)) continue;
        if (kind == "human" && in >> a >> b) human[a] = b;
        else if (kind == "judge" && in >> a >> b) judge[a] = b;
        else if (kind == "pair" && in >> a >> b >> c) pairs.emplace_back(b, c);
        else if (kind == "require") in >> reqA >> reqK >> reqB;
    }
    std::map<std::string, bool> ids;
    for (const auto& [id, v] : human) ids[id] = judge.count(id) > 0;
    for (const auto& [id, v] : judge) ids[id] = human.count(id) > 0;
    for (const auto& [id, both] : ids)
        if (!both) std::cout << "unpaired " << id << '\n';
    i128 n = 0, agree = 0, hp = 0, jp = 0;
    for (const auto& [id, both] : ids) {
        if (!both) continue;
        ++n;
        const std::string& h = human[id];
        const std::string& j = judge[id];
        hp += h == "pass";
        jp += j == "pass";
        if (h == j) ++agree;
        else std::cout << "disagree " << id << ": human=" << h << " judge=" << j << '\n';
    }
    bool agreeOk = false, kappaOk = false;
    i128 an, ad, kn, kd;
    parseDecimal(reqA, an, ad);
    parseDecimal(reqK, kn, kd);
    if (n == 0) {
        std::cout << "agreement 0/0 = n/a\nkappa = n/a\n";
    } else {
        std::cout << "agreement " << str(agree) << '/' << str(n) << " = " << fixed3(agree, n) << '\n';
        agreeOk = agree * ad >= an * n;
        // po = agree/n, pe = (hp*jp + (n-hp)*(n-jp)) / n^2  ->  kappa = (agree*n - E) / (n^2 - E)
        i128 e = hp * jp + (n - hp) * (n - jp);
        i128 num = agree * n - e, den = n * n - e;
        if (den == 0) {
            std::cout << "kappa = n/a\n";
        } else {
            std::cout << "kappa = " << fixed3(num, den) << '\n';
            kappaOk = num * kd >= kn * den;   // den > 0 here
        }
    }
    int consistent = 0, firstBias = 0, secondBias = 0;
    for (const auto& [w1, w2] : pairs) {
        if (w1 != w2) ++consistent;
        else if (w1 == "first") ++firstBias;
        else ++secondBias;
    }
    bool biasOk = true;
    if (pairs.empty()) {
        std::cout << "position: no pairs\n";
    } else {
        std::cout << "position: consistent " << consistent << '/' << pairs.size() << ", first-bias " << firstBias << ", second-bias "
                  << secondBias << '\n';
        i128 bn, bd;
        parseDecimal(reqB, bn, bd);
        i128 bad = firstBias + secondBias, p = static_cast<i128>(pairs.size());
        biasOk = bad * bd <= bn * p;
    }
    if (agreeOk && kappaOk && biasOk) {
        std::cout << "judge usable\n";
    } else {
        std::string why;
        if (!agreeOk) why += "agreement";
        if (!kappaOk) why += std::string(why.empty() ? "" : ", ") + "kappa";
        if (!biasOk) why += std::string(why.empty() ? "" : ", ") + "position bias";
        std::cout << "judge needs work: " << why << '\n';
    }
}
```

```hint
Kappa can be computed exactly: with `E = hp*jp + (n-hp)*(n-jp)`, `kappa = (agree*n - E) / (n*n - E)`. That
keeps everything in integers, including the threshold comparisons (cross-multiply instead of dividing).
```

```hint
Rounding half away from zero for a negative value: round the absolute value, then put the sign back (and
don't print `-0.000`).
```

```stdin
require 0.85 0.6 0.1
human c1 pass
human c2 pass
human c3 fail
human c4 fail
human c5 pass
human c6 fail
human c7 pass
human c8 pass
human c9 fail
human c10 pass
judge c1 pass
judge c2 pass
judge c3 fail
judge c4 pass
judge c5 pass
judge c6 fail
judge c7 pass
judge c8 pass
judge c9 fail
judge c10 pass
judge c11 fail
pair p1 first second
pair p2 second first
pair p3 first first
pair p4 first second
pair p5 second first
pair p6 first second
pair p7 second first
pair p8 first second
pair p9 second first
pair p10 first second
```

```expected
unpaired c11
disagree c4: human=fail judge=pass
agreement 9/10 = 0.900
kappa = 0.783
position: consistent 9/10, first-bias 1, second-bias 0
judge usable
```

```stdin
require 0.9 0.7 0.2
human a pass
human b pass
human c pass
human d pass
human e pass
human f pass
human g pass
human h pass
human i pass
human j fail
judge a pass
judge b pass
judge c pass
judge d pass
judge e pass
judge f pass
judge g pass
judge h pass
judge i fail
judge j pass
pair q1 first first
pair q2 second second
pair q3 first second
```

```expected
disagree i: human=pass judge=fail
disagree j: human=fail judge=pass
agreement 8/10 = 0.800
kappa = -0.111
position: consistent 1/3, first-bias 1, second-bias 1
judge needs work: agreement, kappa, position bias
```

```stdin
require 0.5 0.0 0.0
human x pass
judge x pass
human y pass
judge y pass
```

```expected hidden
agreement 2/2 = 1.000
kappa = n/a
position: no pairs
judge needs work: kappa
```

```stdin
require 0.5 0.0 0.5
judge only fail
```

```expected hidden
unpaired only
agreement 0/0 = n/a
kappa = n/a
position: no pairs
judge needs work: agreement, kappa
```
:::

:::exercise Hill-climb with a held-out split {hard}
You tried several prompt variants. Pick one on the training cases and check whether its gain holds on the
held-out cases.

**Input:**

- `train_percent P` and `overfit TRAIN_GAIN TEST_GAIN` (gains in percentage points, decimals)
- `variant NAME` lines: the first one listed is the **baseline**
- `result VARIANT CASE pass|fail`: every variant has exactly one result for every case

**Split:** a case is in train if `fnv1a(CASE) % 100 < P` (32-bit FNV-1a over the id's bytes), else in test.

**Output:** for each variant in input order, `NAME: train X (a/b), test Y (c/d)` with the pass rates as
decimals with 3 digits (rounded half up; `n/a` if the set is empty). Then:

- `selected: NAME`: the variant with the highest train pass rate (ties: earliest listed)
- `train gain: G pts, test gain: H pts`: the selected variant's pass-rate differences from the baseline, in
  percentage points with a sign and one decimal (rounded half away from zero; `+0.0` for no change), or `n/a`
  for an empty set
- `verdict: overfit` if the train gain is at least `TRAIN_GAIN` and the test gain is less than `TEST_GAIN`;
  `verdict: baseline kept` if the selected variant is the baseline; otherwise `verdict: gain holds`. An `n/a`
  gain counts as 0.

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
#include <cstdint>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

using i128 = __int128;

std::uint32_t fnv1a(const std::string& s) {
    std::uint32_t h = 2166136261u;
    for (unsigned char c : s) {
        h ^= c;
        h *= 16777619u;
    }
    return h;
}

std::string str(i128 v) {
    std::string s = v ? "" : "0";
    for (; v; v /= 10) s.insert(s.begin(), static_cast<char>('0' + static_cast<int>(v % 10)));
    return s;
}

// num/den, `digits` decimals, half away from zero, optional explicit plus sign
std::string fixedN(i128 num, i128 den, int digits, bool plus) {
    bool neg = num < 0;
    if (neg) num = -num;
    i128 scale = 1;
    for (int i = 0; i < digits; ++i) scale *= 10;
    i128 q = (num * scale * 2 + den) / (2 * den);
    std::string frac = str(q % scale);
    std::string sign = neg && q ? "-" : (plus ? "+" : "");
    return sign + str(q / scale) + "." + std::string(static_cast<std::size_t>(digits) - frac.size(), '0') + frac;
}

void parseDecimal(const std::string& s, i128& num, i128& den) {
    num = 0;
    den = 1;
    bool dot = false, neg = false;
    for (char c : s) {
        if (c == '-') { neg = true; continue; }
        if (c == '.') { dot = true; continue; }
        num = num * 10 + (c - '0');
        if (dot) den *= 10;
    }
    if (neg) num = -num;
}

int main() {
    unsigned percent = 0;
    std::string trainGainS = "0", testGainS = "0";
    std::vector<std::string> variants;
    std::map<std::string, std::map<std::string, bool>> results;   // variant -> case -> pass
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "train_percent") in >> percent;
        else if (kind == "overfit") in >> trainGainS >> testGainS;
        else if (kind == "variant") {
            std::string v;
            in >> v;
            variants.push_back(v);
        } else if (kind == "result") {
            std::string v, c, r;
            in >> v >> c >> r;
            results[v][c] = r == "pass";
        }
    }
    struct Rates {
        i128 trainPass = 0, trainN = 0, testPass = 0, testN = 0;
    };
    std::vector<Rates> rates;
    for (const auto& v : variants) {
        Rates r;
        for (const auto& [c, pass] : results[v]) {
            bool train = fnv1a(c) % 100 < percent;
            (train ? r.trainN : r.testN) += 1;
            if (pass) (train ? r.trainPass : r.testPass) += 1;
        }
        rates.push_back(r);
        auto rate = [](i128 p, i128 n) { return n ? fixedN(p, n, 3, false) : std::string("n/a"); };
        std::cout << v << ": train " << rate(r.trainPass, r.trainN) << " (" << str(r.trainPass) << '/' << str(r.trainN) << "), test "
                  << rate(r.testPass, r.testN) << " (" << str(r.testPass) << '/' << str(r.testN) << ")\n";
    }
    std::size_t best = 0;
    for (std::size_t i = 1; i < rates.size(); ++i)
        if (rates[i].trainN && rates[i].trainPass * rates[best].trainN > rates[best].trainPass * rates[i].trainN) best = i;
    std::cout << "selected: " << variants[best] << '\n';
    // gain in points = (p_v/n - p_b/n) * 100 = 100 * (p_v - p_b) / n  (same n for every variant)
    auto gain = [](i128 pv, i128 pb, i128 n, i128& num, i128& den) {
        num = 100 * (pv - pb);
        den = n;
    };
    i128 gTrN = 0, gTrD = 1, gTeN = 0, gTeD = 1;
    const Rates& s = rates[best];
    const Rates& b = rates[0];
    std::string trainText = "n/a", testText = "n/a";
    if (s.trainN) {
        gain(s.trainPass, b.trainPass, s.trainN, gTrN, gTrD);
        trainText = fixedN(gTrN, gTrD, 1, true);
    }
    if (s.testN) {
        gain(s.testPass, b.testPass, s.testN, gTeN, gTeD);
        testText = fixedN(gTeN, gTeD, 1, true);
    }
    std::cout << "train gain: " << trainText << " pts, test gain: " << testText << " pts\n";
    i128 tgN, tgD, egN, egD;
    parseDecimal(trainGainS, tgN, tgD);
    parseDecimal(testGainS, egN, egD);
    bool trainBig = gTrN * tgD >= tgN * gTrD;
    bool testSmall = gTeN * egD < egN * gTeD;
    if (best == 0) std::cout << "verdict: baseline kept\n";
    else if (trainBig && testSmall) std::cout << "verdict: overfit\n";
    else std::cout << "verdict: gain holds\n";
}
```

```hint
Every variant is scored on the same cases, so the train (and test) denominators are equal across variants;
the gain in points is simply `100 * (passes_variant - passes_baseline) / n`.
```

```hint
Compare fractions by cross-multiplying, including against the thresholds, to keep everything exact.
```

```stdin
train_percent 70
overfit 5 1
variant base
variant v2
result base refund-001 pass
result base refund-002 fail
result base refund-003 fail
result base shipping-014 fail
result base shipping-015 pass
result base login-7 fail
result v2 refund-001 pass
result v2 refund-002 pass
result v2 refund-003 fail
result v2 shipping-014 pass
result v2 shipping-015 pass
result v2 login-7 fail
```

```expected
base: train 0.400 (2/5), test 0.000 (0/1)
v2: train 0.800 (4/5), test 0.000 (0/1)
selected: v2
train gain: +40.0 pts, test gain: +0.0 pts
verdict: overfit
```

```stdin
train_percent 70
overfit 5 1
variant base
variant v2
variant v3
result base refund-001 fail
result base refund-002 fail
result base refund-003 pass
result base shipping-014 fail
result v2 refund-001 pass
result v2 refund-002 fail
result v2 refund-003 fail
result v2 shipping-014 pass
result v3 refund-001 pass
result v3 refund-002 fail
result v3 refund-003 pass
result v3 shipping-014 pass
```

```expected
base: train 0.000 (0/3), test 1.000 (1/1)
v2: train 0.667 (2/3), test 0.000 (0/1)
v3: train 0.667 (2/3), test 1.000 (1/1)
selected: v2
train gain: +66.7 pts, test gain: -100.0 pts
verdict: overfit
```

```stdin
train_percent 100
overfit 1 1
variant a
variant b
result a k1 pass
result b k1 pass
```

```expected hidden
a: train 1.000 (1/1), test n/a (0/0)
b: train 1.000 (1/1), test n/a (0/0)
selected: a
train gain: +0.0 pts, test gain: n/a pts
verdict: baseline kept
```
:::

:::exercise Cheapest configuration that meets the bar {hard}
You ran the same eval under several configurations (model and effort combinations). Pick the one with the
lowest **cost per solved task** among those that meet the pass-rate target.

**Input:** `target PCT` (a percentage, integer), then lines `run CONFIG CASE pass|fail COST` (one per attempt;
`COST` in micro-dollars).

**Per configuration**, in name order:

```text
CONFIG: pass X.X% (P/N), cost/solved $C, p90 run cost $Q
```

- pass rate as a percentage with one decimal, rounded half up from the exact fraction
- cost per solved task = total cost / passes, in dollars with 6 decimals, rounded half up from the exact
  fraction (`n/a` if there are no passes)
- p90 run cost: nearest-rank 90th percentile of the per-attempt costs, in dollars with 6 decimals

**Choice:** among configurations whose pass rate is at least the target (compared exactly), the lowest cost per
solved task (compared exactly); ties go to the higher pass rate, then the name. Print `choice: CONFIG`, or
`choice: none meets the target`.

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
#include <sstream>
#include <string>
#include <vector>

using u128 = unsigned __int128;

std::string str(u128 v) {
    std::string s = v ? "" : "0";
    for (; v; v /= 10) s.insert(s.begin(), static_cast<char>('0' + static_cast<int>(v % 10)));
    return s;
}

// num/den rounded half up to `digits` decimals
std::string fixedN(u128 num, u128 den, int digits) {
    u128 scale = 1;
    for (int i = 0; i < digits; ++i) scale *= 10;
    u128 q = (num * scale * 2 + den) / (2 * den);
    std::string frac = str(q % scale);
    return str(q / scale) + "." + std::string(static_cast<std::size_t>(digits) - frac.size(), '0') + frac;
}

struct Config {
    unsigned long long passes = 0, runs = 0, cost = 0;
    std::vector<unsigned long long> costs;
};

int main() {
    unsigned long long target = 0;
    std::map<std::string, Config> configs;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "target") {
            in >> target;
        } else if (kind == "run") {
            std::string cfg, cs, result;
            unsigned long long cost;
            in >> cfg >> cs >> result >> cost;
            Config& c = configs[cfg];
            ++c.runs;
            c.passes += result == "pass";
            c.cost += cost;
            c.costs.push_back(cost);
        }
    }
    const std::string* best = nullptr;
    for (auto& [name, c] : configs) {
        std::sort(c.costs.begin(), c.costs.end());
        unsigned long long rank = (90 * c.costs.size() + 99) / 100;
        std::cout << name << ": pass " << fixedN(static_cast<u128>(c.passes) * 100, c.runs, 1) << "% (" << c.passes << '/' << c.runs
                  << "), cost/solved " << (c.passes ? "$" + fixedN(c.cost, static_cast<u128>(c.passes) * 1000000, 6) : std::string("n/a"))
                  << ", p90 run cost $" << fixedN(c.costs[rank - 1], 1000000, 6) << '\n';
        bool meets = c.passes * 100 >= target * c.runs;
        if (!meets || c.passes == 0) continue;
        if (!best) {
            best = &name;
            continue;
        }
        const Config& b = configs[*best];
        u128 lhs = static_cast<u128>(c.cost) * b.passes, rhs = static_cast<u128>(b.cost) * c.passes;
        u128 rateL = static_cast<u128>(c.passes) * b.runs, rateR = static_cast<u128>(b.passes) * c.runs;
        if (lhs < rhs || (lhs == rhs && rateL > rateR)) best = &name;
    }
    std::cout << "choice: " << (best ? *best : std::string("none meets the target")) << '\n';
}
```

```hint
Compare costs per solved task `costA / passesA < costB / passesB` as `costA * passesB < costB * passesA`;
no division, no rounding.
```

```hint
Iterating a `std::map` visits configurations by name, so "ties go to the name" happens automatically if you
only replace the current best on a strictly better candidate.
```

```stdin
target 80
run large-high c1 pass 90000
run large-high c2 pass 120000
run large-high c3 pass 80000
run large-high c4 pass 300000
run large-high c5 fail 410000
run large-low c1 pass 40000
run large-low c2 pass 50000
run large-low c3 pass 30000
run large-low c4 pass 150000
run large-low c5 fail 160000
run small c1 pass 9000
run small c2 fail 15000
run small c3 pass 7000
run small c4 fail 40000
run small c5 fail 52000
```

```expected
large-high: pass 80.0% (4/5), cost/solved $0.250000, p90 run cost $0.410000
large-low: pass 80.0% (4/5), cost/solved $0.107500, p90 run cost $0.160000
small: pass 40.0% (2/5), cost/solved $0.061500, p90 run cost $0.052000
choice: large-low
```

```stdin
target 100
run a x fail 10
run b x fail 5
```

```expected
a: pass 0.0% (0/1), cost/solved n/a, p90 run cost $0.000010
b: pass 0.0% (0/1), cost/solved n/a, p90 run cost $0.000005
choice: none meets the target
```

```stdin
target 50
run alpha c1 pass 100
run alpha c2 fail 100
run beta c1 pass 50
run beta c2 pass 150
run gamma c1 pass 200
```

```expected hidden
alpha: pass 50.0% (1/2), cost/solved $0.000200, p90 run cost $0.000100
beta: pass 100.0% (2/2), cost/solved $0.000100, p90 run cost $0.000150
gamma: pass 100.0% (1/1), cost/solved $0.000200, p90 run cost $0.000200
choice: beta
```
:::
