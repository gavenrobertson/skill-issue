---
title: "Kubernetes Security: Challenges"
summary: Hard defensive tooling - an RBAC engine with aggregated ClusterRoles, subresources and escalation prevention, a secret access-path analyzer, multi-step runtime detections correlated per container, and an envelope-encryption key lifecycle manager.
---

These are the problems security teams actually build tools for: understanding who can really do what,
detecting attacks that span several events, and changing keys without losing data. As before, every spec is
exact; the hidden tests check the edge cases.

## Warm-up: predict the output

:::quiz
A user can `create` RoleBindings in namespace `dev` but has no other permissions. They try to bind
themselves to the `admin` ClusterRole in `dev`. What happens?

- [ ] It succeeds: creating RoleBindings is all you need
- [x] It is rejected, because RBAC prevents granting permissions you don't hold unless you have `bind` on that role
- [ ] It succeeds but only grants read access
- [ ] It succeeds, and admission control has to catch it

RBAC's escalation prevention: to create a binding you must already hold every permission in the role (in
that scope), or have the `bind` verb on it. Likewise, editing a role requires `escalate` to add permissions
you don't have.
:::

:::quiz
An ingress rule reads:

```yaml
from:
  - namespaceSelector: {matchLabels: {env: prod}}
  - podSelector: {matchLabels: {role: scanner}}
```

A pod labelled `role=scanner` in namespace `staging` (labelled `env=staging`) connects. Allowed?

- [ ] Yes, it matches `podSelector`
- [x] No: the `podSelector` peer only matches pods in the policy's own namespace, and staging isn't `env=prod`
- [ ] Yes, because the two peers are combined with AND
- [ ] Only if staging has no NetworkPolicies

Two list items are two peers (OR). A bare `podSelector` is limited to the policy's namespace, and the
`namespaceSelector` peer requires `env=prod`. Neither matches.
:::

## Problems

:::exercise RBAC with aggregation and escalation checks {hard}
Implement RBAC authorization with aggregated ClusterRoles and subresources, plus the API server's
escalation check for creating bindings.

**Input:**

- `clusterrole NAME [LABELS]`: declare a ClusterRole (`LABELS` as `k=v,...`)
- `rule ROLE VERBS RESOURCES [NAMES]`: add a rule to a ClusterRole (lists comma-separated, `*` wildcard)
- `aggregate ROLE SELECTOR`: `ROLE` also has the rules of every **other** ClusterRole whose labels match
  `SELECTOR` (`k=v,...`, all must match); several `aggregate` lines are OR-ed. Aggregation is transitive
  (an aggregated role can itself be selected); ignore cycles.
- `binding SCOPE USER ROLE`: `SCOPE` is a namespace (a RoleBinding) or `*` (a ClusterRoleBinding)
- `can USER VERB RESOURCE NS [NAME]`: `NS` is `-` for cluster-scoped requests
- `bind USER ROLE SCOPE`: may `USER` create a binding to `ROLE` in `SCOPE` (a namespace or `*`)?

**Resource matching:** a rule resource `*` matches anything; `R` matches only `R`; `R/*` matches every
subresource `R/x` (not `R` itself); `*/S` matches subresource `S` of any resource. `NAMES` restrict a rule to
requests that carry one of those names.

**Permissions in a scope:** for a namespace, the rules of all roles bound to the user in that namespace or
with `*`; for `*` (and for `can` with `-`), only the rules of `*` bindings.

**`bind` check:** allowed if the user has a rule allowing verb `bind` on resource `clusterroles` for name
`ROLE` in that scope (`allowed (has bind on ROLE)`); else allowed if for every rule of `ROLE` (effective,
including aggregation) and every listed verb and resource of it, the user's permissions allow that verb on
that resource (a `*` in the role's rule is only covered by a `*` in the user's rule; names in the role's rule
are ignored for this check) (`allowed (holds all permissions of ROLE)`); else
`denied (would grant VERB on RESOURCE)` for the first uncovered pair (role rules in effective order: own
rules first, then aggregated roles in name order, recursively; verbs and resources in sorted order).

**Output:** `can`: `yes` or `no`. `bind`: as above.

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
#include <array>
#include <functional>
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

using Labels = std::map<std::string, std::string>;

std::vector<std::string> splitList(const std::string& s) {
    std::vector<std::string> out;
    std::istringstream in(s);
    for (std::string x; std::getline(in, x, ',');) out.push_back(x);
    return out;
}

Labels parseLabels(const std::string& s) {
    Labels out;
    for (const auto& kv : splitList(s)) out[kv.substr(0, kv.find('='))] = kv.substr(kv.find('=') + 1);
    return out;
}

struct Rule {
    std::set<std::string> verbs, resources, names;
};

struct Role {
    Labels labels;
    std::vector<Rule> rules;
    std::vector<Labels> selectors;
};

std::map<std::string, Role> roles;

std::vector<Rule> effective(const std::string& name) {
    std::vector<Rule> out;
    std::set<std::string> visited;
    std::function<void(const std::string&)> visit = [&](const std::string& n) {
        if (!visited.insert(n).second) return;
        const Role& r = roles[n];
        out.insert(out.end(), r.rules.begin(), r.rules.end());
        for (const auto& [other, o] : roles) {
            if (other == n) continue;
            for (const Labels& sel : r.selectors) {
                bool match = true;
                for (const auto& [k, v] : sel) {
                    auto it = o.labels.find(k);
                    match = match && it != o.labels.end() && it->second == v;
                }
                if (match) { visit(other); break; }
            }
        }
    };
    visit(name);
    return out;
}

bool resourceMatches(const std::string& rule, const std::string& req) {
    if (rule == "*" || rule == req) return true;
    auto rs = rule.find('/'), qs = req.find('/');
    if (rs == std::string::npos || qs == std::string::npos) return false;
    std::string rBase = rule.substr(0, rs), rSub = rule.substr(rs + 1);
    std::string qBase = req.substr(0, qs), qSub = req.substr(qs + 1);
    return (rSub == "*" && rBase == qBase) || (rBase == "*" && rSub == qSub);
}

bool allows(const std::vector<Rule>& rules, const std::string& verb, const std::string& res, const std::string& name) {
    for (const Rule& r : rules) {
        bool v = r.verbs.count("*") || r.verbs.count(verb);
        bool rs = false;
        for (const auto& x : r.resources) rs = rs || resourceMatches(x, res);
        bool n = r.names.empty() || (!name.empty() && r.names.count(name));
        if (v && rs && n) return true;
    }
    return false;
}

int main() {
    std::vector<std::array<std::string, 3>> bindings;   // scope, user, role
    std::string line;
    auto permissions = [&](const std::string& user, const std::string& scope) {
        std::vector<Rule> out;
        for (const auto& b : bindings) {
            if (b[1] != user) continue;
            if (b[0] == "*" || (scope != "*" && scope != "-" && b[0] == scope)) {
                auto e = effective(b[2]);
                out.insert(out.end(), e.begin(), e.end());
            }
        }
        return out;
    };
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "clusterrole") {
            std::string name, labels;
            in >> name >> labels;
            roles[name].labels = parseLabels(labels);
        } else if (kind == "rule") {
            std::string role, verbs, res, names;
            in >> role >> verbs >> res >> names;
            Rule r;
            for (const auto& v : splitList(verbs)) r.verbs.insert(v);
            for (const auto& x : splitList(res)) r.resources.insert(x);
            for (const auto& n : splitList(names)) r.names.insert(n);
            roles[role].rules.push_back(r);
        } else if (kind == "aggregate") {
            std::string role, sel;
            in >> role >> sel;
            roles[role].selectors.push_back(parseLabels(sel));
        } else if (kind == "binding") {
            std::array<std::string, 3> b;
            in >> b[0] >> b[1] >> b[2];
            bindings.push_back(b);
        } else if (kind == "can") {
            std::string user, verb, res, ns, name;
            in >> user >> verb >> res >> ns >> name;
            std::cout << (allows(permissions(user, ns), verb, res, name) ? "yes" : "no") << '\n';
        } else if (kind == "bind") {
            std::string user, role, scope;
            in >> user >> role >> scope;
            auto mine = permissions(user, scope);
            if (allows(mine, "bind", "clusterroles", role)) {
                std::cout << "allowed (has bind on " << role << ")\n";
                continue;
            }
            std::string missing;
            for (const Rule& r : effective(role)) {
                for (const auto& v : r.verbs) {
                    for (const auto& res : r.resources) {
                        bool covered = false;
                        for (const Rule& m : mine) {
                            bool vOk = m.verbs.count("*") || (v != "*" && m.verbs.count(v));
                            bool rOk = m.resources.count("*") || (res != "*" && m.resources.count(res));
                            if (!rOk && res != "*")
                                for (const auto& x : m.resources) rOk = rOk || (x != "*" && resourceMatches(x, res));
                            if (vOk && rOk && m.names.empty()) { covered = true; break; }
                        }
                        if (!covered) { missing = v + " on " + res; break; }
                    }
                    if (!missing.empty()) break;
                }
                if (!missing.empty()) break;
            }
            if (missing.empty()) std::cout << "allowed (holds all permissions of " << role << ")\n";
            else std::cout << "denied (would grant " << missing << ")\n";
        }
    }
}
```

```hint
Compute a role's effective rules with a depth-first walk over aggregation selectors, keeping a `visited`
set so that cycles terminate.
```

```hint
The subresource rules are easiest as a separate `resourceMatches(ruleResource, requestResource)` function:
split both at `/` and compare the two halves.
```

```hint
In the escalation check, a user rule that restricts names doesn't cover anything (the role being bound
would grant the permission on all names).
```

```stdin
clusterrole view
rule view get,list,watch pods,services
clusterrole view-metrics rbac.example.com/aggregate-to-view=true
rule view-metrics get,list pods/metrics
clusterrole monitoring
aggregate monitoring rbac.example.com/aggregate-to-view=true
aggregate monitoring kind=base
clusterrole base kind=base
rule base get nodes
clusterrole debugger
rule debugger create pods/exec,pods/attach
rule debugger get pods/*
clusterrole binder
rule binder bind clusterroles view
binding dev alice view
binding * bob monitoring
binding dev carol debugger
binding dev carol binder
can alice list pods dev
can alice list pods/metrics dev
can alice list pods prod
can bob list pods/metrics prod
can bob get nodes -
can carol create pods/exec dev
can carol get pods/log dev
can carol get pods dev
bind carol view dev
bind carol debugger dev
bind alice view dev
bind alice debugger dev
```

```expected
yes
no
no
yes
yes
yes
yes
no
allowed (has bind on view)
allowed (holds all permissions of debugger)
allowed (holds all permissions of view)
denied (would grant create on pods/attach)
```

```stdin
clusterrole a x=1
rule a get secrets
aggregate a y=1
clusterrole b y=1
rule b list secrets
aggregate b x=1
clusterrole admin
rule admin * *
clusterrole scaler
rule scaler update */scale
binding * root admin
binding ns1 sam a
can sam list secrets ns1
can sam get secrets -
can root delete nodes -
bind root admin *
bind sam b ns1
bind sam admin ns1
can sam update deployments/scale ns1
bind root scaler ns2
```

```expected hidden
yes
no
yes
allowed (has bind on admin)
allowed (holds all permissions of b)
denied (would grant * on *)
no
allowed (has bind on scaler)
```
```stdin
clusterrole ops
rule ops get,list nodes
rule ops get pods/log
clusterrole viewer
rule viewer get pods
binding * olga ops
binding team1 olga viewer
can olga get pods/log team1
can olga get pods team2
can olga get pods team1
can olga list nodes -
bind olga viewer team2
bind olga viewer team1
bind olga ops *
```

```expected hidden
yes
no
yes
yes
denied (would grant get on pods)
allowed (holds all permissions of viewer)
allowed (holds all permissions of ops)
```

:::

:::exercise Secret access paths {hard}
Find every subject that can read a given Secret, and the most direct way each one can do it. Security teams
run this kind of analysis because "who has `get secrets`" badly underestimates who can read secrets.

**Input:**

- `grant SUBJECT NS VERBS RESOURCES [NAMES]`: an effective permission (`NS` is a namespace or `*` for all
  namespaces; lists are comma-separated, `*` is a wildcard; resources may be subresources like `pods/exec`)
- `pod NS/NAME SECRETS`: a running pod that mounts these secrets (`-` for none)
- `query NS SECRET`

**Access paths,** in priority order (report the first one that applies to the subject):

1. `get secret` - may `get` `secrets` in `NS` with that name (or without a name restriction)
2. `list secrets` - may `list` `secrets` in `NS` (only without a name restriction: lists return values)
3. `watch secrets` - may `watch` `secrets` in `NS` (likewise)
4. `create pods` - may `create` `pods` in `NS` (mount the secret into a new pod)
5. `create WORKLOAD` - may `create` one of `deployments`, `statefulsets`, `daemonsets`, `jobs`, `cronjobs`
   in `NS` (the first in this order)
6. `exec into POD` - may `create` `pods/exec` in `NS` and a pod in `NS` mounts the secret (the first such
   pod by name)
7. `impersonate` - may `impersonate` `users` through a grant whose namespace is `*` (impersonation is
   cluster-wide, so a namespaced grant doesn't count)

A verb or resource `*` in a grant matches anything (but `*` resources don't match subresources like
`pods/exec` unless the grant lists `*` exactly, which matches everything).

**Output** per query: `secret NS/SECRET:` then one line per subject that has a path, sorted by subject:
`  SUBJECT via PATH`; or `  nobody` if none.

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

std::set<std::string> splitSet(const std::string& s) {
    std::set<std::string> out;
    std::istringstream in(s);
    for (std::string x; std::getline(in, x, ',');) out.insert(x);
    return out;
}

struct Grant {
    std::string subject, ns;
    std::set<std::string> verbs, resources, names;
};

int main() {
    std::vector<Grant> grants;
    std::map<std::string, std::set<std::string>> podSecrets;   // "ns/name" -> secrets
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "grant") {
            Grant g;
            std::string verbs, res, names;
            in >> g.subject >> g.ns >> verbs >> res >> names;
            g.verbs = splitSet(verbs);
            g.resources = splitSet(res);
            if (!names.empty()) g.names = splitSet(names);
            grants.push_back(g);
        } else if (kind == "pod") {
            std::string name, secrets;
            in >> name >> secrets;
            podSecrets[name] = secrets == "-" ? std::set<std::string>{} : splitSet(secrets);
        } else if (kind == "query") {
            std::string ns, secret;
            in >> ns >> secret;
            std::set<std::string> subjects;
            for (const Grant& g : grants) subjects.insert(g.subject);
            auto can = [&](const std::string& who, const std::string& verb, const std::string& res,
                           const std::string& name, bool clusterOnly) {
                for (const Grant& g : grants) {
                    if (g.subject != who || (clusterOnly ? g.ns != "*" : g.ns != "*" && g.ns != ns)) continue;
                    if (!g.verbs.count("*") && !g.verbs.count(verb)) continue;
                    if (!g.resources.count("*") && !g.resources.count(res)) continue;
                    if (!g.names.empty() && (name.empty() || !g.names.count(name))) continue;
                    return true;
                }
                return false;
            };
            std::cout << "secret " << ns << '/' << secret << ":\n";
            bool any = false;
            for (const std::string& s : subjects) {
                std::string path;
                if (can(s, "get", "secrets", secret, false)) path = "get secret";
                else if (can(s, "list", "secrets", "", false)) path = "list secrets";
                else if (can(s, "watch", "secrets", "", false)) path = "watch secrets";
                else if (can(s, "create", "pods", "", false)) path = "create pods";
                if (path.empty())
                    for (const char* w : {"deployments", "statefulsets", "daemonsets", "jobs", "cronjobs"})
                        if (can(s, "create", w, "", false)) { path = std::string("create ") + w; break; }
                if (path.empty() && can(s, "create", "pods/exec", "", false))
                    for (const auto& [pod, secrets] : podSecrets)
                        if (pod.rfind(ns + "/", 0) == 0 && secrets.count(secret)) { path = "exec into " + pod; break; }
                if (path.empty() && can(s, "impersonate", "users", "", true)) path = "impersonate";
                if (!path.empty()) {
                    std::cout << "  " << s << " via " << path << '\n';
                    any = true;
                }
            }
            if (!any) std::cout << "  nobody\n";
        }
    }
}
```

```hint
One helper, `can(subject, verb, resource, name)`, answers every path question; the paths are then a chain of
`if / else if` in priority order.
```

```hint
A request without a name (`list`, `watch`, `create`) never matches a grant that restricts names.
```

```stdin
grant user:alice prod get secrets web-tls
grant user:bob prod list secrets
grant sa:prod/ci prod create deployments,services
grant user:carol prod create pods/exec
grant user:carol prod get pods
grant group:sre * get,list,watch pods,services
grant user:dave * impersonate users
grant user:erin dev * *
pod prod/web-1 web-tls,db-password
pod prod/worker-1 queue-creds
query prod web-tls
query prod db-password
query prod queue-creds
query dev anything
```

```expected
secret prod/web-tls:
  sa:prod/ci via create deployments
  user:alice via get secret
  user:bob via list secrets
  user:carol via exec into prod/web-1
  user:dave via impersonate
secret prod/db-password:
  sa:prod/ci via create deployments
  user:bob via list secrets
  user:carol via exec into prod/web-1
  user:dave via impersonate
secret prod/queue-creds:
  sa:prod/ci via create deployments
  user:bob via list secrets
  user:carol via exec into prod/worker-1
  user:dave via impersonate
secret dev/anything:
  user:dave via impersonate
  user:erin via get secret
```

```stdin
grant u:x ns get secrets other
grant u:y ns watch secrets s
grant u:z ns create cronjobs,jobs
pod ns/a -
query ns s
query other s
```

```expected hidden
secret ns/s:
  u:z via create jobs
secret other/s:
  nobody
```
```stdin
grant sa:ns/deployer ns create statefulsets,daemonsets
grant user:mallory * impersonate groups
grant user:pat ns get secrets
grant user:quinn ns list secrets s1
pod ns/b s1
pod ns/a s1
grant user:rita ns create pods/exec
query ns s1
```

```expected hidden
secret ns/s1:
  sa:ns/deployer via create statefulsets
  user:pat via get secret
  user:rita via exec into ns/a
```

:::

:::exercise Multi-step runtime detection {hard}
Single events are often innocent; sequences are not. Detect ordered sequences of events within a time window,
correlated per container.

**Input:**

- `sequence NAME WINDOW STEP1 ; STEP2 ; ...`: a detection made of ordered steps; each step is a condition of
  one or more `field=value` or `field^=prefix` terms joined by `&` (all must hold)
- events: `TIME container=C field=value ...` (strictly increasing times)

**Matching,** for each sequence and each container independently, for each event of that container:

1. If there is a match in progress whose first step happened more than `WINDOW` seconds ago (`start <
   TIME - WINDOW`), discard it.
2. If a match is in progress and the event satisfies its next step, record it as that step. If it was the
   last step, print `TIME ALERT NAME container=C steps=T1,T2,...` (the times of all steps) and clear the
   match.
3. Otherwise, if no match is in progress and the event satisfies step 1, start a new match (a one-step
   sequence alerts immediately).

Sequences are processed in input order for each event.

**Output:** the alerts, then `N alert(s)`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "0 alert(s)\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

using Event = std::map<std::string, std::string>;

struct Term {
    std::string field, value;
    bool prefix;
};
using Step = std::vector<Term>;

struct Sequence {
    std::string name;
    long window;
    std::vector<Step> steps;
    std::map<std::string, std::vector<long>> progress;   // container -> step times
};

Step parseStep(const std::string& s) {
    Step out;
    std::istringstream in(s);
    for (std::string t; std::getline(in, t, '&');) {
        auto caret = t.find("^=");
        if (caret != std::string::npos) out.push_back({t.substr(0, caret), t.substr(caret + 2), true});
        else out.push_back({t.substr(0, t.find('=')), t.substr(t.find('=') + 1), false});
    }
    return out;
}

bool satisfies(const Step& step, const Event& e) {
    for (const Term& t : step) {
        auto it = e.find(t.field);
        if (it == e.end()) return false;
        if (t.prefix ? it->second.rfind(t.value, 0) != 0 : it->second != t.value) return false;
    }
    return true;
}

int main() {
    std::vector<Sequence> seqs;
    std::string line;
    int alerts = 0;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first;
        if (!(in >> first)) continue;
        if (first == "sequence") {
            Sequence s;
            in >> s.name >> s.window;
            for (std::string tok; in >> tok;)
                if (tok != ";") s.steps.push_back(parseStep(tok));
            seqs.push_back(s);
            continue;
        }
        long t = std::stol(first);
        Event e;
        for (std::string kv; in >> kv;) e[kv.substr(0, kv.find('='))] = kv.substr(kv.find('=') + 1);
        const std::string c = e["container"];
        for (Sequence& s : seqs) {
            auto& prog = s.progress[c];
            if (!prog.empty() && prog.front() < t - s.window) prog.clear();
            bool advanced = false;
            if (!prog.empty() && satisfies(s.steps[prog.size()], e)) {
                prog.push_back(t);
                advanced = true;
            } else if (prog.empty() && satisfies(s.steps[0], e)) {
                prog.push_back(t);
                advanced = true;
            }
            if (advanced && prog.size() == s.steps.size()) {
                ++alerts;
                std::cout << t << " ALERT " << s.name << " container=" << c << " steps=";
                for (std::size_t i = 0; i < prog.size(); ++i) std::cout << (i ? "," : "") << prog[i];
                std::cout << '\n';
                prog.clear();
            }
        }
    }
    std::cout << alerts << " alert(s)\n";
}
```

```hint
State is per (sequence, container): the list of times of the steps matched so far. Its size is the index of
the next step to match.
```

```hint
Expire before matching: an old partial match must not block a fresh start in the same event.
```

```stdin
sequence shell_then_c2 60 evt=execve&proc=sh ; evt=connect&dport=4444
sequence recon_and_steal 30 evt=open&file^=/var/run/secrets/ ; evt=execve&proc=curl ; evt=connect
sequence miner 10 proc=xmrig
10 container=web evt=execve proc=sh
20 container=api evt=connect dport=4444
40 container=web evt=connect dport=4444
100 container=api evt=open file=/var/run/secrets/kubernetes.io/serviceaccount/token
110 container=api evt=execve proc=curl
150 container=api evt=connect dport=443
151 container=api evt=open file=/var/run/secrets/kubernetes.io/serviceaccount/token
160 container=api evt=execve proc=curl
170 container=api evt=connect dport=443
200 container=batch evt=execve proc=xmrig
```

```expected
40 ALERT shell_then_c2 container=web steps=10,40
170 ALERT recon_and_steal container=api steps=151,160,170
200 ALERT miner container=batch steps=200
3 alert(s)
```

```stdin
sequence two 5 a=1 ; b=1
1 container=x a=1
7 container=x b=1
8 container=x a=1
9 container=x a=1 b=1
10 container=y b=1
11 container=x b=1
```

```expected hidden
9 ALERT two container=x steps=8,9
1 alert(s)
```
```stdin
sequence exfil 20 evt=open&file^=/etc/ ; evt=connect&dport=443
sequence single 0 evt=mount
5 container=a evt=open file=/etc/passwd
10 container=b evt=connect dport=443
24 container=a evt=connect dport=443
30 container=a evt=open file=/etc/hosts
51 container=a evt=connect dport=443
52 container=a evt=open file=/etc/group
60 container=a evt=connect dport=443
61 container=c evt=mount
```

```expected hidden
24 ALERT exfil container=a steps=5,24
60 ALERT exfil container=a steps=52,60
61 ALERT single container=c steps=61
3 alert(s)
```

:::

:::exercise Envelope encryption key lifecycle {hard}
Manage the key-encryption keys (KEKs) of an envelope-encryption scheme and track which data encryption keys
(DEKs) each one wraps, so that rotations never make secrets unreadable by accident. (Only key identifiers
are simulated; there is no cryptography here.)

**Commands:**

- `kek create K`: a new enabled KEK; the first one created becomes the **primary**. Print `kek create K`,
  followed by ` (primary)` if it became the primary
- `kek primary K`: make an enabled KEK the primary (else `kek primary K refused: K is not enabled`)
- `kek disable K` / `kek enable K`: disabling the primary is refused (`kek disable K refused: it is the
  primary`); otherwise print `kek disable K: N secret(s) now unreadable` (`N` = secrets whose DEK it wraps)
  or `kek enable K` for enabling
- `kek destroy K`: refused while it wraps any DEK (`kek destroy K refused: wraps N DEK(s)`) or while it is
  the primary (`kek destroy K refused: it is the primary`); `kek destroy! K` forces it (crypto-shredding)
  but is still refused for the primary. A destroyed KEK can't be enabled again (`kek enable K refused: K is
  destroyed`). Print `kek destroy K` on success.
- `write NAME`: encrypt with a fresh DEK (`dek-1`, `dek-2`, ... counting writes) wrapped by the primary:
  `write NAME: dek-N wrapped by K` (an overwrite replaces the old DEK). With no primary:
  `write NAME failed: no primary KEK`.
- `read NAME`: `read NAME: ok (dek-N via K)`, or `read NAME failed: not found` / `failed: KEK K is
  disabled` / `failed: KEK K is destroyed`
- `rewrap`: for each secret in name order whose KEK is not the primary: if its KEK is enabled, re-wrap its
  DEK with the primary (`rewrap NAME: dek-N K -> P`), else `rewrap NAME skipped: KEK K is disabled`
  (or `destroyed`). Print `rewrap: nothing to do` if no secret needed it.
- `status`: each KEK in creation order: `K STATE[, primary]: wraps N DEK(s)` with `STATE` `enabled`,
  `disabled` or `destroyed`.

Unknown KEK names in `kek` commands print `kek COMMAND K refused: no such KEK` (with `COMMAND` the word
used, e.g. `destroy!`).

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
#include <utility>
#include <vector>

int main() {
    std::vector<std::string> order;
    std::map<std::string, std::string> state;            // kek -> enabled/disabled/destroyed
    std::map<std::string, std::pair<int, std::string>> secrets;   // name -> (dek, kek)
    std::string primary;
    int dekCounter = 0;
    auto wraps = [&](const std::string& k) {
        int n = 0;
        for (const auto& [name, s] : secrets) n += s.second == k;
        return n;
    };
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd, a, b;
        if (!(in >> cmd)) continue;
        in >> a >> b;
        if (cmd == "kek") {
            const std::string& op = a;
            const std::string& k = b;
            if (op == "create") {
                order.push_back(k);
                state[k] = "enabled";
                if (primary.empty()) primary = k;
                std::cout << "kek create " << k << (primary == k ? " (primary)" : "") << '\n';
                continue;
            }
            std::string prefix = "kek " + op + " " + k;
            if (!state.count(k)) { std::cout << prefix << " refused: no such KEK\n"; continue; }
            if (op == "primary") {
                if (state[k] != "enabled") std::cout << prefix << " refused: " << k << " is not enabled\n";
                else { primary = k; std::cout << prefix << '\n'; }
            } else if (op == "disable") {
                if (k == primary) std::cout << prefix << " refused: it is the primary\n";
                else {
                    state[k] = state[k] == "destroyed" ? "destroyed" : "disabled";
                    std::cout << prefix << ": " << wraps(k) << " secret(s) now unreadable\n";
                }
            } else if (op == "enable") {
                if (state[k] == "destroyed") std::cout << prefix << " refused: " << k << " is destroyed\n";
                else { state[k] = "enabled"; std::cout << prefix << '\n'; }
            } else if (op == "destroy" || op == "destroy!") {
                if (k == primary) std::cout << prefix << " refused: it is the primary\n";
                else if (op == "destroy" && wraps(k) > 0) std::cout << prefix << " refused: wraps " << wraps(k) << " DEK(s)\n";
                else { state[k] = "destroyed"; std::cout << "kek destroy " << k << '\n'; }
            }
        } else if (cmd == "write") {
            if (primary.empty()) { std::cout << "write " << a << " failed: no primary KEK\n"; continue; }
            secrets[a] = {++dekCounter, primary};
            std::cout << "write " << a << ": dek-" << dekCounter << " wrapped by " << primary << '\n';
        } else if (cmd == "read") {
            auto it = secrets.find(a);
            if (it == secrets.end()) { std::cout << "read " << a << " failed: not found\n"; continue; }
            const std::string& k = it->second.second;
            if (state[k] != "enabled") std::cout << "read " << a << " failed: KEK " << k << " is " << state[k] << '\n';
            else std::cout << "read " << a << ": ok (dek-" << it->second.first << " via " << k << ")\n";
        } else if (cmd == "rewrap") {
            bool any = false;
            for (auto& [name, s] : secrets) {
                if (s.second == primary) continue;
                any = true;
                if (state[s.second] != "enabled") {
                    std::cout << "rewrap " << name << " skipped: KEK " << s.second << " is " << state[s.second] << '\n';
                    continue;
                }
                std::cout << "rewrap " << name << ": dek-" << s.first << ' ' << s.second << " -> " << primary << '\n';
                s.second = primary;
            }
            if (!any) std::cout << "rewrap: nothing to do\n";
        } else if (cmd == "status") {
            for (const auto& k : order)
                std::cout << k << ' ' << state[k] << (k == primary ? ", primary" : "") << ": wraps " << wraps(k) << " DEK(s)\n";
        }
    }
}
```

```hint
The whole state is: KEK states in creation order, the primary's name, and for each secret its DEK number and
the KEK that wraps it. "Wraps N DEKs" is a count over the secrets.
```

```hint
The safe rotation order is create, make primary, rewrap, then disable (watch for errors), and only then
destroy. The tests walk through it, including the unsafe shortcuts.
```

```stdin
kek create kek-2025
write prod/db-password
write prod/api-token
kek create kek-2026
kek primary kek-2026
write prod/web-tls
status
kek disable kek-2025
read prod/db-password
kek enable kek-2025
rewrap
kek disable kek-2025
read prod/db-password
kek destroy kek-2025
status
```

```expected
kek create kek-2025 (primary)
write prod/db-password: dek-1 wrapped by kek-2025
write prod/api-token: dek-2 wrapped by kek-2025
kek create kek-2026
kek primary kek-2026
write prod/web-tls: dek-3 wrapped by kek-2026
kek-2025 enabled: wraps 2 DEK(s)
kek-2026 enabled, primary: wraps 1 DEK(s)
kek disable kek-2025: 2 secret(s) now unreadable
read prod/db-password failed: KEK kek-2025 is disabled
kek enable kek-2025
rewrap prod/api-token: dek-2 kek-2025 -> kek-2026
rewrap prod/db-password: dek-1 kek-2025 -> kek-2026
kek disable kek-2025: 0 secret(s) now unreadable
read prod/db-password: ok (dek-1 via kek-2026)
kek destroy kek-2025
kek-2025 destroyed: wraps 0 DEK(s)
kek-2026 enabled, primary: wraps 3 DEK(s)
```

```stdin
write early
kek create a
kek create b
write s1
kek disable b
kek primary b
kek destroy a
kek destroy! a
kek enable a
read s1
kek primary b
kek enable b
kek primary b
write s2
rewrap
rewrap
kek destroy! b
kek disable nope
kek create c
kek primary c
kek destroy b
kek destroy! b
read s1
rewrap
kek enable b
status
```

```expected hidden
write early failed: no primary KEK
kek create a (primary)
kek create b
write s1: dek-1 wrapped by a
kek disable b: 0 secret(s) now unreadable
kek primary b refused: b is not enabled
kek destroy a refused: it is the primary
kek destroy! a refused: it is the primary
kek enable a
read s1: ok (dek-1 via a)
kek primary b refused: b is not enabled
kek enable b
kek primary b
write s2: dek-2 wrapped by b
rewrap s1: dek-1 a -> b
rewrap: nothing to do
kek destroy! b refused: it is the primary
kek disable nope refused: no such KEK
kek create c
kek primary c
kek destroy b refused: wraps 2 DEK(s)
kek destroy b
read s1 failed: KEK b is destroyed
rewrap s1 skipped: KEK b is destroyed
rewrap s2 skipped: KEK b is destroyed
kek enable b refused: b is destroyed
a enabled: wraps 0 DEK(s)
b destroyed: wraps 2 DEK(s)
c enabled, primary: wraps 0 DEK(s)
```
```stdin
kek create k1
write a
write a
read a
read b
kek create k2
kek disable k2
kek enable k2
kek primary k2
rewrap
kek primary k9
status
```

```expected
kek create k1 (primary)
write a: dek-1 wrapped by k1
write a: dek-2 wrapped by k1
read a: ok (dek-2 via k1)
read b failed: not found
kek create k2
kek disable k2: 0 secret(s) now unreadable
kek enable k2
kek primary k2
rewrap a: dek-2 k1 -> k2
kek primary k9 refused: no such KEK
k1 enabled: wraps 0 DEK(s)
k2 enabled, primary: wraps 1 DEK(s)
```

:::
