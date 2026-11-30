---
title: "Metrics: pass@k, Percentiles and Error Bars"
summary: Turning per-case results into numbers you can act on - pass rate over repeated trials, the unbiased pass@k estimator and pass^k computed exactly, latency and cost percentiles with a stated definition, and confidence intervals.
---

An eval produces per-case results; a decision needs a few numbers. Each number has a precise definition,
and getting the definition wrong (or not stating it) is how teams end up arguing about whose dashboard is
right.

## Pass rate, with repeated trials

Agents are not deterministic, so run each case **several times** (`R` repetitions). Then you can report:

- the **pass rate**: passes divided by scored attempts (attempts that errored for infrastructure reasons are
  excluded, as the first lesson argued)
- the **per-case** picture: a case that passes 3 of 5 times is a different problem from one that always
  fails

## pass@k and pass^k

Two questions sound alike but aren't:

- **pass@k**: if I sample `k` attempts, what is the probability that **at least one** passes? This fits
  settings where you can verify and pick a winner (tests that check a generated patch, best-of-k).
- **pass^k** ("pass hat k"): what is the probability that **all** `k` attempts pass? This is the reliability
  question for agents that act directly on the world, where every run counts.

Given `n` attempts of a case of which `c` passed, the unbiased estimators (introduced for pass@k in the
Codex paper, and used for pass^k by agent benchmarks such as tau-bench) are

```text
pass@k = 1 - C(n - c, k) / C(n, k)        (the chance that k attempts drawn from the n are all failures, subtracted from 1)
pass^k =     C(c, k)     / C(n, k)        (the chance that k attempts drawn are all passes)
```

with `C(a, b)` the binomial coefficient (0 when `b > a`). The tempting shortcut `1 - (1 - c/n)^k` is
**biased**: it treats the observed rate as the true rate. Compute the binomials exactly with integers (they
fit comfortably in 128 bits for the sample sizes of an eval), and average the per-case values to get the
eval's pass@k.

```cpp run
#include <iostream>

// Exact binomial coefficient for small n.
unsigned long long choose(unsigned n, unsigned k) {
    if (k > n) return 0;
    unsigned __int128 r = 1;
    for (unsigned i = 0; i < k; ++i) r = r * (n - i) / (i + 1);   // stays an integer at every step
    return static_cast<unsigned long long>(r);
}

int main() {
    unsigned n = 10, c = 3;
    for (unsigned k : {1u, 3u, 5u}) {
        double passAtK = 1.0 - static_cast<double>(choose(n - c, k)) / static_cast<double>(choose(n, k));
        double passHatK = static_cast<double>(choose(c, k)) / static_cast<double>(choose(n, k));
        std::cout << "k=" << k << "  pass@k=" << passAtK << "  pass^k=" << passHatK << '\n';
    }
}
```

```output
k=1  pass@k=0.3  pass^k=0.3
k=3  pass@k=0.708333  pass^k=0.00833333
k=5  pass@k=0.916667  pass^k=0
```

With 3 passes in 10, the agent "usually gets there in 5 tries" (92%) and is essentially never reliable 5 times
in a row (0%). Both are true; which one matters depends on how the agent is used.

## Percentiles, with a stated definition

Latency and cost per task have **long tails**: most tasks are quick and cheap, a few are slow and expensive,
and those few are what users notice and what dominates the bill. The **mean** hides this; report
**percentiles**: p50 (the median, the typical case), p90 and p99 (the tail).

There are several percentile definitions, and they give different answers on small samples, so state yours.
The **nearest-rank** definition is simple and only ever returns observed values:

```text
sort the n values ascending; the p-th percentile (0 < p <= 100) is the value at 1-based rank ceil(p / 100 * n)
```

For 10 values, p50 is the 5th smallest, p90 the 9th, and p99 the 10th (the maximum). Spreadsheets and NumPy
default to **linear interpolation** between ranks instead, which can return values that never occurred.
Neither is wrong; mixing them across dashboards is. Note also that a p99 from 20 samples is just the
maximum: tail percentiles need many samples.

## Error bars

A pass rate from 20 cases is a noisy estimate. A **confidence interval** says how noisy. For a proportion
`p = x / n`, the **Wilson score interval** behaves well even near 0% and 100% (unlike the textbook
`p ± 1.96 * sqrt(p(1 - p) / n)`, which can go below 0):

```text
z = 1.96 (95%)
centre = (p + z²/(2n)) / (1 + z²/n)
half   = z / (1 + z²/n) * sqrt(p(1 - p)/n + z²/(4n²))
interval = [centre - half, centre + half]
```

A rule of thumb from Anthropic's eval guidance: the noise floor on a pass rate is roughly `1 / sqrt(n * R)`;
25 cases with 2 repetitions give about ±14 points. If the change you're looking for is smaller than that,
you need more cases or more repetitions before the eval can see it.

:::quiz
A case was attempted `n = 4` times and passed `c = 2` times. What is the unbiased pass@2?

- [ ] 0.5
- [ ] 0.75
- [x] 5/6 ≈ 0.833
- [ ] 1.0

`1 - C(2, 2) / C(4, 2) = 1 - 1/6 = 5/6`. Of the 6 ways to pick 2 of the 4 attempts, only one picks both
failures. (The biased shortcut `1 - (1 - 0.5)^2` gives 0.75.)
:::

:::quiz
Latencies in ms: `100 120 130 150 900`. Using nearest rank, what are p50 and p90?

- [ ] 130 and 150
- [x] 130 and 900
- [ ] 280 and 900
- [ ] 125 and 750

`n = 5`. p50 is rank `ceil(2.5) = 3` (130); p90 is rank `ceil(4.5) = 5` (900). The mean, 280, describes none
of the requests.
:::

:::exercise Nearest-rank percentiles {easy}
Report latency percentiles using the nearest-rank definition.

**Input:** the first line is `p P1 P2 ...` (each `0 < P <= 100`, possibly with a decimal point, such as
`99.9`). The second line holds the latency values: non-negative integers separated by spaces (possibly
none).

**Output:** one line `pP=VALUE` per requested percentile, in input order (print `P` exactly as given), where
`VALUE` is the value at 1-based rank `ceil(P / 100 * n)` of the sorted values. Then
`n=N min=A max=B mean=M` with the mean to one decimal place. With no values, print just `no data`.

To avoid floating-point surprises, compute the rank with integers: write `P` as `NUM / 10^d` (e.g. `99.9`
is `999 / 10`) and use `ceil(NUM * n / (100 * 10^d))`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    std::getline(std::cin, line);   // p ...
}
```

```cpp solution
#include <algorithm>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string line;
    std::getline(std::cin, line);
    std::vector<std::string> ps;
    {
        std::istringstream in(line);
        std::string w;
        in >> w;
        for (std::string p; in >> p;) ps.push_back(p);
    }
    std::vector<long long> v;
    if (std::getline(std::cin, line)) {
        std::istringstream in(line);
        for (long long x; in >> x;) v.push_back(x);
    }
    if (v.empty()) {
        std::cout << "no data\n";
        return 0;
    }
    std::sort(v.begin(), v.end());
    long long n = static_cast<long long>(v.size());
    for (const auto& p : ps) {
        long long num = 0, scale = 1;
        bool afterDot = false;
        for (char c : p) {
            if (c == '.') { afterDot = true; continue; }
            num = num * 10 + (c - '0');
            if (afterDot) scale *= 10;
        }
        long long den = 100 * scale;
        long long rank = (num * n + den - 1) / den;   // ceil
        rank = std::max(1LL, std::min(rank, n));
        std::cout << 'p' << p << '=' << v[rank - 1] << '\n';
    }
    long long sum = 0;
    for (long long x : v) sum += x;
    std::cout << "n=" << n << " min=" << v.front() << " max=" << v.back() << " mean=" << std::fixed << std::setprecision(1)
              << static_cast<double>(sum) / static_cast<double>(n) << '\n';
}
```

```hint
`ceil(a / b)` for positive integers is `(a + b - 1) / b`.
```

```stdin
p 50 90 99
100 120 130 150 900
```

```expected
p50=130
p90=900
p99=900
n=5 min=100 max=900 mean=280.0
```

```stdin
p 50 90 99 99.9 100
3100 2400 9800 2600 2500 3300 41000 2700 2900 3000
```

```expected
p50=2900
p90=9800
p99=41000
p99.9=41000
p100=41000
n=10 min=2400 max=41000 mean=7330.0
```

```stdin
p 50
```

```expected hidden
no data
```

```stdin
p 1 25 50.5
7
```

```expected hidden
p1=7
p25=7
p50.5=7
n=1 min=7 max=7 mean=7.0
```
:::

:::exercise Exact pass@k and pass^k {medium}
Compute the unbiased pass@k and pass^k estimators exactly.

**Input:** one case per line: `ID n c k` with `0 <= c <= n <= 60` and `k >= 1`.

**Output:** if `k > n`: `ID: error: k > n`. Otherwise

```text
ID: pass@k=X.XXXX (A/B) pass^k=Y.YYYY
```

where `A/B` is pass@k as a reduced fraction (`0/1` and `1/1` for the extremes) and both values are rounded
half up to 4 decimal places from the exact fractions. After all cases print
`mean pass@k over N cases = X.XXXX`, the exact mean of the valid cases' pass@k values, rounded the same way (or
`mean pass@k over 0 cases = n/a`).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string id;
    long long n, c, k;
    while (std::cin >> id >> n >> c >> k) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>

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
    if (v == 0) return "0";
    std::string s;
    while (v) {
        s.insert(s.begin(), static_cast<char>('0' + static_cast<int>(v % 10)));
        v /= 10;
    }
    return s;
}

std::string fixed4(u128 num, u128 den) {
    u128 q = (num * 20000 + den) / (2 * den);   // ten-thousandths, half up
    std::string frac = str(q % 10000);
    return str(q / 10000) + "." + std::string(4 - frac.size(), '0') + frac;
}

int main() {
    std::string id;
    unsigned long long n, c, k;
    u128 sumNum = 0, sumDen = 1;
    int valid = 0;
    while (std::cin >> id >> n >> c >> k) {
        if (k > n) {
            std::cout << id << ": error: k > n\n";
            continue;
        }
        u128 total = choose(n, k);
        u128 num = total - choose(n - c, k), den = total;
        u128 g = gcd(num, den);
        num /= g;
        den /= g;
        std::cout << id << ": pass@k=" << fixed4(num, den) << " (" << str(num) << '/' << str(den) << ") pass^k="
                  << fixed4(choose(c, k), total) << '\n';
        // running exact sum of fractions
        sumNum = sumNum * den + num * sumDen;
        sumDen *= den;
        u128 h = gcd(sumNum, sumDen);
        sumNum /= h;
        sumDen /= h;
        ++valid;
    }
    std::cout << "mean pass@k over " << valid << " cases = ";
    if (valid == 0) std::cout << "n/a\n";
    else std::cout << fixed4(sumNum, sumDen * static_cast<u128>(valid)) << '\n';
}
```

```hint
`C(60, 30)` is about `1.2e17`, so an `unsigned __int128` (a GCC extension) holds the binomials and the
rounding products comfortably. Compute `C(n, k)` with `r = r * (n - i) / (i + 1)`, which is exact at every
step.
```

```hint
Rounding half up to 4 decimals from `num / den`: `(num * 20000 + den) / (2 * den)` gives the value in
ten-thousandths.
```

```hint
Keep the running sum for the mean as a reduced fraction too; dividing by the number of cases at the end
keeps it exact.
```

```stdin
easy 10 9 1
mid 10 3 3
hard 10 0 5
coin 4 2 2
```

```expected
easy: pass@k=0.9000 (9/10) pass^k=0.9000
mid: pass@k=0.7083 (17/24) pass^k=0.0083
hard: pass@k=0.0000 (0/1) pass^k=0.0000
coin: pass@k=0.8333 (5/6) pass^k=0.1667
mean pass@k over 4 cases = 0.6104
```

```stdin
big 60 30 30
all 5 5 5
tiny 1 1 2
one 1 0 1
```

```expected hidden
big: pass@k=1.0000 (118264581564861423/118264581564861424) pass^k=0.0000
all: pass@k=1.0000 (1/1) pass^k=1.0000
tiny: error: k > n
one: pass@k=0.0000 (0/1) pass^k=0.0000
mean pass@k over 3 cases = 0.6667
```
:::

:::exercise Pass rate with a 95% interval {medium}
Report pass rates per tag with Wilson score intervals.

**Input:** one scored attempt per line: `CASE TAG pass|fail`.

**Output:** for each tag in alphabetical order, then for all attempts together (labelled `overall`):

```text
TAG: X/N = P [LO, HI]
```

where `P = X / N` and `[LO, HI]` is the 95% Wilson score interval with `z = 1.96` (formula in the lesson),
all three printed with exactly 3 decimal places (`std::fixed`, `std::setprecision(3)`), and the interval
clamped to `[0, 1]`. With no input at all, print `overall: no data`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string id, tag, result;
    while (std::cin >> id >> tag >> result) {
    }
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <iomanip>
#include <iostream>
#include <map>
#include <string>
#include <utility>

void report(const std::string& name, long long x, long long n) {
    const double z = 1.96;
    double p = static_cast<double>(x) / static_cast<double>(n);
    double nn = static_cast<double>(n);
    double denom = 1 + z * z / nn;
    double centre = (p + z * z / (2 * nn)) / denom;
    double half = z / denom * std::sqrt(p * (1 - p) / nn + z * z / (4 * nn * nn));
    double lo = std::max(0.0, centre - half), hi = std::min(1.0, centre + half);
    std::cout << name << ": " << x << '/' << n << " = " << std::fixed << std::setprecision(3) << p << " [" << lo << ", " << hi << "]\n";
}

int main() {
    std::map<std::string, std::pair<long long, long long>> tags;
    long long x = 0, n = 0;
    std::string id, tag, result;
    while (std::cin >> id >> tag >> result) {
        bool pass = result == "pass";
        tags[tag].first += pass;
        tags[tag].second += 1;
        x += pass;
        ++n;
    }
    if (n == 0) {
        std::cout << "overall: no data\n";
        return 0;
    }
    for (const auto& [t, v] : tags) report(t, v.first, v.second);
    report("overall", x, n);
}
```

```hint
Follow the formula literally with `double`s; `std::sqrt` is in `<cmath>`. Clamp with `std::max(0.0, ...)` and
`std::min(1.0, ...)`.
```

```stdin
c1 refunds pass
c2 refunds pass
c3 refunds fail
c4 refunds pass
c5 shipping pass
c6 shipping fail
c7 shipping fail
c8 refunds pass
```

```expected
refunds: 4/5 = 0.800 [0.376, 0.964]
shipping: 1/3 = 0.333 [0.061, 0.792]
overall: 5/8 = 0.625 [0.306, 0.863]
```

```stdin
a t pass
b t pass
c t pass
d u fail
```

```expected
t: 3/3 = 1.000 [0.438, 1.000]
u: 0/1 = 0.000 [0.000, 0.793]
overall: 3/4 = 0.750 [0.301, 0.954]
```

```stdin
```

```expected hidden
overall: no data
```
:::
