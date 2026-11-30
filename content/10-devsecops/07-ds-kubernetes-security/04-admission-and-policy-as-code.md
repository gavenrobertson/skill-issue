---
title: Admission Control and Policy as Code
summary: Mutating and validating admission, webhooks and their failure modes, ValidatingAdmissionPolicy with CEL, OPA Gatekeeper and Kyverno, enforcing image provenance, JSON Patch responses, and rolling policies out with audit before enforce.
---

RBAC decides **who** may create a Deployment. It has no opinion about **what** the Deployment contains: a
privileged container, an image from a random registry, no resource limits. That is the job of **admission
control**, the last gate before an object is stored.

## The admission chain

After authentication and authorization, a write request passes through:

1. **Mutating admission**: plugins and webhooks may **change** the object (add default labels, inject a
   sidecar, set `allowPrivilegeEscalation: false` where unset).
2. **Schema validation** of the (possibly mutated) object.
3. **Validating admission**: plugins and webhooks may only **accept or reject**. They run after all
   mutations, so they see the final object.

Built-in plugins include `NamespaceLifecycle`, `LimitRanger`, `ResourceQuota`, `ServiceAccount`,
`NodeRestriction` and `PodSecurity` (lesson 2). Your own policies plug in as **admission webhooks**: the API
server sends an `AdmissionReview` (the object, the old object for updates, the operation, the user) to an
HTTPS service, which answers:

```json
{
  "apiVersion": "admission.k8s.io/v1",
  "kind": "AdmissionReview",
  "response": {
    "uid": "<the request uid>",
    "allowed": true,
    "patchType": "JSONPatch",
    "patch": "<base64 of a JSON Patch array>"
  }
}
```

A rejection sets `allowed: false` and a `status.message` that `kubectl` shows the user. A mutation returns a
**JSON Patch** (RFC 6902): a list of operations like
`{"op": "add", "path": "/metadata/labels/team", "value": "payments"}`.

### Webhooks are part of your control plane

A webhook that is down or slow affects every matching API request:

- `failurePolicy: Fail` (fail closed): requests are rejected while the webhook is unavailable. Secure, but
  a broken webhook can block deployments, or even its **own** redeployment. Exclude the webhook's namespace
  and `kube-system` with a `namespaceSelector`.
- `failurePolicy: Ignore` (fail open): requests pass unchecked when the webhook is down. Available, but an
  attacker who can disrupt the webhook disables your policy.
- Set short `timeoutSeconds`, run several replicas with a PodDisruptionBudget, and scope `rules` to the
  resources you actually need.

Webhooks must be **idempotent** and free of side effects (the API server may call them more than once, and
dry-run requests must not change anything) and mutations should be **deterministic**: the same input gives
the same patch.

### JSON Pointer escaping

Patch paths are JSON Pointers: `/`-separated tokens, where a literal `~` is written `~0` and a literal `/`
is written `~1`. Label keys such as `app.kubernetes.io/name` contain a slash, and getting the escape wrong
produces a patch that silently targets the wrong field or fails to apply:

```cpp run
#include <iostream>
#include <string>

std::string escapePointerToken(const std::string& token) {
    std::string out;
    for (char c : token) {
        if (c == '~') out += "~0";        // ~ itself is the escape character
        else if (c == '/') out += "~1";
        else out += c;
    }
    return out;
}

int main() {
    for (std::string key : {"team", "app.kubernetes.io/name", "odd~key/with~both"})
        std::cout << "/metadata/labels/" << escapePointerToken(key) << '\n';
}
```

```output
/metadata/labels/team
/metadata/labels/app.kubernetes.io~1name
/metadata/labels/odd~0key~1with~0both
```

## Policy engines

Writing a webhook from scratch for each rule doesn't scale. Policy engines let you write policies as data
and run them in one well-tested webhook:

**ValidatingAdmissionPolicy** (built in, GA since 1.30) evaluates **CEL** expressions inside the API server:
no webhook to operate at all.

```yaml
apiVersion: admissionregistration.k8s.io/v1
kind: ValidatingAdmissionPolicy
metadata: {name: require-memory-limits}
spec:
  failurePolicy: Fail
  matchConstraints:
    resourceRules:
      - {apiGroups: ["apps"], apiVersions: ["v1"], operations: ["CREATE", "UPDATE"], resources: ["deployments"]}
  validations:
    - expression: "object.spec.template.spec.containers.all(c, has(c.resources.limits) && 'memory' in c.resources.limits)"
      message: "every container needs a memory limit"
```

(A `ValidatingAdmissionPolicyBinding` then selects where it applies and whether it denies, warns or audits.
`MutatingAdmissionPolicy` is the newer mutating counterpart.)

**OPA Gatekeeper** uses the Rego language. A `ConstraintTemplate` defines a reusable rule; `Constraint`
objects instantiate it with parameters:

```rego
package k8sallowedrepos

violation[{"msg": msg}] {
  container := input.review.object.spec.containers[_]
  not startswith(container.image, input.parameters.repo)
  msg := sprintf("image %v is not from %v", [container.image, input.parameters.repo])
}
```

**Kyverno** writes policies as Kubernetes YAML and can validate, **mutate**, **generate** resources (such as
a default-deny NetworkPolicy for every new namespace) and **verify image signatures**:

```yaml
apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata: {name: verify-images}
spec:
  validationFailureAction: Enforce
  rules:
    - name: signed-by-ci
      match: {any: [{resources: {kinds: [Pod]}}]}
      verifyImages:
        - imageReferences: ["registry.example.com/*"]
          attestors:
            - entries:
                - keyless:
                    issuer: https://token.actions.githubusercontent.com
                    subject: https://github.com/example-org/*
```

Which to pick is mostly a matter of taste and existing skills; the practices are the same:

- **Policies are code**: in Git, reviewed, unit-tested against example manifests that must pass and must
  fail, and run in CI against rendered manifests (`kyverno apply`, `gator test`, `conftest`) so developers
  learn about violations before they deploy.
- **Audit, then enforce**: start new policies in audit/warn mode, look at what would be blocked, fix or
  exempt it, then switch to enforce.
- **Exceptions are explicit**: scoped to a namespace or workload, with an owner and an expiry, not a
  disabled policy.
- **Image provenance**: allow only your registries, require digests or signature verification, so that the
  supply-chain work from module 5 is actually enforced at deploy time.

:::quiz
A mutating webhook adds `allowPrivilegeEscalation: false` to containers that don't set it. A validating
policy rejects containers where it isn't `false`. A Pod is created without the field. What happens?

- [ ] It is rejected, because validation runs before mutation
- [x] It is admitted: mutation runs first, so validation sees the defaulted value
- [ ] It depends on which webhook was registered first
- [ ] It is admitted, but the field is not set

Mutating admission always runs before validating admission, so validators see the final object.
:::

:::quiz
An image allowlist policy checks `image.startsWith("registry.example.com")`. Which image does it wrongly
admit?

- [ ] `registry.example.com/team/server:1.4.2`
- [x] `registry.example.com.attacker.example/server:1.0`
- [ ] `docker.io/library/nginx:1.27`
- [ ] `registry.example.com/team/server@sha256:...`

Prefix checks on registries must include the trailing `/` (or parse the reference properly), or a
look-alike host passes.
:::

:::exercise Image reference policy {easy}
Normalise container image references and check them against an allowlist.

**Input:** lines `allow REGISTRY` (allowed registry hosts), an optional `require digest`, then lines
`image REF`.

**Normalising** `REF` (a simplified version of the real rules):

1. Split off a digest: everything from `@` on.
2. The **registry** is the part before the first `/` if that part contains a `.` or a `:` or is
   `localhost`; otherwise the registry is `docker.io` and the whole reference is the repository.
3. A `docker.io` repository without a `/` gets the prefix `library/`.
4. The tag is the part after a `:` in the last path component; missing tags become `latest`.

The normalised form is `REGISTRY/REPOSITORY:TAG` plus `@DIGEST` if there was one.

**Checks,** first failure wins: the registry must equal an allowed one (`registry REG not allowed`); if there
is no digest, the tag must not be `latest` (`tag latest not allowed`); with `require digest`, a digest is
required (`digest required`).

**Output:** `REF -> NORMALISED: allowed` or `REF -> NORMALISED: denied (REASON)`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string kind, value;
    while (std::cin >> kind >> value) {
        if (kind == "image") std::cout << value << " -> " << value << ": allowed\n";
    }
}
```

```cpp solution
#include <iostream>
#include <set>
#include <sstream>
#include <string>

int main() {
    std::set<std::string> allowed;
    bool requireDigest = false;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, ref;
        if (!(in >> kind >> ref)) continue;
        if (kind == "allow") { allowed.insert(ref); continue; }
        if (kind == "require") { requireDigest = ref == "digest"; continue; }
        if (kind != "image") continue;
        std::string rest = ref, digest;
        if (auto at = rest.find('@'); at != std::string::npos) { digest = rest.substr(at); rest = rest.substr(0, at); }
        std::string registry = "docker.io", repo = rest;
        if (auto slash = rest.find('/'); slash != std::string::npos) {
            std::string first = rest.substr(0, slash);
            if (first.find('.') != std::string::npos || first.find(':') != std::string::npos || first == "localhost") {
                registry = first;
                repo = rest.substr(slash + 1);
            }
        }
        std::string tag = "latest";
        auto lastSlash = repo.rfind('/');
        auto colon = repo.find(':', lastSlash == std::string::npos ? 0 : lastSlash);
        if (colon != std::string::npos) { tag = repo.substr(colon + 1); repo = repo.substr(0, colon); }
        if (registry == "docker.io" && repo.find('/') == std::string::npos) repo = "library/" + repo;
        std::string norm = registry + "/" + repo + ":" + tag + digest;
        std::string reason;
        if (!allowed.count(registry)) reason = "registry " + registry + " not allowed";
        else if (digest.empty() && tag == "latest") reason = "tag latest not allowed";
        else if (requireDigest && digest.empty()) reason = "digest required";
        std::cout << ref << " -> " << norm << ": " << (reason.empty() ? "allowed" : "denied (" + reason + ")") << '\n';
    }
}
```

```hint
Take the digest off first, then decide on the registry, and only then look for a `:` tag **after the last
`/`**, so that a registry port like `localhost:5000` isn't mistaken for a tag.
```

```stdin
allow registry.example.com
allow docker.io
image registry.example.com/team/server:1.4.2
image nginx
image bitnami/redis:7.2
image registry.example.com.attacker.example/server:1.0
image registry.example.com/team/server
image registry.example.com/team/server@sha256:abc123
```

```expected
registry.example.com/team/server:1.4.2 -> registry.example.com/team/server:1.4.2: allowed
nginx -> docker.io/library/nginx:latest: denied (tag latest not allowed)
bitnami/redis:7.2 -> docker.io/bitnami/redis:7.2: allowed
registry.example.com.attacker.example/server:1.0 -> registry.example.com.attacker.example/server:1.0: denied (registry registry.example.com.attacker.example not allowed)
registry.example.com/team/server -> registry.example.com/team/server:latest: denied (tag latest not allowed)
registry.example.com/team/server@sha256:abc123 -> registry.example.com/team/server:latest@sha256:abc123: allowed
```

```stdin
allow localhost:5000
require digest
image localhost:5000/app:2.0
image localhost:5000/app@sha256:feed
image localhost/app:1
image gcr.io/distroless/cc-debian12:nonroot
```

```expected hidden
localhost:5000/app:2.0 -> localhost:5000/app:2.0: denied (digest required)
localhost:5000/app@sha256:feed -> localhost:5000/app:latest@sha256:feed: allowed
localhost/app:1 -> localhost/app:1: denied (registry localhost not allowed)
gcr.io/distroless/cc-debian12:nonroot -> gcr.io/distroless/cc-debian12:nonroot: denied (registry gcr.io not allowed)
```
:::

:::exercise Mutating and validating admission webhook {hard}
Implement the decision logic of an admission webhook that first mutates pods (returning JSON Patch
operations) and then validates the mutated result.

**Input:** configuration lines `config allow-registry HOST` and `config team NAMESPACE=TEAM`, then requests:

```text
request UID OPERATION NAMESPACE/NAME     (OPERATION: CREATE, UPDATE or DELETE)
label KEY=VALUE                           (zero or more)
container NAME                            (one or more), followed by its fields:
image=REF
privileged=true|false
allowPrivilegeEscalation=true|false
drop=CAP,CAP
limits.memory=QUANTITY
end
```

**Mutation** (CREATE and UPDATE), producing JSON Patch operations in this order:

1. for each container `i` (0-based, in order): if `allowPrivilegeEscalation` is not set,
   `{"op":"add","path":"/spec/containers/i/securityContext/allowPrivilegeEscalation","value":false}`; then if
   `drop` is not set, `{"op":"add","path":"/spec/containers/i/securityContext/capabilities/drop","value":["ALL"]}`
2. if there is no `team` label and the namespace has a configured team:
   `{"op":"add","path":"/metadata/labels/team","value":"TEAM"}`
3. always `{"op":"add","path":"/metadata/labels/policy.example.com~1mutated","value":"true"}`

**Validation** of the mutated pod, violations in this order: `missing required label app`; then per
container: `container C: registry R is not allowed` (`R` = the part of the image before the first `/`; it
must equal an allowed host), `container C: privileged containers are not allowed`,
`container C: allowPrivilegeEscalation must be false`, `container C: memory limit required`.

**Output:** `UID: allowed (DELETE is not checked)` for deletes; otherwise either `UID: allowed with N patch
operation(s)` followed by each operation on its own line indented by two spaces, or `UID: denied` followed by
each violation as `  - MESSAGE` (no patch is returned for a denied request).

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

struct Container {
    std::string name;
    std::map<std::string, std::string> f;
};

struct Request {
    std::string uid, op, ns;
    std::map<std::string, std::string> labels;
    std::vector<Container> containers;
};

std::set<std::string> registries;
std::map<std::string, std::string> teams;

void handle(Request& r) {
    if (r.op == "DELETE") {
        std::cout << r.uid << ": allowed (DELETE is not checked)\n";
        return;
    }
    std::vector<std::string> patch;
    for (std::size_t i = 0; i < r.containers.size(); ++i) {
        auto& f = r.containers[i].f;
        std::string base = "/spec/containers/" + std::to_string(i) + "/securityContext/";
        if (!f.count("allowPrivilegeEscalation")) {
            f["allowPrivilegeEscalation"] = "false";
            patch.push_back("{\"op\":\"add\",\"path\":\"" + base + "allowPrivilegeEscalation\",\"value\":false}");
        }
        if (!f.count("drop")) {
            f["drop"] = "ALL";
            patch.push_back("{\"op\":\"add\",\"path\":\"" + base + "capabilities/drop\",\"value\":[\"ALL\"]}");
        }
    }
    if (!r.labels.count("team") && teams.count(r.ns)) {
        r.labels["team"] = teams[r.ns];
        patch.push_back("{\"op\":\"add\",\"path\":\"/metadata/labels/team\",\"value\":\"" + teams[r.ns] + "\"}");
    }
    patch.push_back("{\"op\":\"add\",\"path\":\"/metadata/labels/policy.example.com~1mutated\",\"value\":\"true\"}");

    std::vector<std::string> violations;
    if (!r.labels.count("app")) violations.push_back("missing required label app");
    for (const Container& c : r.containers) {
        auto get = [&](const std::string& k) { auto it = c.f.find(k); return it == c.f.end() ? std::string() : it->second; };
        std::string image = get("image");
        std::string reg = image.substr(0, image.find('/'));
        const std::string pre = "container " + c.name + ": ";
        if (!registries.count(reg)) violations.push_back(pre + "registry " + reg + " is not allowed");
        if (get("privileged") == "true") violations.push_back(pre + "privileged containers are not allowed");
        if (get("allowPrivilegeEscalation") != "false") violations.push_back(pre + "allowPrivilegeEscalation must be false");
        if (get("limits.memory").empty()) violations.push_back(pre + "memory limit required");
    }
    if (!violations.empty()) {
        std::cout << r.uid << ": denied\n";
        for (const auto& v : violations) std::cout << "  - " << v << '\n';
        return;
    }
    std::cout << r.uid << ": allowed with " << patch.size() << " patch operation(s)\n";
    for (const auto& p : patch) std::cout << "  " << p << '\n';
}

int main() {
    std::string line;
    Request req;
    bool open = false;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first;
        if (!(in >> first)) continue;
        if (first == "config") {
            std::string key, value;
            in >> key >> value;
            if (key == "allow-registry") registries.insert(value);
            else if (key == "team") teams[value.substr(0, value.find('='))] = value.substr(value.find('=') + 1);
        } else if (first == "request") {
            req = Request{};
            std::string target;
            in >> req.uid >> req.op >> target;
            req.ns = target.substr(0, target.find('/'));
            open = true;
        } else if (first == "label") {
            std::string kv;
            in >> kv;
            req.labels[kv.substr(0, kv.find('='))] = kv.substr(kv.find('=') + 1);
        } else if (first == "container") {
            std::string name;
            in >> name;
            req.containers.push_back(Container{name, {}});
        } else if (first == "end") {
            if (open) handle(req);
            open = false;
        } else if (auto eq = first.find('='); eq != std::string::npos && !req.containers.empty()) {
            req.containers.back().f[first.substr(0, eq)] = first.substr(eq + 1);
        }
    }
}
```

```hint
Mutate a copy of the request's fields as you generate each patch operation, so that validation automatically
sees the mutated values.
```

```hint
Build each patch operation as a string exactly as specified; the escape `~1` in the last path is a literal
part of the output (it is how JSON Pointer writes the `/` in `policy.example.com/mutated`).
```

```stdin
config allow-registry registry.example.com
config team prod=payments
request r-1 CREATE prod/web-1
label app=web
container server
image=registry.example.com/team/server:1.4.2
limits.memory=256Mi
container metrics
image=registry.example.com/team/exporter:0.9
drop=ALL
allowPrivilegeEscalation=false
limits.memory=64Mi
end
request r-2 CREATE prod/debug
container shell
image=docker.io/library/busybox:1.36
privileged=true
allowPrivilegeEscalation=true
end
request r-3 DELETE prod/web-1
end
```

```expected
r-1: allowed with 4 patch operation(s)
  {"op":"add","path":"/spec/containers/0/securityContext/allowPrivilegeEscalation","value":false}
  {"op":"add","path":"/spec/containers/0/securityContext/capabilities/drop","value":["ALL"]}
  {"op":"add","path":"/metadata/labels/team","value":"payments"}
  {"op":"add","path":"/metadata/labels/policy.example.com~1mutated","value":"true"}
r-2: denied
  - missing required label app
  - container shell: registry docker.io is not allowed
  - container shell: privileged containers are not allowed
  - container shell: allowPrivilegeEscalation must be false
  - container shell: memory limit required
r-3: allowed (DELETE is not checked)
```

```stdin
config allow-registry registry.example.com
config allow-registry mirror.example.com:5000
request u-9 UPDATE dev/job-7
label app=report
label team=data
container main
image=mirror.example.com:5000/report:2.0.1
limits.memory=1Gi
end
request u-10 CREATE dev/nolimits
label app=x
container c
image=registry.example.com/x:1
end
```

```expected hidden
u-9: allowed with 3 patch operation(s)
  {"op":"add","path":"/spec/containers/0/securityContext/allowPrivilegeEscalation","value":false}
  {"op":"add","path":"/spec/containers/0/securityContext/capabilities/drop","value":["ALL"]}
  {"op":"add","path":"/metadata/labels/policy.example.com~1mutated","value":"true"}
u-10: denied
  - container c: memory limit required
```
```stdin
config allow-registry registry.example.com
request d-1 DELETE prod/anything
end
request c-1 CREATE prod/two
label app=two
label team=core
container a
image=registry.example.com/a:1
allowPrivilegeEscalation=false
limits.memory=1Gi
container b
image=registry.example.com/b:1
drop=NET_RAW
limits.memory=1Gi
end
```

```expected hidden
d-1: allowed (DELETE is not checked)
c-1: allowed with 3 patch operation(s)
  {"op":"add","path":"/spec/containers/0/securityContext/capabilities/drop","value":["ALL"]}
  {"op":"add","path":"/spec/containers/1/securityContext/allowPrivilegeEscalation","value":false}
  {"op":"add","path":"/metadata/labels/policy.example.com~1mutated","value":"true"}
```

:::
