---
title: Deployment Strategies and Rollback
summary: Rolling, blue/green and canary deployments, feature flags that separate deploying from releasing, automated canary analysis against a baseline, and designing changes (including database migrations) so that rollback actually works.
---

The last stage of a pipeline puts the artifact in front of users, and it's the stage where mistakes are
most expensive. Security cares about deployment for two reasons: a bad deploy is an **availability**
incident (the "A" in the CIA triad), and the ability to roll back quickly is what lets you ship security
fixes quickly without fearing the deploy itself.

## The strategies

**Recreate**: stop the old version, start the new one. Simple, with downtime. Fine for batch jobs.

**Rolling update**: replace instances a few at a time (Kubernetes Deployments do this by default with
`maxSurge` and `maxUnavailable`). No extra capacity needed, but during the rollout both versions serve
traffic, and rolling back is another rolling update.

**Blue/green**: run two complete environments. *Blue* serves production; you deploy the new version to
*green*, test it there, then switch the router or load balancer to green in one step. Rollback is
switching back, which takes seconds, because blue is still running the old version. The cost is double
capacity during the switch.

**Canary**: send a small share of real traffic (1%, then 5%, 25%, 50%) to the new version and **compare its
metrics with the old version** before each increase. Problems affect few users and are caught by data
rather than hope. Tools such as Argo Rollouts and Flagger automate the steps and the analysis on
Kubernetes.

```yaml
# Argo Rollouts canary steps (excerpt)
strategy:
  canary:
    steps:
      - setWeight: 5
      - analysis: { templates: [{ templateName: error-rate-and-latency }] }
      - setWeight: 25
      - pause: { duration: 10m }
      - setWeight: 50
      - analysis: { templates: [{ templateName: error-rate-and-latency }] }
```

## Feature flags: deploy is not release

A **feature flag** wraps new behavior in a runtime switch. The code ships dark (deployed but off), then is
**released** by turning the flag on, for internal users first, then a percentage of users, then everyone.
If something goes wrong, turning the flag off is faster and safer than any redeploy: a **kill switch**.

Percentage rollouts must be **sticky**: the same user must get the same answer on every request, or they
see the feature flicker. The standard technique hashes the flag name with the user ID into a bucket from 0
to 99 and enables the flag for buckets below the percentage. Including the flag name in the hash makes
different flags pick different users.

```cpp run
#include <cstdint>
#include <iostream>
#include <string>

std::uint32_t fnv1a32(const std::string& s) {
    std::uint32_t h = 2166136261u;
    for (unsigned char c : s) {
        h ^= c;
        h *= 16777619u;
    }
    return h;
}

int bucket(const std::string& flag, const std::string& user) { return static_cast<int>(fnv1a32(flag + ":" + user) % 100); }

int main() {
    const int percent = 30;
    for (std::string user : {"alice", "bob", "carol", "dave", "erin"})
        std::cout << user << ": new-checkout bucket " << bucket("new-checkout", user) << " -> "
                  << (bucket("new-checkout", user) < percent ? "on" : "off") << ", dark-mode bucket "
                  << bucket("dark-mode", user) << '\n';
}
```

```output
alice: new-checkout bucket 2 -> on, dark-mode bucket 29
bob: new-checkout bucket 93 -> off, dark-mode bucket 38
carol: new-checkout bucket 99 -> off, dark-mode bucket 40
dave: new-checkout bucket 4 -> on, dark-mode bucket 57
erin: new-checkout bucket 14 -> on, dark-mode bucket 79
```

> **Pitfall:** Flags are code paths, and old flags are dead code with a remote control. Give each flag an
> owner and an expiry, and delete it once fully rolled out. A security-relevant check behind a forgotten
> flag that someone later toggles is a real class of incident.

## Automated canary analysis

Comparing a canary with **production as it is right now** (a baseline running the old version, receiving
the same share of traffic) is more robust than comparing with fixed thresholds: if every request is slow
because a dependency is slow, both are slow and the canary isn't blamed. A typical analysis checks per
interval:

- enough traffic to say anything at all (otherwise the interval is **inconclusive**)
- the canary's error rate is not worse than the baseline's by more than a tolerance
- the canary's latency (p99) is not worse by more than a tolerance

and decides **promote** after enough passing intervals or **roll back** after a number of consecutive
failures. You'll implement this decision procedure in the exercises.

> **Tip:** Compare rates without floating point by cross-multiplying: `c_err / c_req > b_err / b_req`
> is `c_err * b_req > b_err * c_req` for positive counts. Integer comparisons have no rounding surprises.

## Making rollback possible

A rollback only works if the old version can still run against the current state of the world:

- **Database migrations** follow **expand/contract**: first add new columns or tables in a backward
  compatible way (the old version ignores them), deploy the new code, and only remove old columns in a
  later release once nothing uses them. A migration that drops a column in the same release makes
  rollback impossible.
- Configuration and message formats must be readable by both versions during a rollout.
- Keep the previous artifact (by digest) and its configuration, so rollback is redeploying a known-good
  thing, not rebuilding an old commit.
- Practice it: a rollback path that has never been exercised doesn't work.

:::quiz
What is the main advantage of blue/green over a rolling update?

- [ ] it needs less infrastructure
- [x] rollback is an instant traffic switch back to the environment still running the old version
- [ ] it never serves two versions at the same time during testing
- [ ] it doesn't require health checks

The cost is running two full environments during the switch; the benefit is a fast, simple rollback.
:::

:::quiz
Why does percentage-based flag rollout hash `flag + ":" + user` instead of picking randomly per request?

- [x] the same user must consistently see the same variant (stickiness)
- [x] different flags should enable different subsets of users
- [ ] hashing is more secure than random numbers
- [ ] random numbers can't produce percentages

Random per request makes the feature flicker for a user. Including the flag name decorrelates flags, so the
same 5% of users aren't the guinea pigs for every experiment.
:::

:::exercise Blue/green switch {easy}
Simulate a blue/green deployment controller.

**Input:** the first line is `init VERSION`: blue is live with that version, green is empty. Then commands:

- `deploy VERSION`: put the version on the **idle** environment and mark its health unknown:
  `deployed VERSION to COLOR`
- `health pass|fail`: record the idle environment's health check: `COLOR health pass|fail`
- `switch`: if the idle environment's health is `pass`, it becomes live (and the previously live one
  becomes idle, keeping its version with health `pass`): `switched to COLOR (VERSION)`. Otherwise
  `refused: COLOR is not healthy` (or `refused: COLOR is empty` if it has no version).
- `rollback`: the same as `switch`, but printed `rolled back to COLOR (VERSION)`.
- `status`: `live COLOR VERSION, idle COLOR VERSION` (`empty` for an environment without a version).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>

struct Env { std::string color, version, health; };

int main() {
    Env live{"blue", "", "pass"}, idle{"green", "", "unknown"};
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "init") std::cin >> live.version;
        else if (cmd == "deploy") {
            std::cin >> idle.version;
            idle.health = "unknown";
            std::cout << "deployed " << idle.version << " to " << idle.color << '\n';
        } else if (cmd == "health") {
            std::cin >> idle.health;
            std::cout << idle.color << " health " << idle.health << '\n';
        } else if (cmd == "switch" || cmd == "rollback") {
            if (idle.version.empty()) std::cout << "refused: " << idle.color << " is empty\n";
            else if (idle.health != "pass") std::cout << "refused: " << idle.color << " is not healthy\n";
            else {
                std::swap(live, idle);
                idle.health = "pass";
                std::cout << (cmd == "switch" ? "switched to " : "rolled back to ") << live.color << " (" << live.version << ")\n";
            }
        } else if (cmd == "status") {
            std::cout << "live " << live.color << ' ' << live.version << ", idle " << idle.color << ' '
                      << (idle.version.empty() ? "empty" : idle.version) << '\n';
        }
    }
}
```

```hint
Keep two structs, `live` and `idle`; a successful switch is `std::swap(live, idle)`.
```

```stdin
init 1.4.0
status
deploy 1.5.0
switch
health pass
switch
status
rollback
status
```

```expected
live blue 1.4.0, idle green empty
deployed 1.5.0 to green
refused: green is not healthy
green health pass
switched to green (1.5.0)
live green 1.5.0, idle blue 1.4.0
rolled back to blue (1.4.0)
live blue 1.4.0, idle green 1.5.0
```

```stdin
init 2.0
rollback
deploy 2.1
health fail
switch
deploy 2.2
health pass
switch
deploy 2.3
rollback
status
```

```expected hidden
refused: green is empty
deployed 2.1 to green
green health fail
refused: green is not healthy
deployed 2.2 to green
green health pass
switched to green (2.2)
deployed 2.3 to blue
refused: blue is not healthy
live green 2.2, idle blue 2.3
```
:::

:::exercise Feature flag evaluation {medium}
Evaluate feature flags with targeting rules, sticky percentage rollouts and kill switches.

**Input:** definitions and evaluations in any order (a definition affects later evaluations only):

- `flag NAME on|off`: define a flag with its default (redefining resets all its rules)
- `allow NAME USER` / `deny NAME USER`: per-user overrides
- `percent NAME P`: enable for users whose bucket is below `P` (0-100)
- `kill NAME`: kill switch, the flag is off for everyone
- `eval NAME USER`

**Bucket:** `fnv1a32(NAME + ":" + USER) % 100`, with 32-bit FNV-1a (offset basis `2166136261`, prime
`16777619`).

**Precedence:** unknown flag → `off (unknown flag)`; kill → `off (killed)`; deny → `off (denied)`; allow →
`on (allowed)`; percent set → `on (bucket B < P)` or `off (bucket B >= P)`; otherwise
`on (default)`/`off (default)`.

**Output:** `NAME USER: RESULT` per `eval`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <map>
#include <set>
#include <string>

std::uint32_t fnv1a32(const std::string& s) {
    std::uint32_t h = 2166136261u;
    for (unsigned char c : s) {
        h ^= c;
        h *= 16777619u;
    }
    return h;
}

struct Flag {
    bool defaultOn = false, killed = false;
    int percent = -1;
    std::set<std::string> allow, deny;
};

int main() {
    std::map<std::string, Flag> flags;
    std::string cmd, name, arg;
    while (std::cin >> cmd >> name) {
        if (cmd == "flag") {
            std::cin >> arg;
            flags[name] = Flag{};
            flags[name].defaultOn = arg == "on";
        } else if (cmd == "kill") {
            if (flags.count(name)) flags[name].killed = true;
        } else if (cmd == "allow" || cmd == "deny" || cmd == "percent") {
            std::cin >> arg;
            auto it = flags.find(name);
            if (it == flags.end()) continue;
            if (cmd == "allow") it->second.allow.insert(arg);
            else if (cmd == "deny") it->second.deny.insert(arg);
            else it->second.percent = std::stoi(arg);
        } else if (cmd == "eval") {
            std::cin >> arg;
            std::cout << name << ' ' << arg << ": ";
            auto it = flags.find(name);
            if (it == flags.end()) { std::cout << "off (unknown flag)\n"; continue; }
            const Flag& f = it->second;
            if (f.killed) std::cout << "off (killed)\n";
            else if (f.deny.count(arg)) std::cout << "off (denied)\n";
            else if (f.allow.count(arg)) std::cout << "on (allowed)\n";
            else if (f.percent >= 0) {
                int b = static_cast<int>(fnv1a32(name + ":" + arg) % 100);
                if (b < f.percent) std::cout << "on (bucket " << b << " < " << f.percent << ")\n";
                else std::cout << "off (bucket " << b << " >= " << f.percent << ")\n";
            } else std::cout << (f.defaultOn ? "on (default)\n" : "off (default)\n");
        }
    }
}
```

```hint
Check your hash: the lesson's example prints the buckets of a few users for `new-checkout`.
```

```stdin
flag new-checkout off
allow new-checkout qa-bot
percent new-checkout 30
eval new-checkout alice
eval new-checkout bob
eval new-checkout qa-bot
deny new-checkout alice
eval new-checkout alice
kill new-checkout
eval new-checkout qa-bot
eval missing alice
```

```expected
new-checkout alice: on (bucket 2 < 30)
new-checkout bob: off (bucket 93 >= 30)
new-checkout qa-bot: on (allowed)
new-checkout alice: off (denied)
new-checkout qa-bot: off (killed)
missing alice: off (unknown flag)
```

```stdin
eval beta carol
flag beta on
eval beta carol
percent beta 0
eval beta carol
percent beta 100
eval beta carol
flag beta off
eval beta carol
```

```expected hidden
beta carol: off (unknown flag)
beta carol: on (default)
beta carol: off (bucket 52 >= 0)
beta carol: on (bucket 52 < 100)
beta carol: off (default)
```
:::

:::exercise Canary analysis {hard}
Decide whether to promote or roll back a canary by comparing it with a baseline, interval by interval.

**Input:** the first line is `config ERR_TOL LAT_TOL MIN_REQ FAIL_LIMIT MIN_PASS`. Each following line is
`interval B_REQ B_ERR B_P99 C_REQ C_ERR C_P99` (baseline and canary requests, errors, p99 latency in ms;
all non-negative integers).

**Per interval** (numbered from 1):

- if `C_REQ < MIN_REQ`: `interval K: inconclusive (C_REQ requests)`; it neither passes nor fails and
  doesn't reset the failure streak
- **error check** fails if the canary's error rate exceeds 0.1% (`C_ERR * 1000 > C_REQ`) **and** exceeds
  the baseline's rate by more than `ERR_TOL` percent
  (`C_ERR * B_REQ * 100 > B_ERR * C_REQ * (100 + ERR_TOL)`; if `B_REQ` is 0, only the first condition
  counts)
- **latency check** fails if `C_P99 * 100 > B_P99 * (100 + LAT_TOL)`
- output `interval K: pass` or `interval K: fail (` + the failed checks joined by `, ` + `)` with
  `errors C_ERR/C_REQ vs B_ERR/B_REQ` and `p99 C_P99ms vs B_P99ms`

**Decision:** after a failing interval, if the number of **consecutive** failing intervals (inconclusive
ones don't break the streak) reaches `FAIL_LIMIT`, print `decision: rollback after interval K` and stop.
A passing interval resets the streak. After the last interval: `decision: promote (P passed)` if at least
`MIN_PASS` intervals passed, else `decision: continue (P of MIN_PASS passed)`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    long long errTol, latTol, minReq, failLimit, minPass;
    std::cin >> word >> errTol >> latTol >> minReq >> failLimit >> minPass;
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string word;
    long long errTol, latTol, minReq, failLimit, minPass;
    std::cin >> word >> errTol >> latTol >> minReq >> failLimit >> minPass;
    long long bReq, bErr, bP99, cReq, cErr, cP99;
    int k = 0, passed = 0, streak = 0;
    while (std::cin >> word >> bReq >> bErr >> bP99 >> cReq >> cErr >> cP99) {
        ++k;
        std::cout << "interval " << k << ": ";
        if (cReq < minReq) {
            std::cout << "inconclusive (" << cReq << " requests)\n";
            continue;
        }
        std::vector<std::string> fails;
        bool aboveFloor = cErr * 1000 > cReq;
        bool worse = bReq == 0 || cErr * bReq * 100 > bErr * cReq * (100 + errTol);
        if (aboveFloor && worse)
            fails.push_back("errors " + std::to_string(cErr) + "/" + std::to_string(cReq) + " vs " +
                            std::to_string(bErr) + "/" + std::to_string(bReq));
        if (cP99 * 100 > bP99 * (100 + latTol))
            fails.push_back("p99 " + std::to_string(cP99) + "ms vs " + std::to_string(bP99) + "ms");
        if (fails.empty()) {
            std::cout << "pass\n";
            ++passed;
            streak = 0;
            continue;
        }
        std::cout << "fail (";
        for (std::size_t i = 0; i < fails.size(); ++i) std::cout << (i ? ", " : "") << fails[i];
        std::cout << ")\n";
        if (++streak >= failLimit) {
            std::cout << "decision: rollback after interval " << k << '\n';
            return 0;
        }
    }
    if (passed >= minPass) std::cout << "decision: promote (" << passed << " passed)\n";
    else std::cout << "decision: continue (" << passed << " of " << minPass << " passed)\n";
}
```

```hint
Keep every comparison in integers by cross-multiplying, exactly as the formulas in the spec are written.
`long long` is plenty for the products.
```

```hint
Track two counters: total passes (for promotion) and the current failure streak (for rollback).
Inconclusive intervals touch neither.
```

```stdin
config 20 25 100 2 3
interval 1000 2 120 1000 2 125
interval 1000 2 118 950 2 130
interval 1000 1 121 40 5 400
interval 1000 3 119 1000 2 140
```

```expected
interval 1: pass
interval 2: pass
interval 3: inconclusive (40 requests)
interval 4: pass
decision: promote (3 passed)
```

```stdin
config 20 25 100 2 3
interval 1000 2 120 1000 9 125
interval 1000 2 120 1000 2 121
interval 1000 2 120 1000 30 300
interval 1000 2 120 50 0 100
interval 1000 2 120 1000 2 200
```

```expected
interval 1: fail (errors 9/1000 vs 2/1000)
interval 2: pass
interval 3: fail (errors 30/1000 vs 2/1000, p99 300ms vs 120ms)
interval 4: inconclusive (50 requests)
interval 5: fail (p99 200ms vs 120ms)
decision: rollback after interval 5
```

```stdin
config 50 10 10 3 2
interval 0 0 100 100 1 110
interval 1000 0 100 1000 1 111
interval 1000 0 100 10000 10 100
interval 2000 3 100 1000 2 100
```

```expected hidden
interval 1: fail (errors 1/100 vs 0/0)
interval 2: fail (p99 111ms vs 100ms)
interval 3: pass
interval 4: pass
decision: promote (2 passed)
```

```stdin
config 0 0 1 1 1
interval 100 0 50 0 0 0
```

```expected hidden
interval 1: inconclusive (0 requests)
decision: continue (0 of 1 passed)
```
:::
