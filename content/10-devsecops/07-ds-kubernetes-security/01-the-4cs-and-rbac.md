---
title: The 4C's and RBAC
summary: Layered cloud-native security (cloud, cluster, container, code), the path of every API request through authentication, authorization and admission, RBAC Roles, ClusterRoles and bindings, how an authorizer evaluates them, and the permissions that quietly amount to cluster-admin.
---

## The 4C's of cloud-native security

Kubernetes security is usually explained as four nested layers, each of which can only be as secure as
the one around it:

| Layer | Examples of controls |
| --- | --- |
| **Cloud** (or data centre) | IAM for the cloud account, private control-plane endpoints, network segmentation, encrypted disks, audit logging |
| **Cluster** | API server authentication and RBAC, admission control, NetworkPolicies, Secrets encryption, audit logs, up-to-date versions |
| **Container** | minimal signed images, non-root users, dropped capabilities, seccomp, read-only filesystems, runtime detection |
| **Code** | memory safety, input validation, dependency hygiene, TLS, secret handling, least-privilege service credentials |

The nesting matters in both directions. A perfect container configuration doesn't help if an attacker can
read etcd's disk from a misconfigured cloud storage snapshot; and a perfect cluster doesn't help if your C++
service has a heap overflow reachable from the internet. Defence in depth means **every** layer assumes the
one inside it may be compromised: if the code is exploited, the container limits what the attacker gets; if
the container is escaped, the cluster limits it further.

## The path of an API request

Every request to the API server (from `kubectl`, a controller, a kubelet, or a pod using its service
account) goes through the same stages:

```text
request -> authentication -> authorization -> mutating admission -> schema validation
        -> validating admission -> etcd
```

1. **Authentication** answers *who are you?* Client certificates, bearer tokens (service account tokens,
   OIDC tokens from your identity provider), or an authenticating proxy. The result is a **user name** and a
   list of **groups**. Kubernetes has no user objects: identities come from outside.
2. **Authorization** answers *may you do this?* For each request the API server builds attributes
   (user, groups, verb, API group, resource, subresource, namespace, name) and asks the configured
   authorizers (`Node`, `RBAC`, optionally webhooks). If none allows it, the answer is **403 Forbidden**.
3. **Admission** answers *is this object acceptable (and should it be changed)?* Lesson 4.

## RBAC

Role-Based Access Control is the standard authorizer. It has four object kinds:

- **Role**: a list of rules valid inside **one namespace**.
- **ClusterRole**: rules that can apply cluster-wide, including to cluster-scoped resources (nodes,
  namespaces, persistent volumes) and non-resource URLs (`/healthz`).
- **RoleBinding**: grants a Role **or a ClusterRole** to subjects, **within the binding's namespace**.
- **ClusterRoleBinding**: grants a ClusterRole to subjects in **every** namespace and cluster-wide.

```yaml
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata: {namespace: prod, name: config-reader}
rules:
  - apiGroups: [""]                     # "" is the core group (pods, services, configmaps, secrets)
    resources: ["configmaps"]
    verbs: ["get", "list", "watch"]
  - apiGroups: [""]
    resources: ["secrets"]
    resourceNames: ["web-tls"]          # only this one Secret
    verbs: ["get"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata: {namespace: prod, name: web-reads-config}
subjects:
  - {kind: ServiceAccount, name: web, namespace: prod}
roleRef: {kind: Role, name: config-reader, apiGroup: rbac.authorization.k8s.io}
```

Properties that the evaluation follows from:

- **Allow-only.** There are no deny rules. Permissions are the **union** of every rule in every role bound
  to the user or any of their groups. To take a permission away you must find and remove every grant.
- **Verbs** map to HTTP methods: `get`, `list`, `watch`, `create`, `update`, `patch`, `delete`,
  `deletecollection`, plus special ones such as `escalate`, `bind` and `impersonate`. `*` matches all.
- **Subresources** are separate: `pods/exec`, `pods/log`, `deployments/scale`. Permission on `pods` does not
  include `pods/exec`.
- **`resourceNames`** restricts a rule to named objects. It cannot restrict `list`, `watch` or `create`
  (those requests have no name), a common source of surprise.
- A RoleBinding referencing a **ClusterRole** grants that ClusterRole's rules **only in the binding's
  namespace**. This is how you reuse one `view` or `edit` role across many namespaces.
- Service accounts authenticate as user `system:serviceaccount:<namespace>:<name>`, in the groups
  `system:serviceaccounts`, `system:serviceaccounts:<namespace>` and `system:authenticated`.

```bash
kubectl auth can-i create deployments --namespace prod --as alice
kubectl auth can-i --list --as system:serviceaccount:prod:web -n prod
```

A tiny authorizer shows how little logic is involved: collect the bindings that apply to the subject and the
namespace, and look for any rule that matches.

```cpp run
#include <iostream>
#include <set>
#include <string>
#include <vector>

struct Rule { std::set<std::string> verbs, resources; };
struct Binding { std::string ns, subject; std::vector<Rule> rules; };   // "*" ns = ClusterRoleBinding

bool has(const std::set<std::string>& s, const std::string& v) { return s.count("*") || s.count(v); }

bool allowed(const std::vector<Binding>& bs, const std::string& who, const std::string& verb,
             const std::string& resource, const std::string& ns) {
    for (const Binding& b : bs) {
        if (b.subject != who || (b.ns != "*" && b.ns != ns)) continue;
        for (const Rule& r : b.rules)
            if (has(r.verbs, verb) && has(r.resources, resource)) return true;
    }
    return false;   // RBAC has no deny rules: no match means forbidden
}

int main() {
    Rule view{{"get", "list", "watch"}, {"pods", "services"}};
    std::vector<Binding> bindings = {{"dev", "alice", {view}}, {"*", "ops", {Rule{{"get"}, {"*"}}}}};
    std::cout << std::boolalpha;
    std::cout << "alice list pods in dev:   " << allowed(bindings, "alice", "list", "pods", "dev") << '\n';
    std::cout << "alice list pods in prod:  " << allowed(bindings, "alice", "list", "pods", "prod") << '\n';
    std::cout << "alice delete pods in dev: " << allowed(bindings, "alice", "delete", "pods", "dev") << '\n';
    std::cout << "ops get secrets in prod:  " << allowed(bindings, "ops", "get", "secrets", "prod") << '\n';
}
```

```output
alice list pods in dev:   true
alice list pods in prod:  false
alice delete pods in dev: false
ops get secrets in prod:  true
```

## Permissions that amount to cluster-admin

Some permissions look modest but let the holder **gain more permissions**. Review them like `root`:

| Permission | Why it is dangerous |
| --- | --- |
| `*` on `*` | everything, including all of the below |
| `get`/`list`/`watch` on `secrets` | every service account token and credential in scope; `list` returns the values too |
| `create` on `pods` (or Deployments, Jobs, DaemonSets...) | run a pod that mounts any Secret in the namespace, uses any service account there, or (without Pod Security) mounts the host filesystem |
| `create` on `pods/exec`, `pods/attach` | run commands in other workloads' containers, with their credentials |
| `escalate`, `bind` on roles | create or bind roles with permissions you don't have |
| `impersonate` on users/groups/serviceaccounts | act as anyone, e.g. `--as=system:admin` |
| any verb on `nodes/proxy` | talk to kubelets directly, bypassing admission and audit |
| `update` on `validatingwebhookconfigurations` | switch off the policies that protect everything else |

The kubelet itself is restricted by the **Node authorizer** and the `NodeRestriction` admission plugin, so a
compromised node can only read Secrets for pods scheduled on it. The same thinking applies to your own
service accounts: an application that only reads one ConfigMap should have exactly that.

> **Tip:** Give each workload its **own** service account and set `automountServiceAccountToken: false`
> wherever the application doesn't call the Kubernetes API. Most applications don't, and the default
> service account token mounted into every pod is a gift to an attacker who gets code execution.

:::quiz
Alice has a ClusterRoleBinding to a ClusterRole that allows `get, list` on `pods`, and a RoleBinding in
namespace `prod` to a Role that allows `delete` on `pods`. Which requests are allowed?

- [x] `list pods` in `staging`
- [x] `delete pods` in `prod`
- [ ] `delete pods` in `staging`
- [x] `get pods` in `prod`

Permissions are the union of all applicable grants. The ClusterRoleBinding applies everywhere; the
RoleBinding only in `prod`.
:::

:::quiz
A Role has the rule `resources: [secrets], resourceNames: [web-tls], verbs: [get, list]`. Can the subject
`list` secrets in that namespace?

- [ ] Yes, but only `web-tls` is returned
- [x] No, because a `list` request has no object name, so the rule can't match it
- [ ] Yes, all secrets
- [ ] Only with `--field-selector`

`resourceNames` only matches requests that name an object (`get`, `update`, `delete`, `patch`). Listing is a
collection request. That is fortunate here: `list` on secrets would expose every value.
:::

:::exercise Risky RBAC audit {easy}
Flag roles whose rules grant dangerous permissions.

**Input:** rule lines `ROLE VERBS RESOURCES` (comma-separated lists; `*` is a wildcard). A role can have
several lines.

**Flags,** checked over all of a role's rules (a rule with `*` in the verb or resource list matches any verb or
resource):

- `wildcard`: some rule has `*` in its verbs or resources
- `read-secrets`: some rule allows `get`, `list` or `watch` on `secrets`
- `escalation`: some rule allows `escalate`, `bind` or `impersonate` (on any resource)
- `exec`: some rule allows `create` on `pods/exec` or `pods/attach`
- `workload-create`: some rule allows `create` on `pods`, `deployments`, `daemonsets`, `statefulsets`,
  `jobs` or `cronjobs`
- `node-proxy`: some rule mentions `nodes/proxy`, or allows any verb on all resources via `*`

**Output:** one line per role, in order of first appearance: `ROLE: FLAG FLAG ...` in the order listed
above, or `ROLE: ok`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string role, verbs, resources;
    while (std::cin >> role >> verbs >> resources) {
        std::cout << role << ": ok\n";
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

std::set<std::string> split(const std::string& s) {
    std::set<std::string> out;
    std::istringstream in(s);
    for (std::string x; std::getline(in, x, ',');) out.insert(x);
    return out;
}

int main() {
    const std::vector<std::string> names = {"wildcard", "read-secrets", "escalation", "exec", "workload-create", "node-proxy"};
    std::vector<std::string> order;
    std::map<std::string, std::set<std::string>> flags;
    std::string role, verbsText, resText;
    while (std::cin >> role >> verbsText >> resText) {
        if (!flags.count(role)) { order.push_back(role); flags[role]; }
        auto verbs = split(verbsText), res = split(resText);
        auto verb = [&](const std::string& v) { return verbs.count("*") || verbs.count(v); };
        auto resource = [&](const std::string& r) { return res.count("*") || res.count(r); };
        auto& f = flags[role];
        if (verbs.count("*") || res.count("*")) f.insert("wildcard");
        if (resource("secrets") && (verb("get") || verb("list") || verb("watch"))) f.insert("read-secrets");
        if (verb("escalate") || verb("bind") || verb("impersonate")) f.insert("escalation");
        if (verb("create") && (resource("pods/exec") || resource("pods/attach"))) f.insert("exec");
        for (const char* w : {"pods", "deployments", "daemonsets", "statefulsets", "jobs", "cronjobs"})
            if (verb("create") && resource(w)) f.insert("workload-create");
        if (res.count("nodes/proxy") || res.count("*")) f.insert("node-proxy");
    }
    for (const auto& r : order) {
        std::cout << r << ':';
        if (flags[r].empty()) std::cout << " ok";
        for (const auto& n : names)
            if (flags[r].count(n)) std::cout << ' ' << n;
        std::cout << '\n';
    }
}
```

```hint
Write two small helpers per rule, `verb(v)` and `resource(r)`, that also return true when the list contains
`*`. Every flag is then a one-line condition.
```

```stdin
viewer get,list,watch pods,services,configmaps
ci-deployer create,update,patch deployments
ci-deployer get secrets
debugger create pods/exec
debugger get pods
admin * *
binder bind,escalate roles
```

```expected
viewer: ok
ci-deployer: read-secrets workload-create
debugger: exec
admin: wildcard read-secrets escalation exec workload-create node-proxy
binder: escalation
```

```stdin
metrics get nodes/proxy
lister list *
nothing get configmaps
```

```expected hidden
metrics: node-proxy
lister: wildcard read-secrets node-proxy
nothing: ok
```
:::

:::exercise RBAC authorizer {medium}
Implement the RBAC authorizer for roles, cluster roles, bindings, groups and service accounts.

**Input:**

- `role NS/NAME VERBS RESOURCES [NAMES]`: a rule of a namespaced Role (several lines may add rules to one role)
- `clusterrole NAME VERBS RESOURCES [NAMES]`: a rule of a ClusterRole
- `rolebinding NS/NAME KIND/ROLE SUBJECTS`: `KIND` is `Role` (a Role in the same namespace) or
  `ClusterRole`
- `clusterrolebinding NAME ROLE SUBJECTS`: always a ClusterRole
- `member USER GROUP`: a user belongs to a group
- `can SUBJECT VERB RESOURCE NAMESPACE [NAME]`: a request; `NAMESPACE` is `-` for cluster-scoped resources

Lists are comma-separated, `*` matches anything; `NAMES` optionally restricts a rule to those object names (a
request with no name never matches such a rule). Subjects are `user:NAME`, `group:NAME` or
`sa:NS/NAME`. A service account `sa:NS/NAME` is in the groups `system:serviceaccounts`,
`system:serviceaccounts:NS` and `system:authenticated`; every user is in `system:authenticated` (plus their
`member` groups).

**Rules:** a RoleBinding grants its role's rules only for requests in its namespace (never for cluster-scoped
requests). A ClusterRoleBinding grants everywhere.

**Output** for each request: `allow (BINDING_KIND NAME -> ROLE_KIND ROLE)` naming the first binding in input
order that grants it (`BINDING_KIND` is `rolebinding NS/NAME` or `clusterrolebinding NAME`), or `deny`.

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
#include <set>
#include <sstream>
#include <string>
#include <vector>

std::set<std::string> split(const std::string& s) {
    std::set<std::string> out;
    std::istringstream in(s);
    for (std::string x; std::getline(in, x, ',');) out.insert(x);
    return out;
}

struct Rule {
    std::set<std::string> verbs, resources, names;
};
struct Binding {
    std::string label, ns, roleKind, roleKey, roleName;   // ns empty for cluster bindings
    std::set<std::string> subjects;
};

int main() {
    std::map<std::string, std::vector<Rule>> roles;   // "Role:ns/name" or "ClusterRole:name"
    std::vector<Binding> bindings;
    std::map<std::string, std::set<std::string>> groupsOf;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "role" || kind == "clusterrole") {
            std::string name, verbs, res, names;
            in >> name >> verbs >> res;
            in >> names;
            Rule r{split(verbs), split(res), names.empty() ? std::set<std::string>{} : split(names)};
            roles[(kind == "role" ? "Role:" : "ClusterRole:") + name].push_back(r);
        } else if (kind == "rolebinding") {
            std::string name, ref, subjects;
            in >> name >> ref >> subjects;
            Binding b;
            b.ns = name.substr(0, name.find('/'));
            b.label = "rolebinding " + name;
            b.roleKind = ref.substr(0, ref.find('/'));
            b.roleName = ref.substr(ref.find('/') + 1);
            b.roleKey = b.roleKind == "Role" ? "Role:" + b.ns + "/" + b.roleName : "ClusterRole:" + b.roleName;
            b.subjects = split(subjects);
            bindings.push_back(b);
        } else if (kind == "clusterrolebinding") {
            std::string name, role, subjects;
            in >> name >> role >> subjects;
            bindings.push_back({"clusterrolebinding " + name, "", "ClusterRole", "ClusterRole:" + role, role, split(subjects)});
        } else if (kind == "member") {
            std::string user, group;
            in >> user >> group;
            groupsOf[user].insert(group);
        } else if (kind == "can") {
            std::string subject, verb, resource, ns, name;
            in >> subject >> verb >> resource >> ns >> name;
            std::set<std::string> identities = {subject, "group:system:authenticated"};
            if (subject.rfind("sa:", 0) == 0) {
                std::string saNs = subject.substr(3, subject.find('/') - 3);
                identities.insert("group:system:serviceaccounts");
                identities.insert("group:system:serviceaccounts:" + saNs);
            } else if (subject.rfind("user:", 0) == 0) {
                for (const auto& g : groupsOf[subject.substr(5)]) identities.insert("group:" + g);
            }
            std::string verdict = "deny";
            for (const Binding& b : bindings) {
                if (!b.ns.empty() && b.ns != ns) continue;
                bool applies = false;
                for (const auto& id : identities) applies = applies || b.subjects.count(id);
                if (!applies) continue;
                bool ok = false;
                for (const Rule& r : roles[b.roleKey]) {
                    bool v = r.verbs.count("*") || r.verbs.count(verb);
                    bool res = r.resources.count("*") || r.resources.count(resource);
                    bool n = r.names.empty() || (!name.empty() && r.names.count(name));
                    if (v && res && n) { ok = true; break; }
                }
                if (ok) { verdict = "allow (" + b.label + " -> " + b.roleKind + " " + b.roleName + ")"; break; }
            }
            std::cout << verdict << '\n';
        }
    }
}
```

```hint
First expand the requesting subject into the full set of identities it has: itself, its groups, and the
implicit groups. A binding applies if any of its subjects is in that set.
```

```hint
Cluster-scoped requests use namespace `-`, which no RoleBinding's namespace equals, so the namespace check
handles them for free.
```

```stdin
role prod/config-reader get,list configmaps
role prod/config-reader get secrets web-tls
clusterrole view get,list,watch pods,services,configmaps
clusterrole node-reader get,list nodes
rolebinding prod/web-config Role/config-reader sa:prod/web
rolebinding dev/devs-view ClusterRole/view group:developers
clusterrolebinding sre-nodes node-reader group:sre
member alice developers
member bob sre
can sa:prod/web get configmaps prod
can sa:prod/web get secrets prod web-tls
can sa:prod/web get secrets prod db-password
can sa:prod/web list secrets prod
can sa:prod/web get configmaps dev
can user:alice list pods dev
can user:alice list pods prod
can user:bob list nodes -
can user:alice list nodes -
```

```expected
allow (rolebinding prod/web-config -> Role config-reader)
allow (rolebinding prod/web-config -> Role config-reader)
deny
deny
deny
allow (rolebinding dev/devs-view -> ClusterRole view)
deny
allow (clusterrolebinding sre-nodes -> ClusterRole node-reader)
deny
```

```stdin
clusterrole everything * *
clusterrole sa-reader get configmaps
rolebinding ci/all-sas ClusterRole/sa-reader group:system:serviceaccounts:ci
clusterrolebinding authenticated-everything everything group:system:authenticated
role ci/r delete pods
rolebinding ci/rb Role/r user:carol
can sa:ci/builder get configmaps ci
can user:nobody delete nodes -
can sa:other/x get configmaps ci
```

```expected hidden
allow (rolebinding ci/all-sas -> ClusterRole sa-reader)
allow (clusterrolebinding authenticated-everything -> ClusterRole everything)
allow (clusterrolebinding authenticated-everything -> ClusterRole everything)
```
:::
