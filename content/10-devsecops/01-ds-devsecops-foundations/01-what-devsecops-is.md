---
title: What DevSecOps Is
summary: Why security moved into the delivery pipeline, what "shift left" really means, the shared responsibility model for cloud and Kubernetes, and security gates that block the right things at the right stage.
---

For a long time, security was a phase. Developers wrote code for months, operations deployed it, and
shortly before release a security team ran a penetration test and handed over a PDF with forty findings.
Half of them required redesigns nobody had time for, so they were "accepted as risk" and shipped.

**DevOps** collapsed the wall between development and operations: the people who write the code also
build, deploy and run it, through automated pipelines, many times a day. **DevSecOps** applies the same
idea to security. Security is not a gate at the end owned by another team; it is a set of **automated
checks, defaults and habits built into every stage** of delivery, owned by everyone who ships.

## Three ideas that define it

**1. Shift left.** Draw the delivery process as a line from left (design, coding) to right (release,
production). A defect found on the left is cheap: the author still has the context, nothing depends on the
broken code, and the fix is one commit. Found on the right it is expensive: it may already be exploited,
customers need patches, and the person who wrote it moved on. Shifting left means putting checks as early
as they can work: a threat model in the design review, a compiler warning in the editor, a dependency audit
on the pull request, rather than a scan the week before release.

**2. Automate, then gate.** A check that depends on someone remembering to run it will eventually not run.
DevSecOps checks run in CI on every change and produce machine-readable results. Some of them are
**gates**: a critical finding blocks the merge or the deploy. Gates must be few and precise; a gate that
fires on noise teaches everyone to click "override".

**3. Shared ownership.** Security engineers become platform builders and advisors: they provide the
scanners, the hardened base images, the policies and the paved road, and the product teams run them. The
person who gets paged for an incident is the person who can fix the code.

> **Note:** Shift left does not mean "stop checking on the right". Production still needs monitoring,
> runtime policies and incident response (module 8), because some problems (a new CVE in a library you
> shipped last year, a leaked credential) can only appear there. The goal is to catch each class of problem
> at the earliest stage that can catch it, *and* keep a safety net later on.

## Where each kind of check lives

Different checks see different things, so each belongs at a different stage:

| Stage | Typical checks | Sees |
| --- | --- | --- |
| design | threat model, security requirements | architecture, data flows |
| commit (local) | compiler warnings, linters, pre-commit secret scan | one change |
| pull request | SAST, dependency audit (SCA), secret scan, unit tests with sanitizers | the diff and the code base |
| build | hardened flags, SBOM, signing, reproducibility check | the artifact |
| staging | DAST, fuzzing campaigns, integration tests | the running system |
| production | runtime detection, admission policies, audit logs, alerting | real traffic |

The example below models this: each stage has the checks it can run, and each finding is caught by the
first stage whose checks cover its kind. Moving a check earlier in the table is literally "shifting left".

```cpp run
#include <iostream>
#include <set>
#include <string>
#include <vector>

struct Stage {
    std::string name;
    std::set<std::string> catches;   // kinds of findings this stage's checks detect
};

int main() {
    std::vector<Stage> pipeline = {
        {"commit", {"hardcoded-secret"}},
        {"pull-request", {"sql-injection", "vulnerable-dependency"}},
        {"build", {"missing-hardening"}},
        {"staging", {"open-admin-port"}},
        {"production", {"sql-injection", "open-admin-port", "anomalous-traffic"}},
    };
    std::vector<std::string> findings = {"vulnerable-dependency", "hardcoded-secret", "anomalous-traffic",
                                         "missing-hardening", "weak-password-policy"};
    for (const std::string& f : findings) {
        std::string caughtAt = "never (no check covers it)";
        for (std::size_t i = 0; i < pipeline.size(); ++i)
            if (pipeline[i].catches.count(f)) {
                caughtAt = pipeline[i].name + " (stage " + std::to_string(i + 1) + ")";
                break;
            }
        std::cout << f << ": " << caughtAt << '\n';
    }
}
```

```output
vulnerable-dependency: pull-request (stage 2)
hardcoded-secret: commit (stage 1)
anomalous-traffic: production (stage 5)
missing-hardening: build (stage 3)
weak-password-policy: never (no check covers it)
```

The last line is the important one: a gap in coverage is invisible until you write the mapping down.

## The shared responsibility model

When you run on someone else's infrastructure, security work is split between you and the provider. The
split depends on how much of the stack you rent:

| Layer | On-premises | IaaS (VMs) | Managed Kubernetes | PaaS | SaaS |
| --- | --- | --- | --- | --- | --- |
| physical, hypervisor | you | provider | provider | provider | provider |
| node operating system | you | you | shared | provider | provider |
| cluster control plane | you | you | provider | provider | provider |
| runtime, container images | you | you | you | provider | provider |
| application code | you | you | you | you | provider |
| identities and access | you | you | you | you | shared |
| your data | you | you | you | you | you |

Two rows never move: **your data** and, almost always, **who has access to it** stay yours. A provider can
give you encrypted disks and fine-grained IAM; only you can stop granting `admin` to everyone. In managed
Kubernetes the provider runs the API server and etcd, but your container images, your RBAC rules, your
network policies and the code in your pods are entirely yours. "We run on a managed cluster" is not a
security posture.

> **Pitfall:** "Shared" rows are where incidents hide. On managed Kubernetes the provider ships patched
> node images, but nodes only get them if you upgrade your node pools. Write down who does each step.

## Gates: blocking at the right stage

A **security gate** is a rule that turns findings into a decision: pass or block. Good gates are
**stage-appropriate**: on a feature branch you may block only critical findings (to keep developers
moving), while the release stage blocks anything high or worse. They are also **explainable**: a blocked
pipeline says exactly which threshold was exceeded and by which findings.

```yaml
# a typical gate configuration, checked into the repository
gates:
  pull_request: { max_critical: 0 }
  release:      { max_critical: 0, max_high: 0, max_medium: 10 }
```

:::quiz
A team adds a dependency vulnerability scan that runs nightly against the `main` branch. Which change
**shifts it left** the most?

- [ ] run it hourly instead of nightly
- [x] run it on every pull request that changes a manifest or lockfile, before merging
- [ ] email the nightly report to the whole team
- [ ] run it in production with runtime detection

Running the same check on the pull request catches the vulnerable dependency before it lands on `main`,
while the author still has the context. Running it more often on `main` still finds it after the merge.
:::

:::quiz
Your service runs on a managed Kubernetes offering. Who is responsible for patching a vulnerable OpenSSL
inside **your container image**?

- [ ] the cloud provider, because the cluster is managed
- [x] you, because container images and their contents are yours in every model except PaaS/SaaS
- [ ] the Kubernetes project
- [ ] nobody, containers are isolated

The provider manages the control plane (and supplies node images); what runs inside your pods is
entirely yours.
:::

:::exercise Shared responsibility lookup {easy}
Encode the shared responsibility table from the lesson and answer questions about it.

**Input:** lines `MODEL LAYER`. Models: `onprem`, `iaas`, `managed-k8s`, `paas`, `saas`. Layers:

| Layer | onprem | iaas | managed-k8s | paas | saas |
| --- | --- | --- | --- | --- | --- |
| `physical` | customer | provider | provider | provider | provider |
| `os` | customer | customer | shared | provider | provider |
| `control-plane` | customer | customer | provider | provider | provider |
| `runtime` | customer | customer | customer | provider | provider |
| `application` | customer | customer | customer | customer | provider |
| `identity` | customer | customer | customer | customer | shared |
| `data` | customer | customer | customer | customer | customer |

**Output:** `MODEL LAYER: OWNER` for each line, or `MODEL LAYER: unknown` if the model or layer is not in
the table. After all lines, print `customer C, provider P, shared S` counting the known answers.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string model, layer;
    while (std::cin >> model >> layer) {
    }
}
```

```cpp solution
#include <array>
#include <iostream>
#include <string>

int main() {
    const std::array<std::string, 5> models = {"onprem", "iaas", "managed-k8s", "paas", "saas"};
    const std::array<std::string, 7> layers = {"physical", "os", "control-plane", "runtime",
                                               "application", "identity", "data"};
    // 'c' = customer, 'p' = provider, 's' = shared; one string per layer, one char per model
    const std::array<std::string, 7> table = {"cpppp", "ccspp", "ccppp", "cccpp", "ccccp", "ccccs", "ccccc"};
    int customer = 0, provider = 0, shared = 0;
    std::string model, layer;
    while (std::cin >> model >> layer) {
        int m = -1, l = -1;
        for (int i = 0; i < 5; ++i) if (models[i] == model) m = i;
        for (int i = 0; i < 7; ++i) if (layers[i] == layer) l = i;
        std::cout << model << ' ' << layer << ": ";
        if (m < 0 || l < 0) {
            std::cout << "unknown\n";
            continue;
        }
        char c = table[l][m];
        if (c == 'c') { std::cout << "customer\n"; ++customer; }
        else if (c == 'p') { std::cout << "provider\n"; ++provider; }
        else { std::cout << "shared\n"; ++shared; }
    }
    std::cout << "customer " << customer << ", provider " << provider << ", shared " << shared << '\n';
}
```

```hint
Store the table as data (an array of strings, one character per cell) and look up row and column indices.
A chain of `if`s with 35 cases is where typos hide.
```

```stdin
managed-k8s os
managed-k8s runtime
saas data
iaas physical
paas application
```

```expected
managed-k8s os: shared
managed-k8s runtime: customer
saas data: customer
iaas physical: provider
paas application: customer
customer 3, provider 1, shared 1
```

```stdin
saas identity
onprem control-plane
serverless application
iaas kernel
saas application
```

```expected hidden
saas identity: shared
onprem control-plane: customer
serverless application: unknown
iaas kernel: unknown
saas application: provider
customer 1, provider 1, shared 1
```
:::

:::exercise Stage-aware security gate {medium}
Simulate security gates that evaluate the currently open findings whenever a pipeline stage runs.

**Input:** event lines, processed in order:

- `gate STAGE CRIT HIGH MEDIUM`: set the maximum number of open critical, high and medium findings that
  `STAGE` tolerates (`-1` = unlimited). A later `gate` line for the same stage replaces the earlier one.
- `finding ID SEVERITY`: a new open finding (`critical`, `high`, `medium` or `low`; low findings never
  block). IDs are unique.
- `fix ID`: the finding is closed (ignore unknown IDs).
- `run STAGE`: evaluate the gate.

**Output** for each `run`:

- no gate configured for the stage: `STAGE: no gate configured`
- otherwise count open findings per severity and check critical, then high, then medium. For the first
  severity whose count exceeds its limit, print `STAGE: blocked (SEVERITY COUNT > LIMIT: IDS)` where `IDS`
  are the open IDs of that severity in the order they were reported, separated by commas.
- if no limit is exceeded: `STAGE: pass (critical C, high H, medium M, low L)`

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
#include <array>
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    const std::array<std::string, 4> sevs = {"critical", "high", "medium", "low"};
    std::map<std::string, std::array<int, 3>> gates;
    struct Finding { std::string id; int sev; bool open; };
    std::vector<Finding> findings;
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "gate") {
            std::string stage;
            std::array<int, 3> lim{};
            std::cin >> stage >> lim[0] >> lim[1] >> lim[2];
            gates[stage] = lim;
        } else if (kind == "finding") {
            std::string id, sev;
            std::cin >> id >> sev;
            int s = 3;
            for (int i = 0; i < 4; ++i) if (sevs[i] == sev) s = i;
            findings.push_back({id, s, true});
        } else if (kind == "fix") {
            std::string id;
            std::cin >> id;
            for (auto& f : findings) if (f.id == id) f.open = false;
        } else if (kind == "run") {
            std::string stage;
            std::cin >> stage;
            auto it = gates.find(stage);
            if (it == gates.end()) {
                std::cout << stage << ": no gate configured\n";
                continue;
            }
            std::array<int, 4> count{};
            for (const auto& f : findings) if (f.open) ++count[f.sev];
            bool blocked = false;
            for (int s = 0; s < 3 && !blocked; ++s) {
                int limit = it->second[s];
                if (limit >= 0 && count[s] > limit) {
                    blocked = true;
                    std::cout << stage << ": blocked (" << sevs[s] << ' ' << count[s] << " > " << limit << ": ";
                    bool first = true;
                    for (const auto& f : findings)
                        if (f.open && f.sev == s) {
                            std::cout << (first ? "" : ",") << f.id;
                            first = false;
                        }
                    std::cout << ")\n";
                }
            }
            if (!blocked)
                std::cout << stage << ": pass (critical " << count[0] << ", high " << count[1] << ", medium "
                          << count[2] << ", low " << count[3] << ")\n";
        }
    }
}
```

```hint
Keep the findings in a `std::vector` in the order they were reported, with an `open` flag. Counting and
listing IDs are then both a single pass.
```

```stdin
gate pr 0 -1 -1
gate release 0 0 2
finding F1 high
finding F2 medium
run pr
run release
fix F1
run release
finding F3 critical
run pr
run deploy
```

```expected
pr: pass (critical 0, high 1, medium 1, low 0)
release: blocked (high 1 > 0: F1)
release: pass (critical 0, high 0, medium 1, low 0)
pr: blocked (critical 1 > 0: F3)
deploy: no gate configured
```

```stdin
gate release 0 0 1
finding A medium
finding B low
finding C medium
finding D medium
fix C
fix ZZZ
run release
gate release 0 0 -1
run release
fix A
fix D
gate release 0 0 0
run release
```

```expected hidden
release: blocked (medium 2 > 1: A,D)
release: pass (critical 0, high 0, medium 2, low 1)
release: pass (critical 0, high 0, medium 0, low 1)
```
:::
