---
title: Threat Modeling
summary: The four questions of threat modeling, data flow diagrams and trust boundaries, STRIDE and STRIDE-per-element, attack trees with costs, and how to turn a model into tracked mitigations.
---

Scanners find known bug patterns in code that exists. They cannot tell you that your design sends session
tokens to a third-party analytics service, or that the admin API trusts any request from inside the
cluster. **Threat modeling** is the structured way of finding design-level problems, and it is the
furthest-left security activity there is: you can do it on a whiteboard before a line of code exists.

## The four questions

Adam Shostack's framing is the one most teams use, because it fits on a sticky note:

1. **What are we working on?** Draw the system.
2. **What can go wrong?** Enumerate threats systematically, not by gut feeling.
3. **What are we going to do about it?** Mitigate, eliminate, transfer or explicitly accept each threat.
4. **Did we do a good job?** Review the model when the design changes, and check mitigations were built.

## Drawing the system: data flow diagrams

The standard drawing is a **data flow diagram** (DFD) with four kinds of elements:

| Element | Drawn as | Examples |
| --- | --- | --- |
| external entity | rectangle | a user, a partner API, the CI system |
| process | circle | your C++ service, a worker, a sidecar |
| data store | two parallel lines | a database, a bucket, a log file, a cache |
| data flow | arrow | an HTTPS request, a message on a queue, a file read |

Then you draw **trust boundaries**: dashed lines around regions where everything shares the same level of
trust (the internet, the DMZ, the cluster, the database subnet, a single process's address space). Every
data flow that **crosses a boundary** is where something less trusted talks to something more trusted, so
it is where validation, authentication and encryption must happen. Most serious threats sit on those
arrows.

```text
   [ Browser ] --HTTPS--> ( API gateway ) --gRPC--> ( order service ) ---> || orders DB ||
  - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
   internet zone        |    DMZ zone       |       cluster zone       |   data zone
```

## STRIDE

STRIDE (from Microsoft) is a checklist of six threat categories, each the violation of one security
property:

| Threat | Violates | Example |
| --- | --- | --- |
| **S**poofing | authentication | a forged JWT, a pod pretending to be another service |
| **T**ampering | integrity | modifying a request in transit, editing a build artifact |
| **R**epudiation | non-repudiation | "I never approved that deploy" and there is no audit log |
| **I**nformation disclosure | confidentiality | a stack trace with secrets, a world-readable bucket |
| **D**enial of service | availability | a 2 GB JSON body, an unbounded regex, a fork bomb |
| **E**levation of privilege | authorization | a container escape, a missing admin check |

**STRIDE-per-element** makes it mechanical: not every category applies to every element type. External
entities can be spoofed and can repudiate; data flows can be tampered with, read or blocked; data stores
can be tampered with, read or filled up (and repudiation applies if the store *is* an audit log); processes
are exposed to all six. You walk every element of the diagram and ask the applicable questions.

```cpp run
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    const std::map<std::string, std::string> applies = {
        {"entity", "SR"}, {"process", "STRIDE"}, {"store", "TID"}, {"flow", "TID"}};
    const std::map<char, std::string> names = {
        {'S', "spoofing"}, {'T', "tampering"}, {'R', "repudiation"},
        {'I', "information disclosure"}, {'D', "denial of service"}, {'E', "elevation of privilege"}};
    std::vector<std::pair<std::string, std::string>> dfd = {
        {"entity", "browser"}, {"flow", "browser->gateway"}, {"process", "gateway"}, {"store", "orders-db"}};
    int total = 0;
    for (const auto& [type, name] : dfd) {
        std::cout << name << " (" << type << "):";
        for (char c : applies.at(type)) {
            std::cout << ' ' << names.at(c) << (c == applies.at(type).back() ? "" : ",");
            ++total;
        }
        std::cout << '\n';
    }
    std::cout << total << " questions to answer\n";
}
```

```output
browser (entity): spoofing, repudiation
browser->gateway (flow): tampering, information disclosure, denial of service
gateway (process): spoofing, tampering, repudiation, information disclosure, denial of service, elevation of privilege
orders-db (store): tampering, information disclosure, denial of service
14 questions to answer
```

Each question becomes a row in a **threat register**: the threat, the element, the mitigation (mTLS, input
size limits, an append-only audit log...), its status, and an owner. Checked into the repository next to
the code, that register is the threat model; the drawing is just how you found the rows.

## Attack trees

STRIDE is breadth-first: it makes sure you thought of every category. **Attack trees** go deep on one goal.
The root is the attacker's goal ("deploy malicious code to production"); children are ways to achieve it.
An **OR** node is satisfied by any one child; an **AND** node needs all of them. Leaves are concrete steps,
annotated with an estimated cost, skill or probability.

```text
deploy malicious code (OR)
├── compromise a maintainer laptop (AND)
│   ├── phish the maintainer ............ 20
│   └── bypass hardware 2FA ............. 80
├── push directly to main ............... 50   (only possible if branch protection is off)
└── poison a dependency (OR)
    ├── typosquat a package name ........ 30
    └── take over an abandoned package .. 60
```

The cheapest attack is what a rational attacker does: the minimum over OR children and the sum over AND
children. Here it is the typosquat (30). A mitigation removes leaves (branch protection makes "push
directly to main" impossible) or raises their cost, and recomputing the tree tells you whether the
cheapest path actually moved. Mitigating the 100-point laptop path first would have changed nothing.

:::quiz
An attacker edits a container image in your registry after CI pushed it, so production pulls the modified
image. Which STRIDE category is this primarily?

- [ ] Spoofing
- [x] Tampering
- [ ] Repudiation
- [ ] Elevation of privilege

The artifact's integrity was violated. The mitigations (image signing, pulling by digest, admission
policies that verify signatures) are all integrity controls, covered in module 4.
:::

:::quiz
In a DFD, which arrows deserve the most scrutiny?

- [ ] arrows between two processes in the same pod
- [x] arrows that cross a trust boundary
- [ ] arrows into the logging system
- [ ] the longest arrows

A flow crossing a trust boundary carries data from a less trusted zone into a more trusted one (or the
reverse, leaking data out). That is where authentication, validation and encryption must live.
:::

:::exercise STRIDE per element {easy}
Generate the STRIDE checklist for a list of DFD elements.

**Input:** lines `TYPE NAME`. Types and the categories that apply (in STRIDE order):

| Type | Categories |
| --- | --- |
| `entity` | S R |
| `process` | S T R I D E |
| `store` | T I D |
| `logstore` | T R I D |
| `flow` | T I D |

**Output:** `NAME: LETTERS` with the letters separated by single spaces, or `NAME: unknown type TYPE`. Then
`total T` where `T` is the number of letters printed.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string type, name;
    while (std::cin >> type >> name) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

int main() {
    const std::map<std::string, std::string> applies = {
        {"entity", "SR"}, {"process", "STRIDE"}, {"store", "TID"}, {"logstore", "TRID"}, {"flow", "TID"}};
    int total = 0;
    std::string type, name;
    while (std::cin >> type >> name) {
        auto it = applies.find(type);
        if (it == applies.end()) {
            std::cout << name << ": unknown type " << type << '\n';
            continue;
        }
        std::cout << name << ':';
        for (char c : it->second) std::cout << ' ' << c;
        std::cout << '\n';
        total += static_cast<int>(it->second.size());
    }
    std::cout << "total " << total << '\n';
}
```

```hint
A `std::map<std::string, std::string>` from type to its letters does all the work.
```

```stdin
entity user
flow user->api
process api
store sessions
```

```expected
user: S R
user->api: T I D
api: S T R I D E
sessions: T I D
total 14
```

```stdin
logstore audit-log
service billing
process worker
```

```expected hidden
audit-log: T R I D
billing: unknown type service
worker: S T R I D E
total 10
```
:::

:::exercise Trust boundary crossings {medium}
Find the data flows that cross trust boundaries and flag the ones that are not protected.

**Input:** lines of two kinds, in any order:

- `element NAME ZONE` places an element in a trust zone
- `flow FROM TO PROTOCOL AUTH` is a data flow; `AUTH` is `yes` or `no`

**Rules:** a flow crosses a boundary when its two ends are in different zones. Protocols `https`, `tls`,
`mtls` and `grpc-tls` are encrypted; anything else is not. A flow whose end is not a declared element is
reported as `FROM -> TO: unknown element NAME` (the first unknown end) and otherwise ignored.

**Output:** for each flow in input order that crosses a boundary:
`FROM -> TO [ZONE_FROM -> ZONE_TO]: ok`, or instead of `ok` the problems joined by `, `:
`unencrypted` then `unauthenticated`. Flows inside one zone print nothing. Finally:
`flows F, crossing C, with problems P` (unknown-element flows count in none of these).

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

struct Flow { std::string from, to, proto, auth; };

int main() {
    std::map<std::string, std::string> zone;
    std::vector<Flow> flows;
    std::string kind;
    while (std::cin >> kind) {
        if (kind == "element") {
            std::string name, z;
            std::cin >> name >> z;
            zone[name] = z;
        } else if (kind == "flow") {
            Flow f;
            std::cin >> f.from >> f.to >> f.proto >> f.auth;
            flows.push_back(f);
        }
    }
    int total = 0, crossing = 0, problems = 0;
    for (const Flow& f : flows) {
        std::string label = f.from + " -> " + f.to;
        if (!zone.count(f.from) || !zone.count(f.to)) {
            std::cout << label << ": unknown element " << (zone.count(f.from) ? f.to : f.from) << '\n';
            continue;
        }
        ++total;
        if (zone[f.from] == zone[f.to]) continue;
        ++crossing;
        bool enc = f.proto == "https" || f.proto == "tls" || f.proto == "mtls" || f.proto == "grpc-tls";
        std::string issues;
        if (!enc) issues = "unencrypted";
        if (f.auth != "yes") issues += (issues.empty() ? "" : ", ") + std::string("unauthenticated");
        if (!issues.empty()) ++problems;
        std::cout << label << " [" << zone[f.from] << " -> " << zone[f.to] << "]: "
                  << (issues.empty() ? "ok" : issues) << '\n';
    }
    std::cout << "flows " << total << ", crossing " << crossing << ", with problems " << problems << '\n';
}
```

```hint
Elements may be declared after the flows that use them, so read everything first and evaluate the flows
afterwards.
```

```stdin
element browser internet
element gateway dmz
element orders cluster
element db data
flow browser gateway https yes
flow gateway orders grpc yes
flow orders db tcp no
flow orders orders-cache tcp no
element orders-cache cluster
```

```expected
browser -> gateway [internet -> dmz]: ok
gateway -> orders [dmz -> cluster]: unencrypted
orders -> db [cluster -> data]: unencrypted, unauthenticated
flows 4, crossing 3, with problems 2
```

```stdin
element ci build
element registry build
element kubelet cluster
flow ci registry https no
flow registry kubelet mtls no
flow kubelet registry mtls yes
flow attacker kubelet http no
flow kubelet ghost http no
```

```expected hidden
registry -> kubelet [build -> cluster]: unauthenticated
kubelet -> registry [cluster -> build]: ok
attacker -> kubelet: unknown element attacker
kubelet -> ghost: unknown element ghost
flows 3, crossing 2, with problems 1
```
:::

:::exercise Attack tree evaluator {hard}
Compute the cheapest attack in an attack tree, taking mitigations into account.

**Input:** lines in any order:

- `leaf NAME COST` (a non-negative integer)
- `or NAME CHILD CHILD...` and `and NAME CHILD CHILD...` (at least one child)
- `root NAME` (exactly one)
- `mitigate NAME`: the named leaf becomes impossible

**Evaluation:** a leaf costs its cost, or is impossible if mitigated. An OR node costs the minimum over its
possible children (impossible if all are impossible); on ties the child listed first wins. An AND node
costs the sum of its children (impossible if any child is impossible).

**Errors** (print only the first one found and nothing else): while evaluating from the root (children
in listed order, depth first), referring to a name that is not defined prints `error: unknown node NAME`;
reaching a node that is already on the current path prints `error: cycle at NAME`. A `mitigate` line
naming something that isn't a defined leaf prints `error: cannot mitigate NAME` (checked before
evaluation, first such line).

**Output:** `ROOT: impossible` or

```text
ROOT: cost C
steps: LEAF, LEAF, ...
```

where the steps are the leaves of the cheapest attack in depth-first order (children in listed order).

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

struct Node {
    std::string kind;   // leaf, and, or
    long long cost = 0;
    bool mitigated = false;
    std::vector<std::string> children;
};

std::map<std::string, Node> nodes;
std::set<std::string> onPath;
std::string error;

// Returns cost, or -1 if impossible. Fills steps with the chosen leaves.
long long eval(const std::string& name, std::vector<std::string>& steps) {
    if (!error.empty()) return -1;
    auto it = nodes.find(name);
    if (it == nodes.end()) { error = "error: unknown node " + name; return -1; }
    if (onPath.count(name)) { error = "error: cycle at " + name; return -1; }
    const Node& n = it->second;
    if (n.kind == "leaf") {
        if (n.mitigated) return -1;
        steps.push_back(name);
        return n.cost;
    }
    onPath.insert(name);
    long long result = -1;
    if (n.kind == "and") {
        long long sum = 0;
        bool ok = true;
        for (const auto& c : n.children) {
            long long v = eval(c, steps);
            if (v < 0) ok = false;
            else sum += v;
        }
        result = ok ? sum : -1;
    } else {
        std::vector<std::string> best;
        for (const auto& c : n.children) {
            std::vector<std::string> s;
            long long v = eval(c, s);
            if (v >= 0 && (result < 0 || v < result)) { result = v; best = s; }
        }
        steps.insert(steps.end(), best.begin(), best.end());
    }
    onPath.erase(name);
    return result;
}

int main() {
    std::string line, root;
    std::vector<std::string> mitigations;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind, name;
        if (!(in >> kind >> name)) continue;
        if (kind == "root") root = name;
        else if (kind == "mitigate") mitigations.push_back(name);
        else {
            Node n;
            n.kind = kind;
            if (kind == "leaf") in >> n.cost;
            else for (std::string c; in >> c;) n.children.push_back(c);
            nodes[name] = n;
        }
    }
    for (const auto& m : mitigations) {
        auto it = nodes.find(m);
        if (it == nodes.end() || it->second.kind != "leaf") {
            std::cout << "error: cannot mitigate " << m << '\n';
            return 0;
        }
        it->second.mitigated = true;
    }
    std::vector<std::string> steps;
    long long cost = eval(root, steps);
    if (!error.empty()) { std::cout << error << '\n'; return 0; }
    if (cost < 0) { std::cout << root << ": impossible\n"; return 0; }
    std::cout << root << ": cost " << cost << "\nsteps: ";
    for (std::size_t i = 0; i < steps.size(); ++i) std::cout << (i ? ", " : "") << steps[i];
    std::cout << '\n';
}
```

```hint
Write one recursive function that returns the cost (or "impossible") and appends the chosen leaves to a
vector. For an OR node, evaluate each child into its own temporary vector and keep the best one.
```

```hint
For cycle detection keep a set of the nodes on the current recursion path: insert before visiting the
children, erase afterwards.
```

```stdin
root deploy-malicious
or deploy-malicious laptop push-main poison
and laptop phish bypass-2fa
leaf phish 20
leaf bypass-2fa 80
leaf push-main 50
or poison typosquat takeover
leaf typosquat 30
leaf takeover 60
```

```expected
deploy-malicious: cost 30
steps: typosquat
```

```stdin
root deploy-malicious
or deploy-malicious laptop push-main poison
and laptop phish bypass-2fa
leaf phish 20
leaf bypass-2fa 80
leaf push-main 50
or poison typosquat takeover
leaf typosquat 30
leaf takeover 60
mitigate typosquat
mitigate push-main
```

```expected
deploy-malicious: cost 60
steps: takeover
```

```stdin
root steal-db
and steal-db get-creds reach-db
or get-creds env-leak log-leak
leaf env-leak 15
leaf log-leak 15
and reach-db pivot network
leaf pivot 5
leaf network 0
mitigate log-leak
```

```expected hidden
steal-db: cost 20
steps: env-leak, pivot, network
```

```stdin
root a
and a b c
leaf b 1
or c d
leaf d 2
mitigate d
```

```expected hidden
a: impossible
```

```stdin
root a
or a b
and b c a
leaf c 1
```

```expected hidden
error: cycle at a
```

```stdin
root a
or a b missing
leaf b 1
mitigate a
```

```expected hidden
error: cannot mitigate a
```
:::
