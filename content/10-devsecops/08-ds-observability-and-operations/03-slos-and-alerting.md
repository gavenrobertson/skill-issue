---
title: SLOs, Error Budgets and Alerting
summary: Choosing SLIs, setting SLOs and error budgets, burn rate as the unit of urgency, multi-window multi-burn-rate alerts that are both fast and quiet, alerting on symptoms, and keeping on-call humane.
---

"Is the service healthy?" needs a number that matches what users experience, a target for that number, and
alerts that fire when the target is genuinely at risk, and not otherwise. That is what SLIs, SLOs and
burn-rate alerting provide.

## SLIs, SLOs and SLAs

- A **Service Level Indicator** is a ratio of **good events to valid events**, measured as close to the user
  as possible: the fraction of HTTP requests that returned a non-5xx status, or that completed in under
  300 ms; the fraction of queue messages processed within a minute.
- A **Service Level Objective** is a target for an SLI over a window: "99.9% of requests succeed, measured
  over 30 days".
- A **Service Level Agreement** is a contract with consequences (credits, penalties), and is normally looser
  than the internal SLO so that you notice problems before they cost money.

100% is the wrong target: it is unachievable, makes every change risky, and users can't tell 99.99% from
100% through their own flaky Wi-Fi. Pick the lowest target that keeps users happy.

## Error budgets

The **error budget** is what the SLO allows to fail: `1 - SLO`. At 99.9% over 30 days and 10 million
requests, 10,000 requests may fail. The budget turns reliability into a shared, quantitative decision:

- budget left: ship features, run experiments, do risky migrations;
- budget burning fast: stop and fix; an **error budget policy** agreed in advance (feature freeze, focus on
  reliability work) avoids arguing about it during an incident.

## Burn rate

The **burn rate** is how fast you're spending the budget compared to the sustainable pace:

```text
burn rate = observed error ratio / (1 - SLO)
```

A burn rate of 1 uses exactly the whole budget by the end of the window. A burn rate of 14.4 for one hour
uses `14.4 / 720` = 2% of a 30-day budget (720 hours); sustained, it would empty the budget in 50 hours.

```cpp run
#include <iostream>

int main() {
    const long windowHours = 30 * 24;
    for (long burnTenths : {10L, 20L, 60L, 144L, 360L}) {
        long hoursToEmpty10 = windowHours * 100 / burnTenths;   // tenths of an hour, exact integer math
        long pctPerHour100 = 100 * 100 * burnTenths / 10 / windowHours;   // hundredths of a percent per hour
        std::cout << "burn " << burnTenths / 10 << '.' << burnTenths % 10 << ": budget gone in "
                  << hoursToEmpty10 / 10 << '.' << hoursToEmpty10 % 10 << " h, "
                  << pctPerHour100 / 100 << '.' << (pctPerHour100 % 100 < 10 ? "0" : "") << pctPerHour100 % 100 << "% of budget per hour\n";
    }
}
```

```output
burn 1.0: budget gone in 720.0 h, 0.13% of budget per hour
burn 2.0: budget gone in 360.0 h, 0.27% of budget per hour
burn 6.0: budget gone in 120.0 h, 0.83% of budget per hour
burn 14.4: budget gone in 50.0 h, 2.00% of budget per hour
burn 36.0: budget gone in 20.0 h, 5.00% of budget per hour
```

## Multi-window, multi-burn-rate alerts

Naive alerts are either **slow** ("error ratio over 30 days above 0.1%": fires days late) or **noisy** ("error
ratio over 5 minutes above 0.1%": fires on every blip). The approach from Google's SRE workbook combines:

- **several burn-rate thresholds**: a high burn rate pages someone immediately; a lower sustained burn rate
  opens a ticket;
- **two windows per alert**: a **long** window proves the problem is significant (not a blip), and a **short**
  window (about 1/12 of the long one) proves it is **still happening**, so the alert resolves quickly after
  the problem is fixed instead of staying red for an hour.

| Severity | Burn rate | Long window | Short window | Budget consumed when it fires |
| --- | --- | --- | --- | --- |
| page | 14.4 | 1 h | 5 min | 2% |
| page | 6 | 6 h | 30 min | 5% |
| ticket | 1 | 3 days | 6 h | 10% |

```yaml
# Prometheus alert (recording rules for the error ratios omitted)
- alert: CheckoutErrorBudgetBurn
  expr: |
    (job:slo_errors_per_request:ratio_rate1h{job="checkout"} > (14.4 * 0.001)
     and job:slo_errors_per_request:ratio_rate5m{job="checkout"} > (14.4 * 0.001))
    or
    (job:slo_errors_per_request:ratio_rate6h{job="checkout"} > (6 * 0.001)
     and job:slo_errors_per_request:ratio_rate30m{job="checkout"} > (6 * 0.001))
  labels: {severity: page}
  annotations:
    summary: "Checkout is burning its error budget fast"
    runbook_url: "https://runbooks.example.com/checkout/error-budget"
```

Tools such as Sloth and Pyrra generate these rules from a short SLO definition.

## Alerting that people trust

- **Page on symptoms, not causes.** "Checkout error budget burning" is a symptom users feel. "CPU at 90%" or
  "one pod restarted" is a cause that may not matter; put it on a dashboard or in a ticket.
- Every page must be **actionable** and link to a **runbook**. If the right response is "wait and see", it
  shouldn't page.
- Track alert quality: pages per shift, fraction acted on, time to acknowledge. Delete or fix alerts nobody
  acts on; alert fatigue is how real incidents get missed.
- Watch the **watchers**: alert when metrics stop arriving (`absent()`), or your monitoring silently fails
  along with the service.

:::quiz
SLO 99.9%. Over the last hour the error ratio was 0.72%. What is the burn rate, and does the 1 h / 5 min page
(threshold 14.4) fire if the last 5 minutes were at 2%?

- [ ] 0.72, no
- [ ] 7.2, no
- [x] 7.2: the long window is below 14.4, so no page from this rule
- [ ] 20, yes

0.0072 / 0.001 = 7.2. Both windows must exceed the threshold; the short one does (20), but the long one
doesn't. The 6 h / 30 min rule (threshold 6) might, depending on the last 6 hours.
:::

:::quiz
Why does the multi-window alert include a short window at all?

- [ ] To fire faster when an outage starts
- [x] So that the alert stops firing soon after the problem is fixed
- [ ] To reduce the number of time series
- [ ] Because the long window can't be computed in PromQL

The long window keeps the high error ratio "in memory" for up to an hour after a fix; requiring the short
window too lets the alert resolve within minutes.
:::

:::exercise Error budget report {easy}
Report the error budget of a service from its SLO and its request counts.

**Input:** lines `SLO TOTAL FAILED`, where `SLO` is a percentage with up to three decimals (like `99.9` or
`99.95`), and `TOTAL > 0`.

**Computation** (integer arithmetic only): write the SLO as `S` parts per 100000 (`99.9` is 99900). The budget
is `floor(TOTAL * (100000 - S) / 100000)` failures. The achieved availability is
`floor((TOTAL - FAILED) * 100000 / TOTAL)` parts per 100000, printed as a percentage with 3 decimals. The
fraction used is `floor(FAILED * 1000 / budget)` tenths of a percent.

**Output:** `SLO S% over TOTAL: availability A%, budget B, used U.U%, remaining R`, where `R = B - FAILED`; if
`R < 0` append ` (budget exhausted)`. If the budget is 0, print `used n/a` instead of the percentage.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string slo;
    long total, failed;
    while (std::cin >> slo >> total >> failed) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string slo;
    long long total, failed;
    while (std::cin >> slo >> total >> failed) {
        auto dot = slo.find('.');
        std::string whole = slo.substr(0, dot), frac = dot == std::string::npos ? "" : slo.substr(dot + 1);
        while (frac.size() < 3) frac += '0';
        long long s = std::stoll(whole) * 1000 + std::stoll(frac);
        long long budget = total * (100000 - s) / 100000;
        long long avail = (total - failed) * 100000 / total;
        std::cout << "SLO " << slo << "% over " << total << ": availability " << avail / 1000 << '.'
                  << (avail % 1000 < 100 ? "0" : "") << (avail % 1000 < 10 ? "0" : "") << avail % 1000 << "%, budget "
                  << budget << ", used ";
        if (budget == 0) std::cout << "n/a";
        else {
            long long used = failed * 1000 / budget;
            std::cout << used / 10 << '.' << used % 10 << '%';
        }
        long long remaining = budget - failed;
        std::cout << ", remaining " << remaining << (remaining < 0 ? " (budget exhausted)" : "") << '\n';
    }
}
```

```hint
Parse the SLO string by hand: the part before the dot times 1000, plus the fraction padded to three digits.
`std::stod` would bring back floating-point rounding.
```

```stdin
99.9 1000000 250
99.95 2000000 1000
99 5000 75
```

```expected
SLO 99.9% over 1000000: availability 99.975%, budget 1000, used 25.0%, remaining 750
SLO 99.95% over 2000000: availability 99.950%, budget 1000, used 100.0%, remaining 0
SLO 99% over 5000: availability 98.500%, budget 50, used 150.0%, remaining -25 (budget exhausted)
```

```stdin
99.999 1000 0
99.5 1000 1000
100 10 0
```

```expected hidden
SLO 99.999% over 1000: availability 100.000%, budget 0, used n/a, remaining 0
SLO 99.5% over 1000: availability 0.000%, budget 5, used 20000.0%, remaining -995 (budget exhausted)
SLO 100% over 10: availability 100.000%, budget 0, used n/a, remaining 0
```
:::

:::exercise Multi-window burn-rate alerts {hard}
Evaluate multi-window, multi-burn-rate alert rules minute by minute over a traffic history.

**Input:**

- `slo PERCENT` (as in the previous exercise)
- `alert NAME THRESHOLD LONG SHORT`: a rule with a burn-rate threshold (one decimal at most, e.g. `14.4`) and
  two window lengths in minutes
- `traffic FROM TO TOTAL ERRORS`: every minute `m` with `FROM <= m < TO` had `TOTAL` requests of which
  `ERRORS` failed (later lines overwrite earlier ones; minutes never mentioned had no traffic)
- `evaluate FROM TO`: evaluate every minute `m` with `FROM <= m < TO`

**Evaluation at minute `m`:** a window of length `W` covers minutes `m - W + 1` to `m` (minutes before 0
have no traffic). Its burn rate condition holds if the window had traffic and
`errors * 100000 * 10 >= T10 * total * (100000 - S)`, where `T10` is the threshold in tenths. A rule is
**firing** when the condition holds for both its windows. Rules are evaluated in input order.

**Output:** on each change, `m=M NAME FIRING (long X.X, short Y.Y)` or `m=M NAME resolved`, where `X.X` and
`Y.Y` are the burn rates of the two windows, floored to one decimal (`floor(errors * 1000000 / (total *
(100000 - S)))` tenths; `0.0` without traffic). At the end, for each rule in input order:
`NAME: fired K time(s), firing for F minute(s)`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind;
    while (std::cin >> kind) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Rule {
    std::string name;
    long long t10, longW, shortW;
    bool firing = false;
    int fired = 0, minutes = 0;
};

int main() {
    std::string kind;
    long long s = 99900;
    std::vector<Rule> rules;
    std::map<long long, std::pair<long long, long long>> traffic;
    auto parseTenths = [](const std::string& v, int decimals) {
        auto dot = v.find('.');
        std::string whole = v.substr(0, dot), frac = dot == std::string::npos ? "" : v.substr(dot + 1);
        while (static_cast<int>(frac.size()) < decimals) frac += '0';
        long long scale = 1;
        for (int i = 0; i < decimals; ++i) scale *= 10;
        return std::stoll(whole) * scale + std::stoll(frac.empty() ? "0" : frac);
    };
    auto window = [&](long long m, long long w) {
        long long total = 0, errors = 0;
        for (auto it = traffic.lower_bound(m - w + 1); it != traffic.end() && it->first <= m; ++it) {
            total += it->second.first;
            errors += it->second.second;
        }
        return std::make_pair(total, errors);
    };
    while (std::cin >> kind) {
        if (kind == "slo") {
            std::string v;
            std::cin >> v;
            s = parseTenths(v, 3);
        } else if (kind == "alert") {
            Rule r;
            std::string th;
            std::cin >> r.name >> th >> r.longW >> r.shortW;
            r.t10 = parseTenths(th, 1);
            rules.push_back(r);
        } else if (kind == "traffic") {
            long long from, to, total, errors;
            std::cin >> from >> to >> total >> errors;
            for (long long m = from; m < to; ++m) traffic[m] = {total, errors};
        } else if (kind == "evaluate") {
            long long from, to;
            std::cin >> from >> to;
            for (long long m = from; m < to; ++m) {
                for (Rule& r : rules) {
                    auto [lt, le] = window(m, r.longW);
                    auto [st, se] = window(m, r.shortW);
                    auto holds = [&](long long t, long long e) { return t > 0 && e * 100000 * 10 >= r.t10 * t * (100000 - s); };
                    bool now = holds(lt, le) && holds(st, se);
                    if (now) ++r.minutes;
                    if (now != r.firing) {
                        r.firing = now;
                        std::cout << "m=" << m << ' ' << r.name;
                        if (now) {
                            ++r.fired;
                            auto burn = [&](long long t, long long e) { return t > 0 ? e * 1000000 / (t * (100000 - s)) : 0; };
                            long long b1 = burn(lt, le), b2 = burn(st, se);
                            std::cout << " FIRING (long " << b1 / 10 << '.' << b1 % 10 << ", short " << b2 / 10 << '.' << b2 % 10 << ")\n";
                        } else {
                            std::cout << " resolved\n";
                        }
                    }
                }
            }
        }
    }
    for (const Rule& r : rules)
        std::cout << r.name << ": fired " << r.fired << " time(s), firing for " << r.minutes << " minute(s)\n";
}
```

```hint
Store traffic per minute in a `std::map<minute, (total, errors)>`; a window sum is then a `lower_bound` and a
short loop (or use prefix sums if you prefer).
```

```hint
Keep the comparison in integers: multiply instead of divide. With a 99.9% SLO, `100000 - S` is 100, so a burn
rate of 14.4 means `errors * 1000000 >= 144 * total * 100`.
```

```stdin
slo 99.9
alert page-fast 14.4 60 5
alert page-slow 6 360 30
traffic 0 600 1000 0
traffic 100 130 1000 30
traffic 300 420 1000 8
evaluate 0 600
```

```expected
m=124 page-slow FIRING (long 6.0, short 25.0)
m=128 page-fast FIRING (long 14.5, short 30.0)
m=132 page-fast resolved
m=150 page-slow resolved
page-fast: fired 1 time(s), firing for 4 minute(s)
page-slow: fired 1 time(s), firing for 26 minute(s)
```

```stdin
slo 99.5
alert fast 10 10 2
traffic 0 5 100 0
traffic 5 7 100 60
traffic 9 10 0 0
evaluate 0 14
```

```expected
m=5 fast FIRING (long 20.0, short 60.0)
m=8 fast resolved
fast: fired 1 time(s), firing for 3 minute(s)
```

```stdin
slo 99
alert a 2 4 1
alert b 1 2 2
traffic 1 3 50 1
traffic 3 4 50 2
traffic 6 7 10 5
evaluate 0 10
```

```expected hidden
m=1 a FIRING (long 2.0, short 2.0)
m=1 b FIRING (long 2.0, short 2.0)
m=4 a resolved
m=5 b resolved
m=6 a FIRING (long 11.6, short 50.0)
m=6 b FIRING (long 50.0, short 50.0)
m=7 a resolved
m=8 b resolved
a: fired 2 time(s), firing for 4 minute(s)
b: fired 2 time(s), firing for 6 minute(s)
```
:::
