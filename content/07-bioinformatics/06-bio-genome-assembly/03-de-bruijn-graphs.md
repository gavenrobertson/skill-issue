---
title: De Bruijn Graphs and Eulerian Paths
summary: Turning k-mers into edges instead of nodes, Euler's degree conditions, Hierholzer's linear-time algorithm with a canonical lexicographic order, and string reconstruction.
---

## k-mers as edges

The overlap graph made each k-mer a **node** and asked for a path through every node: Hamiltonian, hard.
The **de Bruijn graph** (named after Nicolaas de Bruijn, who used it in 1946 to study the sequences now
named after him; brought to assembly by Pevzner, Tang and Waterman in 2001) makes each k-mer an **edge**:

> For each k-mer, draw an edge from its **prefix** (first `k - 1` letters) to its **suffix** (last `k - 1`
> letters). The nodes are the distinct `(k-1)`-mers that appear. A k-mer that occurs several times gives
> several parallel edges.

Two consecutive k-mers of the genome overlap in `k - 1` letters, so the edge of one ends at the node where
the edge of the next begins. The genome is now a walk that uses **every edge exactly once**: an
**Eulerian path**. And unlike Hamiltonian paths, Eulerian paths can be found in linear time.

```cpp run
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    std::string genome = "TAATGCCATGGGATGTT";
    std::size_t k = 3;
    std::map<std::string, std::vector<std::string>> graph;   // node -> successors (with repeats)
    for (std::size_t i = 0; i + k <= genome.size(); ++i) {
        std::string kmer = genome.substr(i, k);
        graph[kmer.substr(0, k - 1)].push_back(kmer.substr(1));
        graph[kmer.substr(1)];                                 // make sure every node is listed
    }
    for (auto& [node, succ] : graph) {
        std::sort(succ.begin(), succ.end());
        std::cout << node << " ->";
        for (const auto& s : succ) std::cout << ' ' << s;
        std::cout << '\n';
    }
}
```

```output
AA -> AT
AT -> TG TG TG
CA -> AT
CC -> CA
GA -> AT
GC -> CC
GG -> GA GG
GT -> TT
TA -> AA
TG -> GC GG GT
TT ->
```

The repeat `ATG` (three copies) becomes the node `AT` with three outgoing edges to `TG`, and `TG` with three
outgoing edges. Repeats are **glued** into single nodes, which keeps the graph small: a de Bruijn graph has
at most one node per distinct (k-1)-mer, no matter how deep the coverage.

## Euler's theorem

When does a directed graph have an Eulerian path or cycle? Count, for each node, its **in-degree** (edges
arriving) and **out-degree** (edges leaving). Every time a walk passes through a node it uses one edge in
and one edge out. So:

- An **Eulerian cycle** (closed walk using every edge once) exists if and only if every node has
  `in = out` and all edges belong to one connected component.
- An **Eulerian path** (open walk) exists if and only if exactly one node has `out = in + 1` (the path
  must **start** there), exactly one has `in = out + 1` (it must **end** there), every other node is
  balanced, and the edges are connected (ignoring edge directions, "weakly connected").

The genome path above starts at `TA` (out 1, in 0) and ends at `TT` (in 1, out 0). Every other node is
balanced.

## Hierholzer's algorithm

Hierholzer's algorithm (1873) builds an Eulerian path in O(E):

1. Start at the start node (for a cycle: any node with an outgoing edge). Walk along unused edges until
   you get stuck. You can only get stuck at the end node (or back at the start, for a cycle).
2. If edges remain unused, some node on the walk so far still has one. Start a sub-walk there; it gets
   stuck at the same node, forming a cycle that you **splice** into the walk.
3. Repeat until all edges are used.

The elegant way to implement the splicing is a **stack**. Push the start. Look at the top node: if it has
an unused edge, follow it and push the new node; if it has none, pop it and append it to the output. The
output is the path **in reverse**.

```cpp run
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

using Graph = std::map<std::string, std::vector<std::string>>;

std::vector<std::string> hierholzer(Graph g, const std::string& start) {
    for (auto& [node, succ] : g) std::sort(succ.begin(), succ.end());
    std::map<std::string, std::size_t> next;                 // index of the next unused edge
    std::vector<std::string> stack{start}, path;
    while (!stack.empty()) {
        const std::string u = stack.back();                  // a copy: push_back may reallocate
        std::size_t& i = next[u];
        if (i < g[u].size()) {
            stack.push_back(g[u][i]);
            ++i;
        } else {
            path.push_back(u);
            stack.pop_back();
        }
    }
    std::reverse(path.begin(), path.end());
    return path;
}

int main() {
    std::string genome = "TAATGCCATGGGATGTT";
    Graph h;
    for (std::size_t i = 0; i + 3 <= genome.size(); ++i) h[genome.substr(i, 2)].push_back(genome.substr(i + 1, 2));
    std::vector<std::string> path = hierholzer(h, "TA");
    std::string spelled = path[0];
    for (std::size_t i = 1; i < path.size(); ++i) spelled += path[i].back();
    std::cout << spelled << '\n';
}
```

```output
TAATGCCATGGGATGTT
```

Here the output happens to be the genome we started from, but that's luck: `TAATGGGATGCCATGTT` has exactly the
same 3-mer composition (swap the segments between the copies of `ATG`), so it is an equally valid Eulerian
path. Which one Hierholzer's algorithm returns depends only on the order in which it tries the edges. The
repeat problem, again.

## A canonical answer: lexicographically smallest

When several Eulerian paths exist, which one should a program print? We fix it by a rule: **print the
lexicographically smallest spelled string.** Since all nodes have the same length, comparing spelled strings
is the same as comparing the node sequences, and there's a beautiful fact:

> Running Hierholzer's stack algorithm with every adjacency list **sorted**, always taking the smallest
> unused edge, produces the lexicographically smallest Eulerian path (from the given start node).

Intuitively, the walk greedily takes the smallest edge. When a greedy choice leads into a dead end too
early, that dead end is popped into the output first, which puts it at the **end** of the final path, exactly
where a lexicographically smallest path would have to put it anyway. (For a cycle, start from the smallest
node that has an outgoing edge: every valid string must start with a node, and the smallest possible start
gives the smallest strings.)

That's why the code above sorts the adjacency lists: its output is the smallest valid string, and every
exercise in this module uses this rule.

> **Pitfall:** Hierholzer gives a valid path only if one exists. Check the degree conditions **and**
> that the result uses every edge (`path.size() == edges + 1`): if the graph is disconnected, the walk
> silently covers only one component.

:::quiz
A de Bruijn graph built from k-mers has nodes with (in, out) degrees: `X (0, 1)`, `Y (2, 2)`, `Z (1, 1)`,
`W (2, 1)`. Does it have an Eulerian path, and where must it start?

- [ ] No: `Y` has degree 4.
- [x] Yes (if connected), starting at `X` and ending at `W`.
- [ ] Yes, starting at `W`.
- [ ] Yes, as a cycle.

`X` has `out = in + 1`, so it is the start. `W` has `in = out + 1`, so it is the end. `Y` and `Z` are
balanced. Total out (1+2+1+1 = 5) equals total in (0+2+1+2 = 5), as it must.
:::

:::quiz
In Hierholzer's stack algorithm, when is a node appended to the output?

- [ ] When it is first pushed.
- [x] When it is on top of the stack and has no unused outgoing edge left.
- [ ] When all of its incoming edges are used.
- [ ] When it equals the start node.

Nodes are output when popped, which happens once they are "stuck". That's why the output is the path in
reverse order.
:::

## Exercises

:::exercise De Bruijn graph from k-mers {easy}
Build the de Bruijn graph of a collection of k-mers (duplicates make parallel edges).

**Input:** `n`, then `n` k-mers of the same length `k >= 2`.
**Output:** one line per node that has outgoing edges, in lexicographic order: `node -> s1,s2,...` with the
successors in lexicographic order, repeated as often as there are parallel edges, separated by commas.

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::map<std::string, std::vector<std::string>> g;
    for (int i = 0; i < n; ++i) {
        std::string kmer;
        std::cin >> kmer;
        g[kmer.substr(0, kmer.size() - 1)].push_back(kmer.substr(1));
    }
    for (auto& [node, succ] : g) {
        std::sort(succ.begin(), succ.end());
        std::cout << node << " -> ";
        for (std::size_t i = 0; i < succ.size(); ++i) std::cout << (i ? "," : "") << succ[i];
        std::cout << '\n';
    }
}
```

```hint
`std::map<std::string, std::vector<std::string>>` keeps the nodes sorted. Sort each successor list before
printing.
```

```stdin
6
GAGG
CAGG
GGGG
GGGA
CAGG
AGGG
```

```expected
AGG -> GGG
CAG -> AGG,AGG
GAG -> AGG
GGG -> GGA,GGG
```

```stdin
3
AA
AA
AT
```

```expected
A -> A,A,T
```

```stdin
1
ACGT
```

```expected hidden
ACG -> CGT
```
:::

:::exercise Is there an Eulerian path? {medium}
Decide from the degrees and connectivity whether the de Bruijn graph of a set of k-mers has an Eulerian
cycle, an Eulerian path, or neither.

**Input:** `n`, then `n` k-mers of the same length `k >= 2`.
**Output:**
- `cycle` if every node is balanced and all edges are weakly connected,
- `path S E` if exactly one node `S` has `out = in + 1`, exactly one node `E` has `in = out + 1`, all others
  are balanced, and all edges are weakly connected,
- `none` otherwise.

"Weakly connected" means connected when edge directions are ignored.

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <functional>
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::map<std::string, int> in, out;
    std::map<std::string, std::vector<std::string>> undirected;
    for (int i = 0; i < n; ++i) {
        std::string kmer;
        std::cin >> kmer;
        std::string a = kmer.substr(0, kmer.size() - 1), b = kmer.substr(1);
        ++out[a];
        ++in[b];
        in[a];
        out[b];
        undirected[a].push_back(b);
        undirected[b].push_back(a);
    }
    // connectivity: DFS from any node, every node must be reached
    std::map<std::string, bool> seen;
    std::vector<std::string> stack{undirected.begin()->first};
    seen[stack.back()] = true;
    std::size_t reached = 1;
    while (!stack.empty()) {
        std::string u = stack.back();
        stack.pop_back();
        for (const auto& v : undirected[u])
            if (!seen[v]) {
                seen[v] = true;
                ++reached;
                stack.push_back(v);
            }
    }
    if (reached != undirected.size()) {
        std::cout << "none\n";
        return 0;
    }
    std::vector<std::string> starts, ends;
    bool bad = false;
    for (const auto& [node, o] : out) {
        int d = o - in[node];
        if (d == 1) starts.push_back(node);
        else if (d == -1) ends.push_back(node);
        else if (d != 0) bad = true;
    }
    if (bad) std::cout << "none\n";
    else if (starts.empty() && ends.empty()) std::cout << "cycle\n";
    else if (starts.size() == 1 && ends.size() == 1) std::cout << "path " << starts[0] << ' ' << ends[0] << '\n';
    else std::cout << "none\n";
}
```

```hint
Every node in this graph has at least one edge (it was created by a k-mer), so "all edges connected" is the
same as "all nodes connected". One DFS or BFS over the undirected version answers it.
```

```hint
Make sure every node appears in both degree maps (`in[a]; out[b];` creates zero entries), so a node with
only incoming edges isn't missed when you loop over `out`.
```

```stdin
4
ACG
CGT
GTA
TAC
```

```expected
cycle
```

```stdin
15
TAA
AAT
ATG
TGC
GCC
CCA
CAT
ATG
TGG
GGG
GGA
GAT
ATG
TGT
GTT
```

```expected
path TA TT
```

```stdin
2
AAC
GGT
```

```expected hidden
none
```

```stdin
3
AC
AG
AT
```

```expected hidden
none
```

```stdin
4
AAT
ATT
TTA
TAT
```

```expected hidden
path AA AT
```
:::

:::exercise String reconstruction from k-mers {hard}
Reconstruct a genome from its k-mer composition: build the de Bruijn graph, find an Eulerian path with
Hierholzer's algorithm, and spell it. When several Eulerian paths exist, print the **lexicographically
smallest** spelled string (sorted adjacency lists, smallest unused edge first). If the graph is balanced,
start at the lexicographically smallest node. If no Eulerian path exists, print `none`.

**Input:** `n`, then `n` k-mers of the same length `k >= 2` (in any order; duplicates are separate edges).
**Output:** the reconstructed string, or `none`.

```cpp starter
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::map<std::string, std::vector<std::string>> g;
    std::map<std::string, int> balance;               // out - in
    for (int i = 0; i < n; ++i) {
        std::string kmer;
        std::cin >> kmer;
        std::string a = kmer.substr(0, kmer.size() - 1), b = kmer.substr(1);
        g[a].push_back(b);
        g[b];
        ++balance[a];
        --balance[b];
    }
    std::string start;
    int starts = 0, ends = 0;
    bool bad = false;
    for (const auto& [node, d] : balance) {
        if (d == 1) { start = node; ++starts; }
        else if (d == -1) ++ends;
        else if (d != 0) bad = true;
    }
    if (bad || starts != ends || starts > 1) {
        std::cout << "none\n";
        return 0;
    }
    if (starts == 0) {
        for (const auto& [node, succ] : g)
            if (!succ.empty()) { start = node; break; }
    }
    for (auto& [node, succ] : g) std::sort(succ.begin(), succ.end());

    std::map<std::string, std::size_t> next;
    std::vector<std::string> stack{start}, path;
    while (!stack.empty()) {
        const std::string u = stack.back();
        std::size_t& i = next[u];
        if (i < g[u].size()) {
            stack.push_back(g[u][i]);
            ++i;
        } else {
            path.push_back(u);
            stack.pop_back();
        }
    }
    if (path.size() != static_cast<std::size_t>(n) + 1) {     // some edges unreachable: disconnected
        std::cout << "none\n";
        return 0;
    }
    std::reverse(path.begin(), path.end());
    std::string s = path[0];
    for (std::size_t i = 1; i < path.size(); ++i) s += path[i].back();
    std::cout << s << '\n';
}
```

```hint
Track `out - in` per node. The start is the node with `+1`. If there is none, every node is balanced and
you start from the smallest node (the first key of the sorted map that has an outgoing edge).
```

```hint
Copy the top of the stack (`const std::string u = stack.back();`) before pushing: a reference into the vector
would dangle after `push_back` reallocates.
```

```hint
Connectivity comes for free: if Hierholzer's walk doesn't use all `n` edges, the edges weren't connected.
```

```stdin
15
TAA
AAT
ATG
TGC
GCC
CCA
CAT
ATG
TGG
GGG
GGA
GAT
ATG
TGT
GTT
```

```expected
TAATGCCATGGGATGTT
```

```stdin
6
CTTA
ACCA
TACC
GGCT
GCTT
TTAC
```

```expected
GGCTTACCA
```

```stdin
4
TAC
CGT
GTA
ACG
```

```expected hidden
ACGTAC
```

```stdin
3
AAC
GGT
CCA
```

```expected hidden
none
```

```stdin
6
AAA
AAA
AAC
ACA
CAA
AAA
```

```expected hidden
AAAAACAA
```
:::
