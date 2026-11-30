---
title: Network Policies
summary: Why every pod can reach every pod by default, how NetworkPolicies isolate pods and add allow rules, peers and ports, the AND-versus-OR YAML trap, default deny with DNS, blocking the cloud metadata endpoint, and evaluating policies exactly.
---

## The default is flat

Out of the box, Kubernetes networking is **flat**: every pod can open a connection to every other pod in
every namespace, and to anything the node can reach. If an attacker compromises one pod, they can scan and
attack your database, your internal admin APIs, the kubelets, and the cloud metadata service. Network
segmentation inside the cluster is your job, and **NetworkPolicy** is the tool.

> **Warning:** NetworkPolicies are enforced by the **CNI plugin** (Calico, Cilium, Antrea and others). If your
> cluster's network plugin doesn't implement them, the API server happily stores your policies and **nothing
> is enforced**. Test that a policy actually blocks traffic before relying on it.

## How policies work

A NetworkPolicy selects pods in its namespace and lists what traffic **to** them (ingress) and **from** them
(egress) is allowed:

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {namespace: prod, name: db-ingress}
spec:
  podSelector: {matchLabels: {app: db}}
  policyTypes: [Ingress]
  ingress:
    - from:
        - podSelector: {matchLabels: {app: api}}
      ports:
        - {protocol: TCP, port: 5432}
```

The semantics, which every evaluator (and every engineer) must get exactly right:

1. **Isolation.** A pod is *isolated for ingress* if at least one policy in its namespace selects it and
   lists `Ingress` in `policyTypes`. The same for egress. A pod that no policy selects is not isolated:
   everything is allowed, as before.
2. **Allow-lists only.** For an isolated pod, traffic is allowed if **any** selecting policy has **any** rule
   that matches it. Policies are additive; there is no deny rule and no ordering.
3. **Both ends.** A connection from pod A to pod B needs A's **egress** to allow it (if A is isolated for
   egress) **and** B's **ingress** to allow it (if B is isolated for ingress).
4. **Replies are automatic.** Policies apply to connection establishment; return traffic of an allowed
   connection is allowed.

A rule's peers (`from` / `to`) are a list; **any** peer may match. Each peer is one of:

| Peer | Matches |
| --- | --- |
| `podSelector` | pods with those labels **in the policy's own namespace** |
| `namespaceSelector` | all pods in namespaces with those labels |
| `namespaceSelector` **and** `podSelector` in the **same** list item | pods with those labels in those namespaces |
| `ipBlock: {cidr, except}` | IP addresses in the CIDR but not in any `except` range (meant for traffic leaving or entering the cluster) |

An empty `from`/`to` list (or a missing one) matches every peer; an empty `ports` list matches every port.

### The AND/OR trap

These two look almost identical:

```yaml
ingress:
  - from:
      - namespaceSelector: {matchLabels: {team: payments}}
        podSelector: {matchLabels: {app: api}}      # ONE peer: api pods in payments namespaces
---
ingress:
  - from:
      - namespaceSelector: {matchLabels: {team: payments}}
      - podSelector: {matchLabels: {app: api}}      # TWO peers: ANY pod in payments namespaces,
                                                    # OR api pods in this namespace
```

The single dash changes "api pods in payments namespaces" into "every pod in payments namespaces, plus api
pods here". Review policy YAML with that difference in mind, or generate it.

## Default deny

The standard baseline per namespace: deny all ingress and egress, then add specific allows. A policy that
selects every pod (`podSelector: {}`) with both types and no rules does it:

```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {namespace: prod, name: default-deny}
spec:
  podSelector: {}
  policyTypes: [Ingress, Egress]
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {namespace: prod, name: allow-dns}
spec:
  podSelector: {}
  policyTypes: [Egress]
  egress:
    - to:
        - namespaceSelector: {matchLabels: {kubernetes.io/metadata.name: kube-system}}
          podSelector: {matchLabels: {k8s-app: kube-dns}}
      ports:
        - {protocol: UDP, port: 53}
        - {protocol: TCP, port: 53}
```

Forgetting the DNS allow is the classic mistake: after enabling egress default deny, every service fails
with name-resolution errors. Namespaces carry the automatic label `kubernetes.io/metadata.name`, which makes
selecting a namespace by name reliable.

Egress policies are also where you block the **cloud metadata endpoint** (`169.254.169.254`), which hands
out the node's cloud credentials to anything that asks: allow `0.0.0.0/0` with
`except: [169.254.169.254/32]` instead of allowing everything.

## Matching IP blocks

`ipBlock` matching is prefix arithmetic on 32-bit addresses (IPv4 here):

```cpp run
#include <cstdint>
#include <iostream>
#include <sstream>
#include <string>

std::uint32_t parseIp(const std::string& s) {
    std::istringstream in(s);
    std::uint32_t ip = 0;
    for (int i = 0; i < 4; ++i) {
        int octet;
        char dot;
        in >> octet;
        if (i < 3) in >> dot;
        ip = (ip << 8) | static_cast<std::uint32_t>(octet);
    }
    return ip;
}

bool inCidr(const std::string& ip, const std::string& cidr) {
    auto slash = cidr.find('/');
    int bits = std::stoi(cidr.substr(slash + 1));
    std::uint32_t mask = bits == 0 ? 0 : ~std::uint32_t{0} << (32 - bits);   // avoid shifting by 32
    return (parseIp(ip) & mask) == (parseIp(cidr.substr(0, slash)) & mask);
}

int main() {
    for (std::string ip : {"10.1.2.3", "10.200.0.1", "169.254.169.254", "8.8.8.8"}) {
        bool allowed = inCidr(ip, "0.0.0.0/0") && !inCidr(ip, "169.254.169.254/32") && !inCidr(ip, "10.0.0.0/8");
        std::cout << ip << (allowed ? " allowed" : " blocked") << '\n';
    }
}
```

```output
10.1.2.3 blocked
10.200.0.1 blocked
169.254.169.254 blocked
8.8.8.8 allowed
```

> **Pitfall:** `~0u << 32` is undefined behaviour in C++ (shifting by the full width), which is why `/0` is
> special-cased above. On x86 it often "works" by shifting by 0, producing the wrong mask silently.

## Beyond NetworkPolicy

NetworkPolicy works at layers 3 and 4: IPs and ports. Some CNIs add layer-7 rules (HTTP methods and paths)
and DNS-name based egress; cluster administrators can set guard rails that namespaces can't override with
AdminNetworkPolicy; and a **service mesh** adds mutual TLS, so that services authenticate each other by
cryptographic identity rather than by IP address. These complement, not replace, a default-deny network.

:::quiz
Namespace `prod` has exactly one policy: it selects `app=db`, has `policyTypes: [Ingress]` and allows
ingress from `app=api` pods. Which connections are allowed?

- [x] an `app=api` pod in `prod` to the db pod on any port
- [ ] an `app=web` pod in `prod` to the db pod
- [x] the db pod to anywhere on the internet
- [x] an `app=web` pod in `prod` to an `app=api` pod

The db pod is only isolated for ingress, and the rule has no `ports`, so all ports are allowed from api pods.
Nothing is isolated for egress, and the api pods aren't selected by any policy, so they accept everything.
:::

:::quiz
Pod A (namespace `x`, isolated for egress by a policy allowing everything to `app=b`) connects to pod B
(namespace `y`, labelled `app=b`, isolated for ingress by a policy with no ingress rules). Allowed?

- [ ] Yes, A's egress allows it
- [x] No, B's ingress isolation has no rule that allows it
- [ ] Yes, because they're in different namespaces
- [ ] It depends on the order the policies were created

Both ends must allow the connection. Also note that A's `podSelector`-only peer matches `app=b` pods in A's
own namespace `x`, not in `y`: A would need a `namespaceSelector` as well.
:::

:::exercise CIDR blocks with exceptions {easy}
Decide whether IPv4 addresses fall inside an `ipBlock` with exceptions.

**Input:** the first line is `block CIDR [except CIDR,CIDR,...]`. Each further line is an IPv4 address.

**Rules:** an address matches if it is inside `CIDR` and inside none of the `except` CIDRs. Prefix lengths
are 0-32.

**Output:** `IP: match` or `IP: no match (outside CIDR)` or `IP: no match (excepted by CIDR)` naming the
first matching exception.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    std::getline(std::cin, line);
    std::string ip;
    while (std::cin >> ip) {
        std::cout << ip << ": match\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

std::uint32_t parseIp(const std::string& s) {
    std::istringstream in(s);
    std::uint32_t ip = 0;
    for (int i = 0; i < 4; ++i) {
        unsigned octet = 0;
        char dot;
        in >> octet;
        if (i < 3) in >> dot;
        ip = (ip << 8) | octet;
    }
    return ip;
}

bool inCidr(std::uint32_t ip, const std::string& cidr) {
    auto slash = cidr.find('/');
    int bits = std::stoi(cidr.substr(slash + 1));
    std::uint32_t mask = bits == 0 ? 0 : ~std::uint32_t{0} << (32 - bits);
    return (ip & mask) == (parseIp(cidr.substr(0, slash)) & mask);
}

int main() {
    std::string line, word, cidr, exceptList;
    std::getline(std::cin, line);
    std::istringstream head(line);
    head >> word >> cidr >> word >> exceptList;
    std::vector<std::string> excepts;
    std::istringstream ex(exceptList);
    for (std::string e; std::getline(ex, e, ',');) excepts.push_back(e);
    for (std::string ip; std::cin >> ip;) {
        std::uint32_t a = parseIp(ip);
        std::cout << ip << ": ";
        if (!inCidr(a, cidr)) { std::cout << "no match (outside " << cidr << ")\n"; continue; }
        std::string hit;
        for (const auto& e : excepts)
            if (inCidr(a, e)) { hit = e; break; }
        if (hit.empty()) std::cout << "match\n";
        else std::cout << "no match (excepted by " << hit << ")\n";
    }
}
```

```hint
Convert each address to a `std::uint32_t` and build the mask from the prefix length. Special-case a prefix
of 0, because shifting a 32-bit value by 32 is undefined behaviour.
```

```stdin
block 0.0.0.0/0 except 169.254.169.254/32,10.0.0.0/8
8.8.8.8
169.254.169.254
10.42.0.7
11.0.0.1
```

```expected
8.8.8.8: match
169.254.169.254: no match (excepted by 169.254.169.254/32)
10.42.0.7: no match (excepted by 10.0.0.0/8)
11.0.0.1: match
```

```stdin
block 192.168.1.0/24 except 192.168.1.128/25
192.168.1.1
192.168.1.200
192.168.2.1
192.168.1.127
```

```expected
192.168.1.1: match
192.168.1.200: no match (excepted by 192.168.1.128/25)
192.168.2.1: no match (outside 192.168.1.0/24)
192.168.1.127: match
```

```stdin
block 10.0.0.5/32
10.0.0.5
10.0.0.4
```

```expected hidden
10.0.0.5: match
10.0.0.4: no match (outside 10.0.0.5/32)
```
:::

:::exercise NetworkPolicy evaluator {hard}
Evaluate connections against Kubernetes NetworkPolicy semantics: isolation, additive rules, peers and ports,
on both ends of the connection.

**Input:**

- `namespace NAME LABELS`
- `pod NS/NAME LABELS IP`
- `policy NS/NAME SELECTOR TYPES`: `SELECTOR` is `k=v,...` (all must match) or `{}` (all pods in `NS`);
  `TYPES` is `Ingress`, `Egress` or `Ingress,Egress`
- rule lines for the most recent policy: `ingress PEERS PORTS` or `egress PEERS PORTS`
- queries: `check SRC DST PORT` where `SRC` / `DST` is `NS/NAME` (a pod) or `ip:A.B.C.D` (outside the
  cluster, never isolated), and `PORT` is `proto:number` such as `tcp:5432`

`LABELS` are `k=v,...` or `-`. `PEERS` are `*` (any peer) or peers separated by `|`, each one of:
`pods:SEL` (pods matching `SEL` in the policy's namespace), `ns:SEL` (all pods in namespaces matching
`SEL`), `ns:SEL+pods:SEL` (both), `cidr:CIDR` or `cidr:CIDR!EXCEPT!EXCEPT...` (an IP block; it matches any
address, pod or external). `SEL` is `k=v,...` or `{}`. `PORTS` is `*` or a comma-separated list of
`proto:number`.

**Decision:** as in the lesson. Egress of the source is checked first, then ingress of the destination.

**Output:** for each query, `SRC -> DST PORT: allowed (egress: E; ingress: I)`, where `E` and `I` are
`not isolated` or `POLICY` (the name `NS/NAME` of the first policy, in input order, whose rule allowed it),
or `SRC -> DST PORT: denied by egress policy of SRC` / `denied by ingress policy of DST`.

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
#include <vector>

using Labels = std::map<std::string, std::string>;

Labels parseLabels(const std::string& s) {
    Labels out;
    if (s == "-" || s == "{}") return out;
    std::istringstream in(s);
    for (std::string kv; std::getline(in, kv, ',');) {
        auto eq = kv.find('=');
        out[kv.substr(0, eq)] = kv.substr(eq + 1);
    }
    return out;
}

bool selects(const Labels& sel, const Labels& labels) {
    for (const auto& [k, v] : sel) {
        auto it = labels.find(k);
        if (it == labels.end() || it->second != v) return false;
    }
    return true;
}

std::uint32_t parseIp(const std::string& s) {
    std::istringstream in(s);
    std::uint32_t ip = 0;
    for (int i = 0; i < 4; ++i) {
        unsigned octet = 0;
        char dot;
        in >> octet;
        if (i < 3) in >> dot;
        ip = (ip << 8) | octet;
    }
    return ip;
}

bool inCidr(const std::string& ip, const std::string& cidr) {
    auto slash = cidr.find('/');
    int bits = std::stoi(cidr.substr(slash + 1));
    std::uint32_t mask = bits == 0 ? 0 : ~std::uint32_t{0} << (32 - bits);
    return (parseIp(ip) & mask) == (parseIp(cidr.substr(0, slash)) & mask);
}

struct Endpoint {
    bool isPod = false;
    std::string ns, ip;
    Labels labels;
};

struct Rule {
    bool ingress;
    std::string peers, ports;
};

struct Policy {
    std::string ns, name;
    Labels selector;
    bool ingress = false, egress = false;
    std::vector<Rule> rules;
};

std::map<std::string, Labels> namespaces;

bool peerMatches(const std::string& peer, const std::string& policyNs, const Endpoint& e) {
    if (peer.rfind("cidr:", 0) == 0) {
        std::istringstream in(peer.substr(5));
        std::string part;
        std::getline(in, part, '!');
        if (!inCidr(e.ip, part)) return false;
        while (std::getline(in, part, '!'))
            if (inCidr(e.ip, part)) return false;
        return true;
    }
    if (!e.isPod) return false;
    std::string nsSel, podSel;
    bool hasNs = false, hasPods = false;
    std::istringstream in(peer);
    for (std::string part; std::getline(in, part, '+');) {
        if (part.rfind("ns:", 0) == 0) { hasNs = true; nsSel = part.substr(3); }
        else if (part.rfind("pods:", 0) == 0) { hasPods = true; podSel = part.substr(5); }
    }
    if (hasNs) {
        if (!selects(parseLabels(nsSel), namespaces[e.ns])) return false;
    } else if (e.ns != policyNs) {
        return false;   // a bare podSelector only matches the policy's own namespace
    }
    return !hasPods || selects(parseLabels(podSel), e.labels);
}

bool portMatches(const std::string& ports, const std::string& port) {
    if (ports == "*") return true;
    std::istringstream in(ports);
    for (std::string p; std::getline(in, p, ',');)
        if (p == port) return true;
    return false;
}

// Returns "" if denied, else "not isolated" or the allowing policy.
std::string evaluate(const std::vector<Policy>& policies, const Endpoint& self, const Endpoint& peer,
                     const std::string& port, bool ingress) {
    if (!self.isPod) return "not isolated";
    bool isolated = false;
    for (const Policy& p : policies) {
        if (p.ns != self.ns || !selects(p.selector, self.labels) || !(ingress ? p.ingress : p.egress)) continue;
        isolated = true;
        for (const Rule& r : p.rules) {
            if (r.ingress != ingress || !portMatches(r.ports, port)) continue;
            bool peerOk = r.peers == "*";
            std::istringstream in(r.peers);
            for (std::string one; !peerOk && std::getline(in, one, '|');) peerOk = peerMatches(one, p.ns, peer);
            if (peerOk) return p.ns + "/" + p.name;
        }
    }
    return isolated ? "" : "not isolated";
}

int main() {
    std::map<std::string, Endpoint> pods;
    std::vector<Policy> policies;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, a, b, c;
        if (!(in >> kind)) continue;
        in >> a >> b >> c;
        if (kind == "namespace") namespaces[a] = parseLabels(b);
        else if (kind == "pod") pods[a] = Endpoint{true, a.substr(0, a.find('/')), c, parseLabels(b)};
        else if (kind == "policy") {
            Policy p;
            p.ns = a.substr(0, a.find('/'));
            p.name = a.substr(a.find('/') + 1);
            p.selector = parseLabels(b);
            p.ingress = c.find("Ingress") != std::string::npos;
            p.egress = c.find("Egress") != std::string::npos;
            policies.push_back(p);
        } else if (kind == "ingress" || kind == "egress") {
            policies.back().rules.push_back({kind == "ingress", a, b});
        } else if (kind == "check") {
            auto endpoint = [&](const std::string& s) {
                if (s.rfind("ip:", 0) == 0) return Endpoint{false, "", s.substr(3), {}};
                return pods[s];
            };
            Endpoint src = endpoint(a), dst = endpoint(b);
            std::cout << a << " -> " << b << ' ' << c << ": ";
            std::string e = evaluate(policies, src, dst, c, false);
            if (e.empty()) { std::cout << "denied by egress policy of " << a << '\n'; continue; }
            std::string i = evaluate(policies, dst, src, c, true);
            if (i.empty()) { std::cout << "denied by ingress policy of " << b << '\n'; continue; }
            std::cout << "allowed (egress: " << e << "; ingress: " << i << ")\n";
        }
    }
}
```

```hint
Write one function that evaluates one **direction** for one endpoint: find the policies in its namespace that
select it for that direction; if there are none it is not isolated; otherwise look for a rule whose ports
and peers match. Call it twice per query.
```

```hint
A peer with only `pods:` must also check that the other pod is in the **policy's** namespace. A peer with
`ns:` checks the other pod's **namespace labels**, so keep a map from namespace name to its labels.
```

```stdin
namespace prod team=shop
namespace monitoring team=obs
namespace kube-system kubernetes.io/metadata.name=kube-system
pod prod/web-1 app=web 10.0.1.10
pod prod/api-1 app=api 10.0.1.20
pod prod/db-0 app=db 10.0.1.30
pod monitoring/prom-0 app=prometheus 10.0.2.10
pod kube-system/dns-1 k8s-app=kube-dns 10.0.3.10
policy prod/default-deny {} Ingress,Egress
policy prod/allow-dns {} Egress
egress ns:kubernetes.io/metadata.name=kube-system+pods:k8s-app=kube-dns udp:53,tcp:53
policy prod/web {} Ingress
ingress pods:app=web tcp:8080
policy prod/db app=db Ingress
ingress pods:app=api tcp:5432
ingress ns:team=obs tcp:9187
policy prod/api-egress app=api Egress
egress pods:app=db tcp:5432
check prod/api-1 prod/db-0 tcp:5432
check prod/web-1 prod/db-0 tcp:5432
check prod/api-1 kube-system/dns-1 udp:53
check prod/api-1 ip:8.8.8.8 tcp:443
check monitoring/prom-0 prod/db-0 tcp:9187
check monitoring/prom-0 prod/db-0 tcp:5432
check ip:203.0.113.9 prod/web-1 tcp:8080
check prod/web-1 prod/web-1 tcp:8080
```

```expected
prod/api-1 -> prod/db-0 tcp:5432: allowed (egress: prod/api-egress; ingress: prod/db)
prod/web-1 -> prod/db-0 tcp:5432: denied by egress policy of prod/web-1
prod/api-1 -> kube-system/dns-1 udp:53: allowed (egress: prod/allow-dns; ingress: not isolated)
prod/api-1 -> ip:8.8.8.8 tcp:443: denied by egress policy of prod/api-1
monitoring/prom-0 -> prod/db-0 tcp:9187: allowed (egress: not isolated; ingress: prod/db)
monitoring/prom-0 -> prod/db-0 tcp:5432: denied by ingress policy of prod/db-0
ip:203.0.113.9 -> prod/web-1 tcp:8080: denied by ingress policy of prod/web-1
prod/web-1 -> prod/web-1 tcp:8080: denied by egress policy of prod/web-1
```

```stdin
namespace a env=prod
namespace b env=dev
pod a/x app=x 10.1.0.1
pod a/y app=y 10.1.0.2
pod b/y app=y 10.2.0.2
policy a/egress-out app=x Egress
egress cidr:0.0.0.0/0!169.254.169.254/32!10.0.0.0/8 *
egress pods:app=y tcp:80
policy a/y-in app=y Ingress
ingress ns:env=prod|cidr:192.168.0.0/16 *
check a/x ip:169.254.169.254 tcp:80
check a/x ip:93.184.216.34 tcp:443
check a/x a/y tcp:80
check a/x b/y tcp:80
check a/x a/y tcp:81
check b/y a/y tcp:22
check ip:192.168.5.5 a/y tcp:22
check ip:10.9.9.9 a/y tcp:22
```

```expected hidden
a/x -> ip:169.254.169.254 tcp:80: denied by egress policy of a/x
a/x -> ip:93.184.216.34 tcp:443: allowed (egress: a/egress-out; ingress: not isolated)
a/x -> a/y tcp:80: allowed (egress: a/egress-out; ingress: a/y-in)
a/x -> b/y tcp:80: denied by egress policy of a/x
a/x -> a/y tcp:81: denied by egress policy of a/x
b/y -> a/y tcp:22: denied by ingress policy of a/y
ip:192.168.5.5 -> a/y tcp:22: allowed (egress: not isolated; ingress: a/y-in)
ip:10.9.9.9 -> a/y tcp:22: denied by ingress policy of a/y
```
```stdin
namespace shop -
pod shop/fe app=fe 10.3.0.1
pod shop/be app=be 10.3.0.2
policy shop/be-in app=be Ingress
ingress pods:app=fe tcp:8080,tcp:8443
policy shop/be-in-2 app=be Ingress
ingress pods:{} tcp:9090
check shop/fe shop/be tcp:8443
check shop/fe shop/be tcp:9090
check shop/fe shop/be udp:8080
check shop/be shop/fe tcp:1
```

```expected hidden
shop/fe -> shop/be tcp:8443: allowed (egress: not isolated; ingress: shop/be-in)
shop/fe -> shop/be tcp:9090: allowed (egress: not isolated; ingress: shop/be-in-2)
shop/fe -> shop/be udp:8080: denied by ingress policy of shop/be
shop/be -> shop/fe tcp:1: allowed (egress: not isolated; ingress: not isolated)
```

:::

:::exercise Default deny audit {medium}
Audit namespaces for missing default-deny policies, unprotected pods, and the DNS mistake.

**Input:** the same `namespace`, `pod`, `policy` and `ingress` / `egress` lines as in the previous
exercise.

**For each namespace** (in input order), compute:

- `ingress isolated I/N pods` and `egress isolated E/N pods`: how many of its `N` pods are selected by at least
  one policy of that direction;
- `default deny ingress: yes` if some policy in the namespace selects **all** pods (`{}`), has `Ingress` in its
  types and has no ingress rules; likewise for egress; otherwise `no`;
- a warning `warning: egress isolated pods but no rule allows port 53` if `E > 0` and no egress rule of any
  policy in the namespace has `*` ports or lists `udp:53` or `tcp:53`.

**Output:** `NS: ingress isolated I/N, egress isolated E/N, default deny ingress YES/NO, egress YES/NO`
(`yes`/`no`), followed by the warning line (indented by two spaces) when it applies.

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

using Labels = std::map<std::string, std::string>;

Labels parseLabels(const std::string& s) {
    Labels out;
    if (s == "-" || s == "{}") return out;
    std::istringstream in(s);
    for (std::string kv; std::getline(in, kv, ',');) {
        auto eq = kv.find('=');
        out[kv.substr(0, eq)] = kv.substr(eq + 1);
    }
    return out;
}

struct Policy {
    std::string ns;
    bool all;
    Labels selector;
    bool ingress, egress;
    int ingressRules = 0, egressRules = 0;
    bool egressDns = false;
};

int main() {
    std::vector<std::string> nsOrder;
    std::map<std::string, std::vector<Labels>> pods;
    std::vector<Policy> policies;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, a, b, c;
        if (!(in >> kind)) continue;
        in >> a >> b >> c;
        if (kind == "namespace") { nsOrder.push_back(a); pods[a]; }
        else if (kind == "pod") pods[a.substr(0, a.find('/'))].push_back(parseLabels(b));
        else if (kind == "policy")
            policies.push_back({a.substr(0, a.find('/')), b == "{}", parseLabels(b),
                                c.find("Ingress") != std::string::npos, c.find("Egress") != std::string::npos});
        else if (kind == "ingress") ++policies.back().ingressRules;
        else if (kind == "egress") {
            ++policies.back().egressRules;
            std::istringstream ports(b);
            for (std::string p; std::getline(ports, p, ',');)
                if (p == "*" || p == "udp:53" || p == "tcp:53") policies.back().egressDns = true;
        }
    }
    for (const std::string& ns : nsOrder) {
        int in = 0, out = 0;
        for (const Labels& l : pods[ns]) {
            bool i = false, e = false;
            for (const Policy& p : policies) {
                if (p.ns != ns) continue;
                bool sel = true;
                for (const auto& [k, v] : p.selector) {
                    auto it = l.find(k);
                    sel = sel && it != l.end() && it->second == v;
                }
                if (!sel) continue;
                i = i || p.ingress;
                e = e || p.egress;
            }
            in += i;
            out += e;
        }
        bool denyIn = false, denyOut = false, dns = false;
        for (const Policy& p : policies) {
            if (p.ns != ns) continue;
            denyIn = denyIn || (p.all && p.ingress && p.ingressRules == 0);
            denyOut = denyOut || (p.all && p.egress && p.egressRules == 0);
            dns = dns || p.egressDns;
        }
        std::size_t n = pods[ns].size();
        std::cout << ns << ": ingress isolated " << in << '/' << n << ", egress isolated " << out << '/' << n
                  << ", default deny ingress " << (denyIn ? "yes" : "no") << ", egress " << (denyOut ? "yes" : "no") << '\n';
        if (out > 0 && !dns) std::cout << "  warning: egress isolated pods but no rule allows port 53\n";
    }
}
```

```hint
You don't need the peers at all for this audit: only which pods each policy selects, its types, how many
rules it has in each direction, and whether any egress rule's ports cover DNS.
```

```stdin
namespace prod team=shop
namespace staging team=shop
namespace legacy -
pod prod/web-1 app=web 10.0.1.10
pod prod/db-0 app=db 10.0.1.30
pod staging/web-1 app=web 10.0.4.10
pod staging/db-0 app=db 10.0.4.30
pod legacy/app-1 app=old 10.0.5.10
policy prod/default-deny {} Ingress,Egress
policy prod/allow-dns {} Egress
egress * udp:53,tcp:53
policy staging/db app=db Ingress,Egress
ingress pods:app=web tcp:5432
egress pods:app=web tcp:8080
```

```expected
prod: ingress isolated 2/2, egress isolated 2/2, default deny ingress yes, egress yes
staging: ingress isolated 1/2, egress isolated 1/2, default deny ingress no, egress no
  warning: egress isolated pods but no rule allows port 53
legacy: ingress isolated 0/1, egress isolated 0/1, default deny ingress no, egress no
```

```stdin
namespace empty -
namespace open -
pod open/a x=1 10.9.0.1
policy open/allow-all {} Ingress,Egress
ingress * *
egress * *
```

```expected hidden
empty: ingress isolated 0/0, egress isolated 0/0, default deny ingress no, egress no
open: ingress isolated 1/1, egress isolated 1/1, default deny ingress no, egress no
```
:::
