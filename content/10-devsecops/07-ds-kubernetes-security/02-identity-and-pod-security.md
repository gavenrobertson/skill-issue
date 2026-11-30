---
title: Workload Identity and Pod Security
summary: ServiceAccounts and short-lived bound tokens, what a token proves and how the API server validates it, securityContext settings that harden a container, and the Pod Security Standards (privileged, baseline, restricted) enforced by Pod Security Admission.
---

## ServiceAccounts and their tokens

Pods authenticate to the API server as a **ServiceAccount**. Since Kubernetes 1.22, the kubelet mounts a
**projected, bound token** obtained from the TokenRequest API, instead of the old long-lived Secret-based
tokens:

```yaml
spec:
  serviceAccountName: web
  automountServiceAccountToken: true   # false if the app never calls the API
  volumes:
    - name: vault-token
      projected:
        sources:
          - serviceAccountToken:
              audience: vault.example.com
              expirationSeconds: 600
              path: token
```

A bound token is a signed JWT whose claims include:

| Claim | Meaning |
| --- | --- |
| `iss` | the issuer (the cluster's service-account issuer URL) |
| `sub` | `system:serviceaccount:<namespace>:<name>` |
| `aud` | audiences it is valid for: the API server's own, or e.g. `vault.example.com` |
| `exp`, `nbf`, `iat` | expiry, not-before and issued-at times (seconds since the epoch) |
| `kubernetes.io` | the **bound object**: the pod's name and UID (and node) |

Validation checks the **signature** first (with the issuer's public keys, published through OIDC discovery
so that external systems such as Vault or a cloud IAM can verify tokens too), then the claims: the issuer,
the audience, the time window, and that the bound pod **still exists with the same UID**. Delete the pod and
its token stops working, even before it expires. That property, plus short lifetimes that the kubelet
renews automatically, is what makes stolen bound tokens far less valuable than the old static ones.

> **Warning:** An audience is a security boundary. A token minted for `vault.example.com` must be rejected by
> the API server, and vice versa; otherwise any service that receives a token can replay it against every
> other service that trusts the same issuer.

**Workload identity** extends this to the cloud: the cloud IAM trusts the cluster's issuer, so a pod's
projected token can be exchanged for short-lived cloud credentials. No static cloud keys in Secrets.

## securityContext

The `securityContext` (pod-level, overridable per container) turns the container concepts from module 5 into
settings the kubelet enforces:

```yaml
spec:
  securityContext:
    runAsNonRoot: true
    runAsUser: 10001
    seccompProfile: {type: RuntimeDefault}
  containers:
    - name: server
      image: registry.example.com/team/server@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
      securityContext:
        allowPrivilegeEscalation: false
        readOnlyRootFilesystem: true
        capabilities: {drop: ["ALL"]}
      volumeMounts:
        - {name: tmp, mountPath: /tmp}   # writable scratch space despite the read-only root
  volumes:
    - {name: tmp, emptyDir: {sizeLimit: 64Mi}}
```

| Setting | What it prevents |
| --- | --- |
| `runAsNonRoot: true` | the kubelet refuses to start a container whose effective UID is 0 |
| `runAsUser` | sets the UID explicitly instead of trusting the image's `USER` |
| `allowPrivilegeEscalation: false` | sets `no_new_privs`: setuid binaries and file capabilities can't raise privileges |
| `readOnlyRootFilesystem: true` | an attacker can't drop tools or modify binaries; writable paths are explicit volumes |
| `capabilities.drop: [ALL]` | removes the root-like powers (`CAP_NET_RAW`, `CAP_SYS_ADMIN`, ...) a container gets by default |
| `seccompProfile: RuntimeDefault` | blocks rarely needed, dangerous system calls (`keyctl`, `unshare` and others) |
| `privileged: true` (avoid) | **disables nearly all isolation**: all devices, all capabilities, no seccomp |

`hostNetwork`, `hostPID` and `hostIPC` put the pod in the **node's** namespaces, and `hostPath` volumes mount
node directories. Each of them breaks the isolation from module 5 and should be reserved for node agents.
`hostUsers: false` (user namespaces, beta) maps container root to an unprivileged host UID.

A C++ service that follows module 5's advice (static or distroless image, numeric non-root user, writes only
to `/tmp` or mounted volumes, listens on a port above 1024) runs under all of these settings unchanged.

## Pod Security Standards

The **Pod Security Standards** define three profiles:

- **privileged**: unrestricted, for trusted system workloads (CNI, CSI, monitoring agents).
- **baseline**: prevents known privilege escalations: no host namespaces, no privileged containers, only a
  safe list of added capabilities, no `hostPath` volumes, no host ports, no `Unconfined` seccomp.
- **restricted**: hardening best practice on top of baseline: must run as non-root, must set
  `allowPrivilegeEscalation: false`, must drop `ALL` capabilities (only `NET_BIND_SERVICE` may be added
  back), must use the `RuntimeDefault` or `Localhost` seccomp profile, only safe volume types.

They are enforced by the built-in **Pod Security Admission** controller, configured with namespace labels,
each mode independently:

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: prod
  labels:
    pod-security.kubernetes.io/enforce: restricted   # reject violating pods
    pod-security.kubernetes.io/enforce-version: v1.31
    pod-security.kubernetes.io/warn: restricted      # warn the client
    pod-security.kubernetes.io/audit: restricted     # annotate the audit log
```

A sensible rollout: label namespaces with `warn` and `audit` first, fix what they report, then `enforce`.
Admission checks run when pods are **created**, including pods created by controllers. That means a
Deployment with a violating template is accepted but its ReplicaSet fails to create pods, which shows up as
events on the ReplicaSet, not as an error from `kubectl apply`.

:::quiz
A token's claims are `aud: [vault.example.com]`, it expires in 5 minutes, and its bound pod still exists. It
is sent to the Kubernetes API server. What happens?

- [ ] It is accepted, because the signature and expiry are valid
- [x] It is rejected, because the API server is not in its audience
- [ ] It is accepted with read-only permissions
- [ ] It is accepted only from inside the pod

Audience checks stop a token issued for one service from being replayed against another.
:::

:::quiz
Which settings does the **restricted** Pod Security Standard require (not merely allow)?

- [x] `allowPrivilegeEscalation: false`
- [x] dropping `ALL` capabilities
- [ ] `readOnlyRootFilesystem: true`
- [x] `runAsNonRoot: true`

`readOnlyRootFilesystem` is good practice but not part of the standard; enforce it with your own policy
(lesson 4) if you want it.
:::

:::exercise Effective securityContext {easy}
Merge pod-level and container-level security settings and find containers that cannot start.

**Input:** `image UID` (the numeric user the image's `USER` instruction sets; `0` for root), then
`pod KEY=VALUE ...` (pod-level settings, possibly none), then `container NAME KEY=VALUE ...` lines. Keys:
`runAsUser` (integer), `runAsNonRoot`, `allowPrivilegeEscalation`, `readOnlyRootFilesystem`, `privileged`
(`true`/`false`), `seccomp` (a profile name). Only `runAsUser`, `runAsNonRoot` and `seccomp` may appear at pod
level.

**Rules:** a container-level value overrides the pod-level one, which overrides the default. Defaults:
`runAsUser` = the image UID, `runAsNonRoot` false, `allowPrivilegeEscalation` true, `readOnlyRootFilesystem`
false, `privileged` false, `seccomp` `Unset`.

**Output** per container:

- `NAME: invalid (privileged requires allowPrivilegeEscalation)` if `privileged` is true and
  `allowPrivilegeEscalation` was explicitly set false;
- else `NAME: cannot start (runAsNonRoot with uid 0)` if `runAsNonRoot` is true and the UID is 0;
- else `NAME: uid=U nonroot=B privesc=B rofs=B privileged=B seccomp=S`.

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

using Settings = std::map<std::string, std::string>;

Settings parse(std::istringstream& in) {
    Settings s;
    for (std::string kv; in >> kv;) {
        auto eq = kv.find('=');
        s[kv.substr(0, eq)] = kv.substr(eq + 1);
    }
    return s;
}

int main() {
    std::string line, imageUid = "0";
    Settings pod;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "image") in >> imageUid;
        else if (kind == "pod") pod = parse(in);
        else if (kind == "container") {
            std::string name;
            in >> name;
            Settings c = parse(in);
            Settings eff = {{"runAsUser", imageUid}, {"runAsNonRoot", "false"}, {"allowPrivilegeEscalation", "true"},
                            {"readOnlyRootFilesystem", "false"}, {"privileged", "false"}, {"seccomp", "Unset"}};
            for (const auto& [k, v] : pod) eff[k] = v;
            for (const auto& [k, v] : c) eff[k] = v;
            std::cout << name << ": ";
            if (eff["privileged"] == "true" && c.count("allowPrivilegeEscalation") && c["allowPrivilegeEscalation"] == "false")
                std::cout << "invalid (privileged requires allowPrivilegeEscalation)\n";
            else if (eff["runAsNonRoot"] == "true" && eff["runAsUser"] == "0")
                std::cout << "cannot start (runAsNonRoot with uid 0)\n";
            else
                std::cout << "uid=" << eff["runAsUser"] << " nonroot=" << eff["runAsNonRoot"] << " privesc="
                          << eff["allowPrivilegeEscalation"] << " rofs=" << eff["readOnlyRootFilesystem"]
                          << " privileged=" << eff["privileged"] << " seccomp=" << eff["seccomp"] << '\n';
        }
    }
}
```

```hint
Build the effective settings in three layers on one `std::map`: defaults, then pod values, then container
values. Later writes win.
```

```stdin
image 0
pod runAsNonRoot=true runAsUser=10001 seccomp=RuntimeDefault
container server allowPrivilegeEscalation=false readOnlyRootFilesystem=true
container migrate runAsUser=0
container debug seccomp=Unconfined
```

```expected
server: uid=10001 nonroot=true privesc=false rofs=true privileged=false seccomp=RuntimeDefault
migrate: cannot start (runAsNonRoot with uid 0)
debug: uid=10001 nonroot=true privesc=true rofs=false privileged=false seccomp=Unconfined
```

```stdin
image 65532
pod
container app
container agent privileged=true allowPrivilegeEscalation=false
container root runAsNonRoot=true runAsUser=0 privileged=true
```

```expected hidden
app: uid=65532 nonroot=false privesc=true rofs=false privileged=false seccomp=Unset
agent: invalid (privileged requires allowPrivilegeEscalation)
root: cannot start (runAsNonRoot with uid 0)
```
:::

:::exercise Validate a service account token {medium}
Check the claims of service account tokens as the API server (or another verifier) does after the signature
check.

**Input:** `issuer URL`, `now SECONDS`, `audience AUD` (the audience this verifier accepts) and
`pod NS/NAME UID` lines for pods that currently exist. Then one token per line:
`token ID CLAIM=VALUE ...` with claims `iss`, `sub`, `aud` (comma-separated), `exp`, `nbf` and the optional
binding `pod=NS/NAME` and `uid=UID`. A token may omit `exp` and `nbf`.

**Checks,** in this order; the first failure decides:

1. `iss` equals the issuer, else `wrong issuer`
2. `sub` has the form `system:serviceaccount:NS:NAME` with non-empty parts, else `malformed subject`
3. `aud` contains the accepted audience, else `audience mismatch`
4. if `nbf` is present: `now >= nbf`, else `not yet valid`
5. if `exp` is present: `now < exp`, else `expired`
6. if bound to a pod: the pod exists **and** has that UID, else `bound pod no longer exists`

**Output:** `ID: rejected (REASON)`, or `ID: valid as system:serviceaccount:NS:NAME, expires in N s`, or,
with no `exp`, `ID: valid as ... (legacy token without expiry: rotate it)`.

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

int main() {
    std::string line, issuer, audience;
    long now = 0;
    std::map<std::string, std::string> pods;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "issuer") in >> issuer;
        else if (kind == "now") in >> now;
        else if (kind == "audience") in >> audience;
        else if (kind == "pod") { std::string p, uid; in >> p >> uid; pods[p] = uid; }
        else if (kind == "token") {
            std::string id;
            in >> id;
            std::map<std::string, std::string> c;
            for (std::string kv; in >> kv;) {
                auto eq = kv.find('=');
                c[kv.substr(0, eq)] = kv.substr(eq + 1);
            }
            std::string reason;
            const std::string prefix = "system:serviceaccount:";
            std::string sub = c["sub"];
            std::string rest = sub.rfind(prefix, 0) == 0 ? sub.substr(prefix.size()) : "";
            auto colon = rest.find(':');
            std::set<std::string> auds;
            std::istringstream as(c["aud"]);
            for (std::string a; std::getline(as, a, ',');) auds.insert(a);
            if (c["iss"] != issuer) reason = "wrong issuer";
            else if (colon == std::string::npos || colon == 0 || colon + 1 == rest.size() || rest.find(':', colon + 1) != std::string::npos)
                reason = "malformed subject";
            else if (!auds.count(audience)) reason = "audience mismatch";
            else if (c.count("nbf") && now < std::stol(c["nbf"])) reason = "not yet valid";
            else if (c.count("exp") && now >= std::stol(c["exp"])) reason = "expired";
            else if (c.count("pod") && (!pods.count(c["pod"]) || pods[c["pod"]] != c["uid"])) reason = "bound pod no longer exists";
            std::cout << id << ": ";
            if (!reason.empty()) std::cout << "rejected (" << reason << ")\n";
            else if (c.count("exp")) std::cout << "valid as " << sub << ", expires in " << std::stol(c["exp"]) - now << " s\n";
            else std::cout << "valid as " << sub << " (legacy token without expiry: rotate it)\n";
        }
    }
}
```

```hint
Parse the claims into a `std::map<std::string, std::string>` and then run the checks as an `if / else if`
chain in the specified order.
```

```stdin
issuer https://kubernetes.default.svc
now 1700000000
audience https://kubernetes.default.svc
pod prod/web-7d9f 6f1c-0001
token t1 iss=https://kubernetes.default.svc sub=system:serviceaccount:prod:web aud=https://kubernetes.default.svc nbf=1699999400 exp=1700000600 pod=prod/web-7d9f uid=6f1c-0001
token t2 iss=https://kubernetes.default.svc sub=system:serviceaccount:prod:web aud=vault.example.com nbf=1699999400 exp=1700000600
token t3 iss=https://kubernetes.default.svc sub=system:serviceaccount:prod:web aud=https://kubernetes.default.svc exp=1700000000
token t4 iss=https://kubernetes.default.svc sub=system:serviceaccount:prod:web aud=https://kubernetes.default.svc exp=1700000600 pod=prod/web-7d9f uid=6f1c-0002
token t5 iss=https://kubernetes.default.svc sub=system:serviceaccount:ci:builder aud=https://kubernetes.default.svc
token t6 iss=https://issuer.example.com sub=system:serviceaccount:prod:web aud=https://kubernetes.default.svc
```

```expected
t1: valid as system:serviceaccount:prod:web, expires in 600 s
t2: rejected (audience mismatch)
t3: rejected (expired)
t4: rejected (bound pod no longer exists)
t5: valid as system:serviceaccount:ci:builder (legacy token without expiry: rotate it)
t6: rejected (wrong issuer)
```

```stdin
issuer iss-a
now 100
audience api
token a iss=iss-a sub=system:serviceaccount:ns aud=api
token b iss=iss-a sub=system:serviceaccount::x aud=api
token c iss=iss-a sub=system:serviceaccount:ns:x aud=other,api nbf=101 exp=200
token d iss=iss-a sub=system:serviceaccount:ns:x aud=other,api nbf=100 exp=101 pod=ns/gone uid=1
token e iss=iss-a sub=system:serviceaccount:ns:x aud=other,api nbf=100 exp=101
token f iss=iss-a sub=user:ns:x aud=api
```

```expected hidden
a: rejected (malformed subject)
b: rejected (malformed subject)
c: rejected (not yet valid)
d: rejected (bound pod no longer exists)
e: valid as system:serviceaccount:ns:x, expires in 1 s
f: rejected (malformed subject)
```
:::

:::exercise Pod Security Standards checker {hard}
Check pods against the baseline and restricted Pod Security Standards (a faithful subset), reporting every
violation the way Pod Security Admission does.

**Input:** the first line is `level baseline` or `level restricted`. Then one or more pods:

```text
pod NAME
hostNetwork|hostPID|hostIPC true|false
runAsNonRoot true|false          (pod level)
runAsUser N                      (pod level)
seccomp RuntimeDefault|Localhost|Unconfined   (pod level)
volume NAME TYPE                 (TYPE e.g. hostPath, emptyDir, configMap, secret, ...)
container NAME
  privileged true|false
  add CAP,CAP,...                (capabilities.add)
  drop CAP,CAP,...               (capabilities.drop)
  allowPrivilegeEscalation true|false
  runAsNonRoot true|false
  runAsUser N
  seccomp PROFILE
  hostPort N
```

Lines after `container` (indented or not) belong to that container until the next `container` or `pod`.
Container-level `runAsNonRoot`, `runAsUser` and `seccomp` override the pod-level values.

**Checks,** reported in this order. Pod level (baseline): `hostNetwork=true`, `hostPID=true`,
`hostIPC=true` (each as `host namespace: hostNetwork=true` etc.), then `hostPath volume NAME` for each
`hostPath` volume. Then, for each container in order, baseline checks:

- `container C: privileged`
- `container C: capability CAP not allowed` for each added capability not in the baseline list `AUDIT_WRITE
  CHOWN DAC_OVERRIDE FOWNER FSETID KILL MKNOD NET_BIND_SERVICE SETFCAP SETGID SETPCAP SETUID SYS_CHROOT`
  (at level `restricted` the only allowed one is `NET_BIND_SERVICE`)
- `container C: hostPort N` for each host port other than 0
- `container C: seccomp Unconfined` if the effective profile is `Unconfined`

At level `restricted` only, after each container's baseline checks:

- `container C: allowPrivilegeEscalation must be false` unless it is explicitly `false`
- `container C: must drop ALL capabilities` unless `drop` contains `ALL`
- `container C: runAsNonRoot must be true` unless the effective value is `true`
- `container C: runAsUser 0 not allowed` if the effective `runAsUser` is 0
- `container C: seccomp must be RuntimeDefault or Localhost` if the effective profile is unset

and, at the end of the pod, `volume NAME type TYPE not allowed` for every volume whose type is not
`configMap`, `csi`, `downwardAPI`, `emptyDir`, `ephemeral`, `persistentVolumeClaim`, `projected` or
`secret` (except `hostPath` volumes, which were already reported).

**Output** per pod: `pod NAME (LEVEL): allowed`, or `pod NAME (LEVEL): rejected` followed by each violation
on its own line as `  - MESSAGE`.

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
#include <utility>
#include <vector>

using Fields = std::map<std::string, std::string>;

struct Container {
    std::string name;
    Fields f;
    std::vector<std::string> hostPorts;
};
struct Pod {
    std::string name;
    Fields f;
    std::vector<std::pair<std::string, std::string>> volumes;
    std::vector<Container> containers;
};

std::vector<std::string> split(const std::string& s) {
    std::vector<std::string> out;
    std::istringstream in(s);
    for (std::string x; std::getline(in, x, ',');)
        if (!x.empty()) out.push_back(x);
    return out;
}

void check(const Pod& p, bool restricted) {
    if (p.name.empty()) return;
    std::vector<std::string> v;
    for (const char* ns : {"hostNetwork", "hostPID", "hostIPC"}) {
        auto it = p.f.find(ns);
        if (it != p.f.end() && it->second == "true") v.push_back(std::string("host namespace: ") + ns + "=true");
    }
    for (const auto& [n, t] : p.volumes)
        if (t == "hostPath") v.push_back("hostPath volume " + n);
    const std::set<std::string> baselineCaps = {"AUDIT_WRITE", "CHOWN", "DAC_OVERRIDE", "FOWNER", "FSETID", "KILL", "MKNOD",
                                                "NET_BIND_SERVICE", "SETFCAP", "SETGID", "SETPCAP", "SETUID", "SYS_CHROOT"};
    for (const Container& c : p.containers) {
        auto get = [&](const std::string& k, bool inherit) -> std::string {
            if (auto it = c.f.find(k); it != c.f.end()) return it->second;
            if (inherit)
                if (auto it = p.f.find(k); it != p.f.end()) return it->second;
            return "";
        };
        const std::string pre = "container " + c.name + ": ";
        if (get("privileged", false) == "true") v.push_back(pre + "privileged");
        for (const auto& cap : split(get("add", false))) {
            bool ok = restricted ? cap == "NET_BIND_SERVICE" : baselineCaps.count(cap) > 0;
            if (!ok) v.push_back(pre + "capability " + cap + " not allowed");
        }
        for (const auto& port : c.hostPorts)
            if (port != "0") v.push_back(pre + "hostPort " + port);
        std::string seccomp = get("seccomp", true);
        if (seccomp == "Unconfined") v.push_back(pre + "seccomp Unconfined");
        if (!restricted) continue;
        if (get("allowPrivilegeEscalation", false) != "false") v.push_back(pre + "allowPrivilegeEscalation must be false");
        bool dropsAll = false;
        for (const auto& cap : split(get("drop", false))) dropsAll = dropsAll || cap == "ALL";
        if (!dropsAll) v.push_back(pre + "must drop ALL capabilities");
        if (get("runAsNonRoot", true) != "true") v.push_back(pre + "runAsNonRoot must be true");
        if (get("runAsUser", true) == "0") v.push_back(pre + "runAsUser 0 not allowed");
        if (seccomp.empty()) v.push_back(pre + "seccomp must be RuntimeDefault or Localhost");
    }
    if (restricted) {
        const std::set<std::string> okTypes = {"configMap", "csi", "downwardAPI", "emptyDir", "ephemeral",
                                               "persistentVolumeClaim", "projected", "secret"};
        for (const auto& [n, t] : p.volumes)
            if (t != "hostPath" && !okTypes.count(t)) v.push_back("volume " + n + " type " + t + " not allowed");
    }
    std::cout << "pod " << p.name << " (" << (restricted ? "restricted" : "baseline") << "): " << (v.empty() ? "allowed" : "rejected") << '\n';
    for (const auto& m : v) std::cout << "  - " << m << '\n';
}

int main() {
    std::string line, word, level;
    std::getline(std::cin, line);
    std::istringstream(line) >> word >> level;
    const bool restricted = level == "restricted";
    Pod pod;
    Container* cur = nullptr;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string key, a, b;
        if (!(in >> key)) continue;
        in >> a >> b;
        if (key == "pod") {
            check(pod, restricted);
            pod = Pod{};
            pod.name = a;
            cur = nullptr;
        } else if (key == "container") {
            pod.containers.push_back(Container{a, {}, {}});
            cur = &pod.containers.back();
        } else if (key == "volume") {
            pod.volumes.push_back({a, b});
        } else if (cur) {
            if (key == "hostPort") cur->hostPorts.push_back(a);
            else cur->f[key] = a;
        } else {
            pod.f[key] = a;
        }
    }
    check(pod, restricted);
}
```

```hint
Parse into plain structures first (pod fields, volumes, containers with their fields), then check each pod in
one function. A helper `get(key, inherit)` that looks in the container and optionally falls back to the pod
keeps the override rule in one place.
```

```hint
Only `runAsNonRoot`, `runAsUser` and `seccomp` inherit from the pod. A restricted check such as "must be
true" fails when the value is missing, so compare the effective string with `"true"` / `"false"` rather than
testing for the opposite value.
```

```stdin
level baseline
pod node-agent
hostNetwork true
hostPID true
volume proc hostPath
volume config configMap
container agent
  privileged true
  add NET_ADMIN,SYS_TIME,CHOWN
  hostPort 9100
pod web
container server
  add NET_BIND_SERVICE
  seccomp RuntimeDefault
```

```expected
pod node-agent (baseline): rejected
  - host namespace: hostNetwork=true
  - host namespace: hostPID=true
  - hostPath volume proc
  - container agent: privileged
  - container agent: capability NET_ADMIN not allowed
  - container agent: capability SYS_TIME not allowed
  - container agent: hostPort 9100
pod web (baseline): allowed
```

```stdin
level restricted
pod web
runAsNonRoot true
seccomp RuntimeDefault
volume tmp emptyDir
container server
  allowPrivilegeEscalation false
  drop ALL
  add NET_BIND_SERVICE
pod legacy
runAsUser 0
volume data nfs
volume host hostPath
container app
  add CHOWN
  drop NET_RAW
  seccomp Unconfined
container helper
  allowPrivilegeEscalation false
  drop ALL
  runAsNonRoot true
  seccomp Localhost
```

```expected
pod web (restricted): allowed
pod legacy (restricted): rejected
  - hostPath volume host
  - container app: capability CHOWN not allowed
  - container app: seccomp Unconfined
  - container app: allowPrivilegeEscalation must be false
  - container app: must drop ALL capabilities
  - container app: runAsNonRoot must be true
  - container app: runAsUser 0 not allowed
  - container helper: runAsUser 0 not allowed
  - volume data type nfs not allowed
```

```stdin
level restricted
pod override
runAsNonRoot true
runAsUser 1000
seccomp RuntimeDefault
container a
  allowPrivilegeEscalation false
  drop ALL
  runAsNonRoot false
container b
  allowPrivilegeEscalation true
  drop ALL
  runAsUser 0
  seccomp Localhost
  hostPort 0
pod nocontainers
hostIPC false
```

```expected hidden
pod override (restricted): rejected
  - container a: runAsNonRoot must be true
  - container b: allowPrivilegeEscalation must be false
  - container b: runAsUser 0 not allowed
pod nocontainers (restricted): allowed
```
:::
