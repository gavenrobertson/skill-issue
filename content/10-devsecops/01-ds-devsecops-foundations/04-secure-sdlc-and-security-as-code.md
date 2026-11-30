---
title: The Secure SDLC and Security as Code
summary: Security activities in every phase of the software lifecycle, the frameworks that describe them (NIST SSDF, OWASP SAMM), traceable security requirements, and writing policies as versioned, tested code.
---

The previous lessons gave you tools: a threat model, a vocabulary for vulnerabilities, gates. A **secure
software development lifecycle** (SSDLC) is the plan for *when* each tool is used, so that security is a
property of the process rather than of the people who happen to remember.

## Security in every phase

| Phase | Security activity | Output you can check |
| --- | --- | --- |
| requirements | security requirements, abuse cases ("as an attacker I want to...") | requirement IDs with acceptance tests |
| design | threat model, architecture review | a threat register with owners |
| implementation | secure coding standard, hardened toolchain, code review | compiler flags, review approvals |
| verification | SAST, SCA, sanitizer and fuzz testing, DAST | scan results, coverage |
| release | SBOM, signing, provenance | signed artifacts, attestations |
| operations | monitoring, patching, incident response | alerts, patch SLAs, postmortems |

Two widely used frameworks describe these activities so you can measure yourself against them:

- **NIST SSDF** (SP 800-218, the Secure Software Development Framework) groups practices into *prepare the
  organization*, *protect the software*, *produce well-secured software* and *respond to vulnerabilities*.
  US government suppliers attest to it, which is why you will see it in contracts.
- **OWASP SAMM** (Software Assurance Maturity Model) scores maturity per practice from 1 to 3, useful for
  deciding what to improve next.

For the content of security requirements, **OWASP ASVS** (Application Security Verification Standard) is a
catalog of testable requirements ("V2.1.1: user passwords are at least 12 characters"). Copying relevant
ASVS items into your backlog with IDs beats inventing vague ones like "the system shall be secure".

## Requirements you can trace

A requirement only protects anything if something checks it. **Traceability** links each security
requirement to the tests that verify it, so that three questions have mechanical answers: which
requirements have no test at all, which have failing tests, and which tests can be deleted without losing
coverage.

```text
SEC-001  Session tokens expire after 15 minutes of inactivity    <- test_session_idle_expiry
SEC-002  Request bodies larger than 1 MiB are rejected with 413  <- test_body_limit, fuzz_http_parser
SEC-003  Passwords are hashed with a memory-hard function         <- (none!)
```

## Security as code

Anything a human applies by hand drifts. **Security as code** means expressing security decisions in
version-controlled, machine-executable form:

- **infrastructure as code** (Terraform, Helm, Kubernetes manifests) so environments are reviewed like code
- **policy as code**: rules such as "no container runs as root" or "no bucket is public" written in a
  policy language and evaluated automatically, in CI against manifests and at runtime by an admission
  controller (module 7)
- **pipelines as code**: the CI configuration that runs the checks is itself reviewed and protected

Policy as code gets you the benefits of code: diffs, reviews, tests, history and a single source of truth.
The best-known engine is **Open Policy Agent** with its language Rego; Kubernetes-native options include
Kyverno and the built-in ValidatingAdmissionPolicy with CEL expressions.

```rego
package k8s.security

deny contains msg if {
    some c in input.spec.containers
    not c.securityContext.runAsNonRoot
    msg := sprintf("container %s must set runAsNonRoot", [c.name])
}
```

The core of every policy engine is small: rules are **data** (a condition and a message), resources are
**data** (key/value documents), and evaluation is a loop. That is what makes policies testable: you feed
example resources in and assert on the decisions.

```cpp run
#include <functional>
#include <iostream>
#include <map>
#include <string>
#include <vector>

using Resource = std::map<std::string, std::string>;

struct Rule {
    std::string id;
    std::function<bool(const Resource&)> violates;
};

std::string get(const Resource& r, const std::string& key) {
    auto it = r.find(key);
    return it == r.end() ? "" : it->second;
}

int main() {
    std::vector<Rule> rules = {
        {"no-root", [](const Resource& r) { return get(r, "runAsNonRoot") != "true"; }},
        {"no-latest", [](const Resource& r) { return get(r, "image").ends_with(":latest"); }},
        {"no-privileged", [](const Resource& r) { return get(r, "privileged") == "true"; }},
    };
    std::vector<std::pair<std::string, Resource>> pods = {
        {"api", {{"image", "registry.example/api:1.4.2"}, {"runAsNonRoot", "true"}}},
        {"debug", {{"image", "busybox:latest"}, {"privileged", "true"}}},
    };
    for (const auto& [name, res] : pods) {
        std::cout << name << ':';
        bool clean = true;
        for (const Rule& rule : rules)
            if (rule.violates(res)) {
                std::cout << ' ' << rule.id;
                clean = false;
            }
        std::cout << (clean ? " compliant" : "") << '\n';
    }
}
```

```output
api: compliant
debug: no-root no-latest no-privileged
```

> **Tip:** Write a test for each policy rule with one resource that must pass and one that must fail, and
> run those tests in CI whenever the policies change. A policy that silently never matches (a typo in a
> field name) is worse than no policy, because everyone believes they are protected.

:::quiz
Why is "policy as code" better than a wiki page listing the same rules?

- [x] it is enforced automatically on every change instead of depending on someone reading the page
- [x] changes to the policy are reviewed and versioned like any other code
- [x] the rules themselves can be tested with example inputs
- [ ] it makes the rules impossible to bypass

All three are real benefits. It doesn't make bypassing impossible: someone with enough privileges can
change or disable the policy, which is why the policy repository needs its own protection.
:::

:::quiz
A security requirement exists in the backlog but no test covers it. In a traceability report this is...

- [ ] fine, as long as the code was reviewed
- [x] a gap: nothing detects if the requirement is broken later
- [ ] a failing requirement
- [ ] a duplicate requirement

Without a test, a refactoring next year can silently remove the protection.
:::

:::exercise Policy rule evaluator {medium}
Implement a tiny data-driven policy engine.

**Input:** first the rules, then the resources:

- `rule ID KEY OP VALUE`: the resource **violates** the rule when the condition holds. `OP` is one of
  - `==` / `!=`: string comparison of the resource's value for `KEY` with `VALUE` (a missing key counts as
    the empty string)
  - `<` / `>`: integer comparison; if the resource's value is missing or not an integer (optional `-`,
    then digits only), the rule does not fire
  - `missing`: the key is absent (`VALUE` is `-` and ignored)
- `resource NAME KEY=VALUE KEY=VALUE ...` (values contain no spaces)

**Output:** per resource, in input order: `NAME: compliant` or `NAME: violates ID, ID` (rules in the order
they were defined). Then `compliant C of N`.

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

struct Rule { std::string id, key, op, value; };

bool isInt(const std::string& s) {
    std::size_t i = (!s.empty() && s[0] == '-') ? 1 : 0;
    if (i == s.size()) return false;
    for (; i < s.size(); ++i) if (s[i] < '0' || s[i] > '9') return false;
    return true;
}

bool fires(const Rule& r, const std::map<std::string, std::string>& res) {
    auto it = res.find(r.key);
    if (r.op == "missing") return it == res.end();
    std::string v = it == res.end() ? "" : it->second;
    if (r.op == "==") return v == r.value;
    if (r.op == "!=") return v != r.value;
    if (it == res.end() || !isInt(v)) return false;
    long long a = std::stoll(v), b = std::stoll(r.value);
    return r.op == "<" ? a < b : a > b;
}

int main() {
    std::vector<Rule> rules;
    int total = 0, compliant = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "rule") {
            Rule r;
            in >> r.id >> r.key >> r.op >> r.value;
            rules.push_back(r);
        } else if (kind == "resource") {
            std::string name, kv;
            in >> name;
            std::map<std::string, std::string> res;
            while (in >> kv) {
                auto eq = kv.find('=');
                if (eq != std::string::npos) res[kv.substr(0, eq)] = kv.substr(eq + 1);
            }
            std::vector<std::string> hits;
            for (const Rule& r : rules) if (fires(r, res)) hits.push_back(r.id);
            ++total;
            if (hits.empty()) {
                ++compliant;
                std::cout << name << ": compliant\n";
            } else {
                std::cout << name << ": violates ";
                for (std::size_t i = 0; i < hits.size(); ++i) std::cout << (i ? ", " : "") << hits[i];
                std::cout << '\n';
            }
        }
    }
    std::cout << "compliant " << compliant << " of " << total << '\n';
}
```

```hint
Parse each resource into a `std::map<std::string, std::string>`, then write one `fires(rule, resource)`
function with a branch per operator.
```

```stdin
rule no-root user == root
rule tls-required tls != on
rule max-replicas replicas > 10
rule owner-label owner missing -
resource api user=app tls=on replicas=3 owner=payments
resource batch user=root tls=on replicas=20
resource web user=www replicas=two owner=web
```

```expected
api: compliant
batch: violates no-root, max-replicas, owner-label
web: violates tls-required
compliant 1 of 3
```

```stdin
rule min-retention retention < 30
rule no-public acl == public
resource logs retention=7
resource audit retention=-1 acl=private
resource cache retention=abc acl=public
resource archive
```

```expected hidden
logs: violates min-retention
audit: violates min-retention
cache: violates no-public
archive: compliant
compliant 1 of 4
```
:::

:::exercise Security requirement traceability {medium}
Build the traceability report that links security requirements to the tests that verify them.

**Input:** lines in any order:

- `req ID` declares a requirement
- `test NAME covers ID ID ...` declares a test and the requirements it verifies
- `result NAME pass|fail` records a test result (a test without a result counts as `notrun`)

**Output:** one line per requirement, in the order declared:

- `ID: not covered` if no test covers it
- `ID: FAILING (T, T)` listing its failing tests (in test declaration order), if any failed
- `ID: unverified (T, T)` listing its tests that did not run, if none failed but some did not run
- `ID: verified by T, T` otherwise (all its tests passed)

Then, for tests that cover an ID that was never declared: `warning: TEST covers unknown ID` (in test
order, then ID order within the test). Finally `verified V of R`.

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
#include <set>
#include <sstream>
#include <string>
#include <vector>

struct Test { std::string name; std::vector<std::string> covers; };

void printList(const std::vector<std::string>& v) {
    for (std::size_t i = 0; i < v.size(); ++i) std::cout << (i ? ", " : "") << v[i];
}

int main() {
    std::vector<std::string> reqs;
    std::vector<Test> tests;
    std::map<std::string, std::string> result;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, a;
        if (!(in >> kind >> a)) continue;
        if (kind == "req") reqs.push_back(a);
        else if (kind == "result") in >> result[a];
        else if (kind == "test") {
            Test t{a, {}};
            std::string word;
            in >> word;   // "covers"
            while (in >> word) t.covers.push_back(word);
            tests.push_back(t);
        }
    }
    std::set<std::string> known(reqs.begin(), reqs.end());
    int verified = 0;
    for (const auto& r : reqs) {
        std::vector<std::string> all, failing, notrun;
        for (const auto& t : tests)
            for (const auto& c : t.covers)
                if (c == r) {
                    all.push_back(t.name);
                    std::string res = result.count(t.name) ? result[t.name] : "notrun";
                    if (res == "fail") failing.push_back(t.name);
                    else if (res != "pass") notrun.push_back(t.name);
                    break;
                }
        std::cout << r << ": ";
        if (all.empty()) std::cout << "not covered";
        else if (!failing.empty()) { std::cout << "FAILING ("; printList(failing); std::cout << ')'; }
        else if (!notrun.empty()) { std::cout << "unverified ("; printList(notrun); std::cout << ')'; }
        else { std::cout << "verified by "; printList(all); ++verified; }
        std::cout << '\n';
    }
    for (const auto& t : tests)
        for (const auto& c : t.covers)
            if (!known.count(c)) std::cout << "warning: " << t.name << " covers unknown " << c << '\n';
    std::cout << "verified " << verified << " of " << reqs.size() << '\n';
}
```

```hint
Read everything first; results may appear before the tests they belong to.
```

```stdin
req SEC-001
req SEC-002
req SEC-003
test test_idle_expiry covers SEC-001
test test_body_limit covers SEC-002
test fuzz_http_parser covers SEC-002
result test_idle_expiry pass
result test_body_limit pass
result fuzz_http_parser fail
```

```expected
SEC-001: verified by test_idle_expiry
SEC-002: FAILING (fuzz_http_parser)
SEC-003: not covered
verified 1 of 3
```

```stdin
result t_a pass
test t_a covers R1 R2
test t_b covers R2 R9
req R1
req R2
test t_c covers R1
result t_c pass
```

```expected hidden
R1: verified by t_a, t_c
R2: unverified (t_b)
warning: t_b covers unknown R9
verified 1 of 2
```
:::
