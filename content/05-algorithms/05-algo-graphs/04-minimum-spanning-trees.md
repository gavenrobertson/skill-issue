---
title: "Minimum Spanning Trees: Union-Find, Kruskal and Prim"
summary: The cut and cycle properties, a disjoint-set union with path compression and union by size, Kruskal's and Prim's algorithms (heap and dense O(n²) versions), and minimax paths answered offline.
---

## The problem

You want to connect `n` towns with cables, every possible cable `u - v` has a cost, and you want every
town connected (directly or indirectly) for the least total cost. The cheapest solution never contains a
cycle (dropping any edge of a cycle keeps everything connected and saves money), so it is a tree on all
`n` vertices: a **spanning tree** with `n − 1` edges. The cheapest one is a **minimum spanning tree (MST)**.

If the graph is disconnected there is no spanning tree, only a **minimum spanning forest** (one tree per
component). Problems usually ask you to detect that case.

## Why greedy works: the cut property

Two facts make MSTs easy (assume distinct weights for the clean statements):

- **Cut property:** split the vertices into any two groups. The cheapest edge crossing between the groups
  is in the MST. *Proof:* if an MST `T` did not contain that edge `e`, adding `e` to `T` creates a cycle,
  which must cross the split a second time through some edge `f` that is more expensive. Swapping `f` for
  `e` gives a cheaper spanning tree, contradiction.
- **Cycle property:** the most expensive edge of any cycle is **not** in the MST (same swap argument).

This swap is an **exchange argument**, the standard way to prove greedy algorithms (module 8 is full of
them). Both classic MST algorithms are just different ways to apply the cut property again and again.
When weights repeat, there may be several MSTs, but they all have the same total weight.

## Disjoint set union (union-find)

Kruskal's algorithm needs to ask "are `u` and `v` already connected?" while edges are being added. A
**disjoint set union** (DSU) maintains a partition of `{1, …, n}` into sets with two operations:

- `find(v)`: the **representative** (root) of the set containing `v`. Two vertices are in the same set
  exactly when they have the same representative.
- `unite(a, b)`: merge the sets of `a` and `b`.

Each set is a tree of parent pointers whose root is the representative. Two tricks make it fast:

- **Path compression:** after `find(v)` walks up to the root, point every vertex on the way directly at the root.
- **Union by size:** hang the root of the **smaller** tree under the root of the larger one, so trees stay shallow.

With both, any sequence of operations costs `O(α(n))` amortised each, where `α` is the inverse Ackermann
function: at most 4 for any `n` you will ever see. In practice, constant time.

```cpp run
#include <iostream>
#include <numeric>
#include <utility>
#include <vector>

struct DSU {
    std::vector<int> parent, size;
    explicit DSU(int n) : parent(n + 1), size(n + 1, 1) { std::iota(parent.begin(), parent.end(), 0); }

    int find(int v) {
        while (parent[v] != v) {
            parent[v] = parent[parent[v]];   // path halving: a simple, iterative form of path compression
            v = parent[v];
        }
        return v;
    }
    bool unite(int a, int b) {             // returns false if a and b were already in the same set
        a = find(a), b = find(b);
        if (a == b) return false;
        if (size[a] < size[b]) std::swap(a, b);
        parent[b] = a;                      // smaller tree under the larger one
        size[a] += size[b];
        return true;
    }
};

int main() {
    DSU dsu(6);
    dsu.unite(1, 2);
    dsu.unite(3, 4);
    dsu.unite(2, 4);
    std::cout << std::boolalpha << (dsu.find(1) == dsu.find(3)) << ' ' << (dsu.find(1) == dsu.find(5)) << '\n';
    std::cout << "size of 1's set: " << dsu.size[dsu.find(1)] << '\n';
    std::cout << "unite(3, 1) merged something? " << dsu.unite(3, 1) << '\n';
}
```

```output
true false
size of 1's set: 4
unite(3, 1) merged something? false
```

The recursive form of path compression is a one-liner,
`int find(int v) { return parent[v] == v ? v : parent[v] = find(parent[v]); }`, but on a long chain it
recurses deeply; the loop above (**path halving**) has the same complexity without recursion.

> **Pitfall:** `size` must be read at the **root**: `size[find(v)]`. The entry of a non-root vertex is
> stale.

## Kruskal's algorithm

Sort the edges by weight and add them one by one, **skipping** every edge whose endpoints are already
connected (it would close a cycle, and by the cycle property it is the most expensive edge on that cycle).

```cpp run
#include <algorithm>
#include <iostream>
#include <numeric>
#include <vector>

struct Edge { int u, v; long long w; };

struct DSU {
    std::vector<int> p, sz;
    explicit DSU(int n) : p(n + 1), sz(n + 1, 1) { std::iota(p.begin(), p.end(), 0); }
    int find(int v) { while (p[v] != v) v = p[v] = p[p[v]]; return v; }
    bool unite(int a, int b) {
        a = find(a), b = find(b);
        if (a == b) return false;
        if (sz[a] < sz[b]) std::swap(a, b);
        p[b] = a, sz[a] += sz[b];
        return true;
    }
};

int main() {
    const int n = 5;
    std::vector<Edge> edges{{1, 2, 4}, {1, 3, 1}, {2, 3, 2}, {2, 4, 5}, {3, 4, 8}, {4, 5, 3}, {3, 5, 9}};
    std::sort(edges.begin(), edges.end(), [](const Edge& a, const Edge& b) { return a.w < b.w; });
    DSU dsu(n);
    long long total = 0;
    int used = 0;
    for (const auto& e : edges)
        if (dsu.unite(e.u, e.v)) {
            total += e.w;
            ++used;
            std::cout << "take " << e.u << '-' << e.v << " (" << e.w << ")\n";
        }
    if (used == n - 1) std::cout << "MST weight " << total << '\n';
    else std::cout << "graph is disconnected\n";
}
```

```output
take 1-3 (1)
take 2-3 (2)
take 4-5 (3)
take 2-4 (5)
MST weight 11
```

Sorting dominates: `O(m log m)`. Kruskal is the natural choice when the input is an edge list.

## Prim's algorithm

Prim grows **one** tree from a start vertex. At every step it adds the cheapest edge leaving the tree (the
cut property with the cut "tree versus the rest"). The code is Dijkstra with one change: the key of a
vertex is the weight of the cheapest edge connecting it to the tree, not a distance from the start.

```cpp
// heap version, O(m log n)
std::vector<long long> key(n + 1, INF);
std::vector<char> inTree(n + 1, 0);
key[1] = 0;
pq.push({0, 1});
while (!pq.empty()) {
    auto [k, u] = pq.top();
    pq.pop();
    if (inTree[u]) continue;
    inTree[u] = 1;
    total += k;
    for (auto [v, w] : adj[u])
        if (!inTree[v] && w < key[v]) { key[v] = w; pq.push({w, v}); }
}
```

For a **complete** graph (every pair of points connected, `m ≈ n²/2`), skip the heap: keep `key[]` in an
array and find the minimum by a linear scan. That is `O(n²)` total, better than the `O(n² log n)` of either
Kruskal or heap-Prim, and you never even store the edges: compute each weight when you need it.

:::quiz
All edge weights of a connected graph are **distinct**. Which statements are true?

- [x] The MST is unique.
- [x] The cheapest edge of the whole graph is in the MST.
- [ ] The most expensive edge of the whole graph is never in the MST.
- [x] The most expensive edge of any cycle is not in the MST.

The cheapest edge is the cheapest across the cut that separates one of its endpoints. The most expensive
edge overall can be required: if it is a bridge (the only connection to some vertex), every spanning tree
contains it.
:::

## Minimax paths and offline queries

A spanning tree also answers **bottleneck** questions: "what is the smallest possible *maximum* edge
weight on a path from `a` to `b`?" The path between `a` and `b` in the MST is always optimal. Equivalently,
while Kruskal adds edges in increasing order, `a` and `b` become connected exactly when the edge of the
bottleneck weight is added.

That gives a strong offline technique. For questions "can `a` reach `b` using only edges of weight at most
`L`?", sort the **questions** by `L` too, and sweep: add all edges with weight `≤ L` to a DSU, then answer
the question with one `find`. Every edge and question is handled once, `O((m + q) log)` overall, instead
of a BFS per question.

:::exercise Union-find queries {easy}
Maintain a partition of `1..n`, initially all singletons, under two commands:

- `union a b`: merge the sets of `a` and `b` (no output),
- `same a b`: print `YES` if `a` and `b` are in the same set, otherwise `NO`.

**Input:** `n q` (`1 ≤ n, q ≤ 2·10⁵`), then `q` commands.
**Output:** one line per `same` command.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n, q;
    std::cin >> n >> q;
}
```

```cpp solution
#include <iostream>
#include <numeric>
#include <string>
#include <utility>
#include <vector>

struct DSU {
    std::vector<int> parent, size;
    explicit DSU(int n) : parent(n + 1), size(n + 1, 1) { std::iota(parent.begin(), parent.end(), 0); }
    int find(int v) {
        while (parent[v] != v) v = parent[v] = parent[parent[v]];
        return v;
    }
    void unite(int a, int b) {
        a = find(a), b = find(b);
        if (a == b) return;
        if (size[a] < size[b]) std::swap(a, b);
        parent[b] = a;
        size[a] += size[b];
    }
};

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    int n, q;
    std::cin >> n >> q;
    DSU dsu(n);
    std::string cmd;
    for (int i = 0; i < q; ++i) {
        int a, b;
        std::cin >> cmd >> a >> b;
        if (cmd == "union") dsu.unite(a, b);
        else std::cout << (dsu.find(a) == dsu.find(b) ? "YES" : "NO") << '\n';
    }
}
```

```hint
A `parent` vector where `parent[v] == v` marks a root, a `find` that compresses paths, and a `unite` that
hangs the smaller tree under the larger.
```

```stdin
5 6
same 1 2
union 1 2
union 3 4
same 2 1
union 2 3
same 1 4
```

```expected
NO
YES
YES
```

```stdin
1 2
same 1 1
union 1 1
```

```expected hidden
YES
```

```stdin
20000 6000
same 18245 6240
same 16022 16022
same 4241 227
same 3515 15964
same 17346 6586
same 16267 16267
union 2214 19345
same 2908 3451
same 3976 10391
union 14203 14128
same 11944 11944
union 11352 1760
same 2910 5873
same 14310 2084
same 9275 6693
union 13530 1974
same 5271 5271
same 11257 14092
union 17234 6124
same 9470 1674
union 5864 18720
union 15707 9957
union 19273 10767
union 3608 15201
same 3588 3588
same 1951 4225
same 16427 16427
same 19377 19377
union 5231 2057
union 4898 8376
same 17962 1346
union 19311 4690
same 17668 17668
union 2606 8786
same 6185 9505
same 8280 5393
union 10212 7052
union 11925 686
same 16287 2795
union 13757 7135
union 10253 17735
union 12626 18041
same 11802 4234
same 4084 11363
same 2631 2631
union 9503 3181
same 11697 4320
same 17646 12718
union 6870 19288
union 6280 11339
union 10095 2986
same 5277 15562
union 6790 15827
union 9259 461
same 19399 18049
same 16881 6743
same 19515 15953
union 14653 11647
same 2629 2629
same 2599 2599
same 4748 5232
same 11688 12328
same 6127 9096
union 2151 8101
same 4016 4016
same 4685 5902
same 3951 3819
same 18721 11631
union 6787 7745
union 12592 7208
union 7352 7294
same 16398 16398
same 2588 9537
same 8208 11150
union 7247 8298
union 6048 16280
same 14707 9773
same 3275 3625
same 17183 17183
union 14161 14165
same 17222 3998
same 5652 5652
same 15383 12465
same 18586 18586
union 5906 1172
same 2827 13465
same 1787 15172
union 8170 5525
union 4687 9311
union 19453 177
union 12504 16679
same 4528 13020
same 2295 2295
same 17407 9811
union 14770 465
same 15552 3536
same 8863 15433
same 13151 11353
same 18589 18589
union 11115 14358
union 1609 18485
union 19168 14290
same 11056 11056
same 12452 12452
same 3308 5851
same 16539 879
same 9501 19733
same 14209 15561
union 11423 8781
union 9504 9233
union 8648 16443
same 3816 12165
union 12801 18923
same 2909 2909
same 18758 10332
union 14739 6024
union 18545 19588
union 16876 6198
same 4110 4110
same 19629 10341
same 11366 12612
union 4481 3363
union 18394 16485
same 14488 8862
union 15920 18775
union 17531 17878
same 15523 2314
same 2774 5543
union 4045 5758
same 4750 4750
same 14569 5933
same 19046 12027
union 14842 14197
same 2215 19127
same 10818 10818
union 9520 16336
union 2675 10118
union 10485 8809
union 11177 8643
union 2020 3145
union 4926 17771
union 7061 15030
union 15254 6565
same 16732 4343
union 15075 16656
union 10585 3934
same 2479 2479
same 9849 2072
same 13931 8226
union 439 9821
same 6211 6211
union 13163 12225
same 8604 5686
same 6444 17345
same 14255 13379
same 15808 15808
union 10036 16070
union 10218 13304
same 19831 19831
same 11514 11514
same 9731 12604
union 16905 13491
same 11886 12684
same 585 2959
union 10511 16919
same 7349 7349
union 3969 11938
same 10824 14560
same 17891 1547
same 1884 9907
same 19566 10736
union 4395 11004
same 1592 9740
same 7962 5994
union 10834 5070
same 3937 14354
union 5174 8508
same 4132 11977
union 3414 15127
same 8779 12271
same 8147 14257
same 1576 1256
union 11200 8671
same 5901 11252
union 10517 2883
same 9383 5153
same 17942 4574
same 17361 8630
same 12091 5586
same 18124 16059
union 12184 3831
union 14153 4521
same 1273 2324
same 12052 12052
same 16429 3961
same 7402 10985
union 3521 16830
same 8674 19820
same 9975 6184
union 15343 443
union 2236 14861
union 1442 18897
same 6465 10982
same 3448 3841
same 8787 9747
same 3504 3504
same 9018 18292
same 17032 17032
union 8961 7882
union 18749 3677
union 15854 16467
same 18661 1813
same 252 6067
same 9812 16580
union 5506 12153
union 3774 12382
same 8717 8717
same 7510 7510
union 16264 10643
union 13374 12487
same 1562 1562
union 14115 3845
same 16083 18108
same 13368 14551
same 9641 5766
same 2895 2895
union 8 19096
same 17677 19427
same 19609 47
same 11788 17523
union 839 5659
same 4086 9341
same 15676 6351
union 7725 11936
same 3677 9187
union 11153 9297
union 12936 12276
same 14455 497
same 14636 1496
same 1941 16214
same 6240 19028
same 12175 19241
union 19749 15523
union 11412 14581
union 18941 11285
same 8328 8328
same 15848 5668
union 5517 15700
same 18705 12066
union 16348 1098
union 1919 9919
union 3883 12587
same 396 396
union 17792 8868
same 3680 4002
same 13301 19589
union 19716 15337
same 15275 15275
same 10955 10955
same 1472 11006
union 9984 17242
same 6519 3955
same 18350 14028
union 8334 13042
same 9152 9152
union 19109 15247
same 10379 147
union 19038 8752
union 4401 12248
union 150 8800
union 11563 10139
union 18086 17054
union 2580 19097
same 17674 15722
same 2681 363
union 17959 18498
same 17736 3901
union 9392 2838
same 11730 11730
same 7270 7270
same 8860 17238
same 19373 9237
same 2225 10876
same 15730 12459
union 17457 6196
same 19670 9359
same 1316 6704
union 10419 2642
same 753 17528
union 14258 17852
same 156 10498
union 17284 9605
union 358 19906
union 18220 4128
same 3207 3207
union 2765 14478
union 7434 311
same 2268 5602
union 3391 18728
union 12739 16498
same 17191 15360
union 4022 12245
union 6988 15765
same 11010 15844
union 17935 14274
same 17621 7353
union 8490 13513
same 17986 7832
same 16345 14949
union 16499 12107
union 6151 1273
union 1903 15671
same 3937 6462
union 15823 10354
same 15344 16080
same 14886 751
same 17996 2354
union 1731 14645
same 18961 15286
union 6856 17048
same 2875 11326
same 13505 9916
union 8451 1623
same 6921 19886
same 14467 14467
union 12517 9944
union 2453 74
same 18026 16158
same 12290 3222
same 7182 2597
union 19589 19181
same 8126 12038
union 14345 8953
same 9198 585
same 1514 19367
union 9121 14275
same 11119 1575
same 12856 11899
union 19170 3701
same 10207 1398
same 2409 204
union 12490 15913
same 8639 6803
same 9291 9291
same 17005 18567
union 3656 13062
union 2421 15189
same 14733 2991
union 10214 6491
same 13538 13538
same 10109 19545
same 10927 16582
same 10145 10145
union 14446 19003
same 12339 2326
same 4902 10565
same 15891 15891
same 9163 9163
union 3033 2102
same 10303 10303
same 71 8409
union 5372 13399
union 7448 10175
same 19848 2511
same 5873 6577
same 10031 8020
union 6103 2981
union 2377 2820
same 15964 6983
union 3788 2258
union 18797 7461
same 3460 3460
union 1527 14434
union 3160 14645
union 10634 12787
same 8461 18106
same 19686 17811
union 8935 9104
same 11204 6913
same 9232 9232
same 14355 5528
same 2424 2424
union 8342 867
union 15402 18707
same 11259 11259
union 4859 14371
union 7521 363
same 15823 7865
union 3309 15497
same 10388 19156
same 16630 16630
same 5333 5333
same 2688 13102
same 2098 7066
same 6111 6111
same 2904 4027
union 12790 6111
union 13803 7094
same 1999 16648
same 13374 11697
union 7526 14735
same 3127 11036
union 1966 12008
union 9643 13982
same 14991 14991
union 3821 8778
same 4932 5541
same 15963 3218
union 11158 18816
same 8210 17759
same 13255 13255
union 8280 18671
union 8388 4093
same 19382 19306
union 15040 17177
union 19584 12984
same 12681 914
union 14445 9989
same 17105 17105
union 19849 6249
union 8295 13934
union 9477 1101
same 14690 1174
union 2346 9625
union 15195 17164
same 830 11581
same 16661 14826
union 3476 13867
union 6244 16698
union 16958 10182
same 2756 666
same 1252 1252
same 1416 897
same 7909 15001
union 5458 11566
same 7329 15498
union 4295 13600
union 16282 19627
same 13133 15752
union 3556 8406
same 15599 6705
same 3453 3453
same 16111 18851
union 3530 7953
same 5652 10424
same 16165 18963
union 3627 2084
same 5666 7876
union 2043 1825
union 11517 9914
same 18520 18373
same 1481 1481
same 2598 246
same 18391 11474
same 12128 6291
union 7163 18876
union 10737 15827
same 3606 15045
same 9013 15710
same 17237 12804
same 13790 13790
same 7608 17496
union 9199 18842
union 15533 7086
same 5430 5430
union 4363 923
union 166 15085
union 13703 11265
same 9975 3029
union 12545 15752
same 19561 17732
same 16461 16461
union 4618 13275
union 1568 19441
same 9040 12251
same 12447 16443
same 1909 15714
union 5161 18666
union 5386 1081
same 14669 12309
union 13697 9263
same 12115 7331
same 1868 5317
union 7505 7684
same 12441 9101
same 8913 8913
same 14248 5307
same 18407 3128
same 13576 7025
same 6387 4115
union 1489 16925
same 956 956
same 3305 10030
same 16146 16146
union 5282 4961
union 13431 11464
union 11755 7858
same 17221 17455
same 4482 10012
union 1437 14998
union 7322 7096
union 7630 1520
same 18502 18502
same 15652 15652
same 16254 7583
same 8355 11199
same 7223 10742
same 15528 9954
same 19654 12019
union 18987 18104
union 14903 1185
same 8041 3302
same 8366 16524
same 3139 4960
same 12664 12377
union 372 5605
same 12497 1443
union 4139 5495
same 12088 12088
union 6625 14974
same 10127 1891
union 18165 6256
union 17079 4412
same 5078 13950
union 3757 17622
union 232 6939
same 1006 1006
same 8392 11223
same 7765 16309
union 8964 14918
same 8504 1115
union 8202 16214
same 8558 8558
same 16559 7180
same 4140 4140
same 765 765
union 16951 4645
same 7216 11640
union 12156 19978
same 6269 940
union 17708 17301
same 11828 14936
union 16374 2722
same 15374 15374
union 4142 13002
same 1585 1585
same 15039 14649
same 15289 15289
same 12940 18316
same 5285 17156
same 19623 3431
same 467 5040
union 3418 9334
union 12113 13153
union 19150 17688
same 13167 13167
same 16025 16025
same 11386 11386
same 1662 10368
same 18168 5612
same 12203 12203
same 2931 2563
same 17599 17599
same 7056 6568
same 13260 12945
same 19014 19014
same 651 651
union 1944 11390
union 18799 11556
same 2974 17058
same 10132 2847
same 474 11530
union 551 10417
same 6937 11755
union 79 18296
union 10056 11538
same 5133 14932
same 14777 17274
union 15870 19357
union 16252 8815
union 10467 17149
union 173 14772
same 6321 6321
union 5665 17266
same 7936 7936
same 19058 6307
union 18757 6643
same 13770 13770
same 4319 4319
same 2408 2408
same 18515 5490
union 398 9589
same 2635 9864
union 2075 3559
same 7648 11456
same 4270 10195
same 607 607
same 10078 17522
union 11968 14645
union 18862 3372
union 2835 6808
same 16733 9832
same 7651 679
union 427 6990
same 5975 16686
same 11857 13058
same 4944 4944
union 10194 11895
same 18726 18726
same 16006 16006
same 18082 4709
same 11987 9143
same 7336 7336
same 14696 6732
union 18566 3208
union 11837 9504
union 1169 2216
union 7165 1460
union 17942 1859
union 12682 18215
same 5389 4103
same 14738 471
same 14782 14782
union 12341 4837
same 15244 6049
union 12021 6073
union 5423 13476
same 7477 1698
same 3620 3620
same 17571 8801
union 846 12943
union 5941 6815
union 4749 2463
union 14259 17713
same 18713 13517
union 4967 9805
same 10603 12638
same 16444 16444
same 4742 11881
union 14374 5087
union 15562 12376
same 18083 824
union 13897 18651
same 2529 11261
union 10275 15528
same 16662 16226
union 2199 10560
same 4764 4764
union 2472 15812
union 11284 19042
union 18516 6428
union 13609 15719
same 12671 8494
union 18810 3627
union 5629 14191
same 19327 11994
same 15514 9861
same 10240 5628
union 12828 6748
union 4902 3933
same 7173 12364
union 8738 5167
same 2610 17483
union 19504 5365
same 3998 3998
union 16138 11068
same 15920 8444
union 11997 19879
same 1639 1467
union 2506 11456
union 15308 19975
same 19901 15037
same 8839 11196
union 15074 3128
same 17243 12384
same 14963 11524
union 977 12107
same 7315 7315
same 9191 10657
union 13037 15461
same 19525 9883
union 4406 9231
union 9961 4443
union 7399 1336
same 18273 18273
same 12194 1083
same 14605 2493
union 13452 14748
same 1695 13299
union 11774 2598
same 12555 12555
union 8365 19762
same 1770 8686
union 15270 12131
same 2215 7134
same 18175 15553
union 12568 9185
same 14967 14967
same 6944 15191
union 11712 12626
union 6963 15719
same 7275 4359
union 9245 19082
same 6137 15405
union 10796 4494
union 868 13856
same 13186 13186
same 12178 6878
union 13094 6429
same 18977 18977
union 16822 8752
union 3776 8341
union 7609 7566
same 983 983
union 1231 17048
same 4103 2786
union 14608 13496
same 1481 14246
same 8817 625
union 2570 6197
same 17508 17508
union 555 12209
same 17242 8521
same 4533 6801
union 17618 16837
same 10229 10229
same 18378 16586
union 9049 204
union 2356 12478
union 3858 6471
same 18021 18021
same 14991 11270
union 13635 7673
same 6216 6216
union 3318 10027
same 2619 11613
union 8374 5432
same 4972 9211
same 973 19681
same 12886 12886
union 13542 4813
same 14145 14145
same 16407 9305
union 7785 7250
same 9033 10347
union 13583 14415
same 18449 17936
same 5047 7131
same 9108 19232
union 3661 7968
same 4097 4097
union 10555 1400
same 19166 13003
union 7623 3644
union 28 8937
same 18139 17636
same 10877 10877
union 2314 13771
same 2746 17047
same 12384 5301
same 15030 15030
same 10203 16103
union 1024 5606
same 12151 12151
same 16194 7201
same 14800 14800
union 6925 1559
union 3504 18035
same 18910 925
same 2646 508
same 11333 16486
same 8487 17226
union 19155 10288
same 9559 18909
same 8911 9179
union 11008 15438
union 6546 17845
same 12257 6894
union 15968 16982
same 7262 13718
union 16079 13112
union 1313 8304
union 11415 7698
same 967 7328
same 3281 3281
union 17410 10404
same 5318 5318
same 4172 8482
same 2133 398
union 17639 4110
union 576 12764
union 18076 16795
same 5121 18627
same 14761 14761
union 12578 9988
same 4340 16960
union 12312 5217
union 17668 41
same 16311 5799
same 9540 10002
same 9975 9975
union 9218 11024
union 13329 19267
same 551 14374
same 9441 16865
same 3529 3529
same 15068 13095
union 7976 10079
same 6771 6771
same 9740 8901
same 2658 17861
same 4684 4684
union 16451 9107
same 9052 9926
same 1147 9130
same 12372 12372
union 3404 17998
same 7390 19048
union 254 15819
same 7706 15346
same 2175 793
same 11296 6113
same 15785 17103
union 16488 16254
union 15884 3366
same 9098 5839
same 5890 2073
same 11539 11539
same 5713 4452
union 4745 372
same 7868 16947
union 19697 15750
same 9043 9043
same 13006 13006
union 9678 15266
same 9864 7019
same 1766 5117
same 8926 8926
same 7770 7770
same 11293 19625
same 12622 12622
union 10373 19025
same 7684 3527
same 12528 12528
union 11970 8343
union 7106 8723
same 17546 8367
same 15723 15723
union 13500 19908
union 17338 6988
union 12313 490
union 9709 10861
same 19312 11658
union 7514 19524
same 9450 9450
union 14487 11309
same 4459 3080
same 12459 16058
same 16432 15473
union 853 19683
same 13663 13663
same 15709 15912
same 12515 12515
same 15958 15958
same 13254 13254
same 19518 9739
same 7266 13710
union 8011 9978
union 2173 6941
union 4623 12243
union 18055 14849
union 15686 4614
same 5955 14697
same 215 8476
union 9950 18303
same 7967 8566
same 16692 12571
union 9338 17679
union 14042 14336
same 10387 11747
same 5359 5359
union 8919 1933
union 10161 15729
union 16550 14048
same 8492 2806
same 5153 4193
same 10123 8097
union 5059 11890
same 8985 8985
union 8862 16036
same 14619 72
same 3384 3384
same 5431 16820
union 10144 9177
union 7236 5757
union 864 16676
union 6084 10202
same 10550 1104
same 18141 3214
same 4163 11151
union 19536 4029
same 10020 17324
union 3489 4630
union 13743 9562
same 15891 16812
union 15118 19923
union 12564 7892
same 2103 18959
union 2543 3919
union 5736 11736
union 8056 10858
union 17514 14093
union 7850 19989
union 3895 1268
union 5522 6150
same 6383 6383
union 9138 932
union 10899 13767
same 12996 12996
union 2805 11362
same 13224 7804
union 17290 14269
union 14535 8972
union 3547 11882
union 8723 1190
union 15770 11257
same 8718 12211
same 15961 15961
union 17038 4295
same 13403 16847
same 15205 15205
same 13991 16742
same 6295 5258
union 4170 16798
union 9772 11210
same 19875 2418
union 14113 19104
union 13855 14203
union 5177 3411
union 19578 6196
same 14034 14034
union 17442 12421
union 12160 4640
union 4659 3137
same 2758 2758
same 13995 2880
same 10847 18856
same 11842 13692
same 12064 2772
same 10759 8549
union 6549 16926
union 19756 17923
union 5493 1076
same 13742 13742
union 19976 395
union 17116 6657
union 1797 7858
same 1347 45
same 17597 3704
union 7746 4578
union 3719 3490
union 13734 12135
union 971 14990
same 15260 9124
same 8715 8715
same 1318 7750
union 16528 6803
same 745 59
same 19703 19703
same 13105 16173
same 13072 8661
union 11983 1938
union 17445 14133
union 9743 9285
same 15678 3445
same 2086 10035
union 5985 14809
union 11183 1491
same 15165 4477
union 5817 1251
same 2381 2381
union 14615 13202
union 10536 15540
union 18931 9249
same 10846 10846
same 2637 2637
same 19868 19868
union 12549 2599
same 16897 15167
union 6193 13854
union 8830 1858
same 18947 18947
same 8658 8658
union 2697 9693
same 3270 3270
same 3710 16581
same 907 19661
union 15782 2800
same 15877 15877
same 19883 13299
same 13529 11494
same 7215 7215
union 9489 4070
same 16788 16788
union 10351 6314
union 370 9374
union 8913 5996
same 13832 14629
same 6024 13653
same 12237 12237
same 13092 13092
union 5684 11254
union 1356 998
union 4861 1370
union 14144 3118
same 2257 14596
same 6918 11240
same 11431 16531
union 4189 1509
union 9514 4712
union 2768 6828
union 13272 6080
union 14776 19404
same 5071 4875
union 2266 13205
union 14176 8512
union 7448 15459
union 19259 12875
union 19342 3181
union 6284 9038
same 13253 14944
union 16186 19518
union 9829 1026
union 15424 14234
union 5059 2429
union 8801 13216
same 16935 16935
union 15034 13940
same 9723 9723
union 13282 16255
same 12376 5327
union 16087 18824
union 10635 12265
same 8189 15792
same 2341 2496
same 897 897
same 5117 17190
union 1886 7823
same 10409 3085
same 11282 17079
same 18398 18398
same 5653 5874
same 15152 2165
union 2788 9169
union 11203 1707
union 1264 8583
union 4722 10397
union 15675 18962
union 5839 8761
same 17171 10618
union 6036 14702
union 12850 10713
same 4125 4125
union 1579 16754
same 7728 13922
same 14158 17209
same 4374 4374
same 4413 15164
union 8661 9484
same 19918 19918
union 15786 13028
union 7662 13704
union 2323 18628
same 13838 10221
same 415 1982
union 4256 13335
union 716 6086
union 12278 13045
union 13121 17873
union 13504 12454
same 3975 15864
same 1551 1551
union 7807 3436
same 9718 3608
union 2891 9970
union 4190 19602
same 14302 7167
union 18015 9139
same 15809 15882
union 2241 8677
union 18414 14079
union 14573 15568
same 12859 13730
same 16821 8312
union 5866 2768
union 15730 2564
same 400 400
same 2570 10198
same 5318 5318
union 6 16288
union 15543 7604
same 4288 4288
union 465 11043
union 11631 6941
union 17970 11444
same 2187 18830
same 17942 18630
same 10937 10937
same 2013 32
same 19831 2088
same 10978 11114
same 6681 6141
same 1524 1524
same 7487 7487
union 15483 11660
same 12246 17433
same 15500 11230
same 15371 15371
union 12153 3941
same 11520 11520
union 653 4388
same 6094 1071
union 18441 11925
same 7753 15769
same 11422 3958
same 13568 13568
same 18471 18379
same 254 1933
union 1793 12167
same 7651 7651
union 5202 14313
union 15439 1266
same 9853 16937
union 3872 11147
same 11350 7631
union 835 10747
union 13835 15595
same 10840 18567
union 18372 9925
union 6146 19360
union 4792 7828
union 18451 774
same 15493 15493
same 1120 1264
same 7931 12033
same 8987 8987
same 18058 16102
same 6752 5321
same 16672 3560
union 245 14569
same 14553 10181
union 14224 14673
union 19718 19517
union 4872 596
same 14875 7558
union 7506 9518
same 16451 17734
union 11119 7690
same 6938 8591
union 18771 10732
same 12489 12489
same 4975 4975
same 6512 6512
same 12638 2569
same 18907 10752
union 13353 3557
union 12700 14760
same 4715 4715
union 9526 8501
same 15103 15103
union 14920 4747
union 8 18915
same 19630 19630
union 12847 19121
same 10175 14206
same 2059 2059
union 15149 6794
union 10655 13221
same 16248 5408
same 1874 4318
same 9036 9036
union 3102 19301
union 13443 12825
same 17938 17938
union 10597 6814
union 5853 18433
union 1982 3225
same 396 12552
same 7469 15417
same 13287 13287
union 7433 16513
same 13909 16360
same 2725 3610
same 1008 8987
same 11649 1386
same 16603 15754
union 5015 3739
union 17074 19736
same 17252 19480
union 5837 17280
union 18278 18750
same 11259 11976
union 1847 5052
union 9894 1688
union 14206 15946
same 5911 5911
union 10828 13686
union 13002 14503
union 19142 11853
same 376 376
union 14390 16410
union 10668 1637
same 4808 4808
same 1079 1079
union 14171 477
same 13979 13979
same 17722 17722
same 19077 976
same 15957 15957
union 19831 17167
same 11429 11429
union 11612 144
same 14849 3550
same 5420 5420
union 8384 2052
union 1892 3596
same 8847 13836
same 876 5323
same 2164 15811
union 14026 14619
same 12562 19968
union 14214 6681
union 3131 13831
union 13119 10279
union 6417 3983
union 15775 2113
same 17548 4791
same 3480 3480
union 3266 8299
same 15964 5275
union 8960 18713
same 881 881
same 15357 2544
union 16493 8610
same 16350 16854
same 10500 10500
union 3434 17409
same 9906 13237
same 10588 329
same 7207 7207
same 3382 3382
same 1678 1678
union 8913 11015
same 5527 13821
same 6040 6040
same 18491 14615
same 16978 16978
same 6898 6898
same 2118 2233
union 5073 7791
same 4436 3760
union 11271 16309
union 8315 11558
same 361 361
union 4824 240
union 1211 19687
same 18847 18847
union 16818 19202
union 12386 2799
union 12699 16433
same 12951 16454
union 17367 15935
same 4539 4539
same 6533 16648
union 9787 3134
same 12350 13759
same 2466 2466
union 19308 17269
union 10446 1199
union 7 8756
union 2970 1102
union 9772 7211
union 14721 10099
same 2966 2966
union 16924 17059
union 15058 4170
same 17900 17900
union 17159 15589
same 4443 16214
same 17857 5380
same 13361 12234
union 17355 1340
same 10330 9009
same 12128 11956
union 10988 9641
same 16284 6311
same 3607 7393
same 4464 4464
same 15992 15992
same 7900 10452
same 14695 3730
same 16455 4320
same 160 14914
same 14153 14153
same 2371 7579
union 17243 9393
same 15288 9477
same 4890 3397
same 7799 6369
same 21 13531
union 1001 5986
same 2645 2645
same 7264 2371
union 12478 8906
union 6199 340
same 15060 10722
same 7898 2425
same 2361 2361
same 4636 251
union 10197 4669
same 6879 18301
same 4560 15315
same 275 18713
same 7668 15401
union 9196 7161
union 11664 13438
same 4110 4110
same 12043 17236
union 4646 19959
same 17636 8843
same 1388 14280
same 2954 10645
same 15630 7335
same 10041 10041
same 445 12325
union 14253 14828
same 12421 12421
union 18531 8546
same 7053 1717
same 6343 2375
same 2179 2179
same 2263 2263
union 10140 10503
same 12790 10177
union 16490 6513
same 12572 11307
same 17405 760
same 4484 4484
same 13298 13298
union 10190 2604
same 14964 16623
same 6229 11217
same 11432 11432
same 16582 649
union 10009 2658
union 3273 14237
same 14621 14621
union 119 8353
union 18517 8575
union 16516 10649
union 11510 15582
same 12933 18000
union 4887 12727
same 4309 6555
same 2383 2875
same 4316 7007
union 8044 1354
union 11442 9255
same 15269 15269
union 18412 15641
same 3750 3750
union 1838 3690
same 12275 4326
same 13893 10177
union 1825 6345
union 10806 4
same 9408 3157
same 11517 9358
union 19106 7460
same 9005 9005
union 1250 16046
same 5737 5737
union 19032 16999
same 14281 14281
same 4910 14119
same 5140 5140
union 4223 3649
same 16356 16356
same 8424 8424
union 18204 4727
union 18896 9889
same 14845 535
same 5092 5092
union 2589 2709
union 16910 8579
same 12121 11246
same 15385 6039
same 5704 5119
union 13419 4901
union 5470 1602
union 19054 6617
same 3811 10862
union 5565 10072
same 9278 12606
union 5881 3269
union 9929 2076
union 11965 11115
union 7721 17793
same 10249 6173
union 13096 16750
same 10705 10705
union 19995 5625
union 6150 7956
same 5292 1462
union 9033 51
union 7317 5476
same 12340 7472
union 3303 14081
same 1039 17354
same 2540 2540
same 17449 16797
same 1115 16841
union 15232 8739
same 3504 18124
same 17870 615
union 4377 14915
union 19367 3275
union 18489 10537
same 6524 6524
same 4689 16863
union 13004 9150
same 9537 648
same 17750 17750
union 17004 7904
same 18993 14201
union 10043 13640
union 10168 12618
union 1083 18114
union 14540 6642
union 19401 1728
union 13822 11710
union 15384 13329
union 2765 3270
union 12879 4108
union 579 4278
same 17174 19397
same 1458 1458
union 14615 9963
union 2811 15870
same 3362 1969
union 18985 6280
same 17332 17332
union 3498 10936
union 6954 6471
same 1456 1456
union 17872 2375
union 19416 10482
same 4394 9500
union 19760 15511
same 18461 18641
same 5178 5178
union 2654 6093
union 5176 5109
union 2768 19434
union 18903 1861
same 2897 17077
same 11002 14589
same 8557 8013
union 18047 11023
same 8679 8679
same 5018 7910
union 18351 12785
union 19807 10972
union 16712 6847
same 3837 6314
same 7849 17722
union 11275 10713
union 1153 324
same 15719 15719
union 12075 4770
same 13244 19401
union 11241 1233
same 6599 6599
same 990 990
same 19074 8587
same 3338 3965
same 9960 2789
same 16201 16201
same 5046 9434
same 15055 9641
union 18453 13010
same 10340 2672
same 11695 1532
union 18330 14148
same 1482 3313
union 10428 7264
same 18163 12806
same 4025 2
same 10509 10509
union 1623 10922
same 8414 5549
union 5827 17868
same 10266 19343
same 11587 11587
same 11377 11377
same 8479 3452
same 1546 13163
same 8909 91
same 1713 1713
same 3349 14935
same 8256 8256
same 12555 221
union 889 9301
same 17239 17239
same 3544 3544
same 16708 15158
same 2466 4845
same 2891 2891
same 4994 4994
same 2385 16928
union 14842 11269
same 3400 3400
same 17796 7863
union 5325 1270
union 12145 7681
union 19380 4906
same 14542 9271
same 3596 3596
same 8947 8947
union 4127 15730
same 17834 8574
same 3835 3273
union 11528 19099
union 6822 15230
same 15247 585
same 8243 8243
same 1152 14571
same 8667 2818
same 6493 11699
same 15614 15614
union 12824 12423
union 18259 7762
union 11619 17587
union 2053 3243
union 7426 9052
union 1191 18436
same 6855 5170
union 12234 15855
same 4407 19999
same 15208 614
same 13308 15050
same 6285 6285
union 14332 4952
union 1599 13927
same 17912 9513
same 5378 5378
same 5756 10296
same 10871 19033
same 2401 3461
union 16415 14411
same 5848 7002
same 6734 19557
same 3087 6731
union 8590 14778
same 8240 8240
same 4008 18562
union 10121 15466
union 15277 2413
union 17829 9950
same 17564 19790
same 14545 14545
same 7025 2560
same 19346 213
union 1468 6178
same 6121 695
same 10433 13421
same 5734 19493
union 15588 11559
same 9166 11223
same 586 9672
union 17996 9075
same 19515 19515
same 11489 3808
same 19089 6457
same 18353 18353
same 16756 16756
same 901 19150
union 9411 10385
union 12308 13723
union 3893 7128
same 11846 11846
same 2788 369
union 9982 2398
union 9825 19300
same 5123 9687
same 3675 7494
same 1584 1584
same 7326 15763
same 10177 10177
same 17222 8194
same 15722 648
same 15657 15657
same 12648 6992
same 16530 8271
union 14025 16012
same 17758 4305
same 16010 8212
union 8010 17697
same 1414 855
union 18008 17170
union 8264 7277
same 11431 16097
same 6204 6204
union 16072 7455
same 14559 9697
union 17429 9737
same 10309 5287
union 745 1924
same 15727 15727
same 4720 4720
union 12994 17754
union 4310 907
same 9358 17607
same 3386 3386
same 15304 17493
union 4710 4832
union 8246 7266
union 18965 13737
union 13799 16304
same 11642 10269
same 1447 1447
same 7940 4621
same 13162 13162
same 17074 15413
same 9764 9965
union 19324 13364
same 674 674
union 3126 7125
same 13264 13264
union 12377 3961
union 6147 5461
same 8492 1910
same 5829 8965
same 15390 15832
union 18968 15483
union 16623 18699
same 19001 11748
same 12922 12922
same 19156 18998
same 4359 19175
same 7377 8140
union 13412 6467
union 4908 3490
same 12452 7006
same 13843 13843
same 3737 4622
same 15544 18196
union 13354 7469
same 5717 8072
same 9167 3741
union 14561 6753
same 8017 8017
same 1310 1310
same 9111 4203
union 17857 13584
same 18525 9223
same 13516 6913
same 5758 5758
union 19645 16561
same 18824 16056
same 14513 14513
union 5715 10065
union 9772 15318
union 16990 6335
union 15007 9656
union 14562 10772
union 11106 2628
same 15602 4353
union 13068 7867
union 4541 4144
same 1667 1092
union 18991 8842
same 10008 6754
same 405 14923
union 9615 15657
same 7242 9243
same 17337 17794
same 3264 3264
union 12789 11059
same 739 8655
union 8006 7584
union 15752 13034
same 19945 13494
same 566 17405
same 4958 13210
same 835 835
union 940 2752
same 18266 18266
same 19912 9187
same 498 6093
same 8916 18884
same 19928 15239
same 11577 15361
same 11419 9037
same 7075 12346
union 6886 4565
union 15819 7821
same 963 14684
same 18595 18595
union 12719 1343
union 11338 18877
union 4055 514
same 773 773
same 9405 6720
same 10004 3323
same 18908 18908
same 17104 1076
same 7645 9228
same 11634 826
union 18187 8771
same 14099 72
same 2713 2713
union 16042 16515
union 3851 17174
same 12463 10762
union 17485 15366
same 3145 9352
same 111 2299
union 12885 6020
union 6395 18470
union 11388 19236
same 7299 1589
same 9283 9283
same 16294 1159
union 2382 11090
union 305 14358
union 837 6147
union 16552 1161
same 19766 19766
same 7396 15218
same 1290 705
union 7812 5885
same 12591 18577
union 12218 12208
union 9146 128
same 3184 8964
same 4225 4225
same 6602 6602
same 6414 14521
union 1971 2708
union 17211 3889
union 481 15214
same 13627 16848
union 2930 2305
same 13426 15545
union 11685 6791
same 9482 12307
same 18938 18938
union 7292 3678
same 10226 6721
same 11627 11627
same 8140 8140
union 18334 18705
same 14920 17079
union 9926 5368
union 15700 15713
same 16849 16917
union 6621 5335
union 13057 14937
union 19610 8448
same 17882 793
union 6420 19283
same 4243 4243
same 1421 9885
same 15250 4999
union 19634 14996
same 12504 12504
same 2333 8885
same 15580 3292
union 3160 11023
union 11423 11476
same 15440 19046
same 6255 19056
union 6107 15732
same 16203 16203
union 6375 10834
same 12714 12714
union 2654 11875
same 6079 6079
same 2664 5260
same 19051 4491
union 6024 7548
union 15125 634
same 172 4836
union 12187 6424
same 4801 4801
same 6606 2145
union 3116 7799
union 12609 17172
same 12939 12939
union 12873 458
union 18155 10784
same 10011 10011
same 3630 16017
same 11348 17147
same 11564 3786
same 1612 1612
union 2540 10938
same 8573 8573
union 15648 3467
same 8960 7493
same 18252 2113
union 12357 6229
union 9090 1984
same 7747 15019
union 5463 17569
union 9608 13
same 5318 1300
same 17862 17862
union 17464 7086
union 19464 9616
same 6025 6025
union 16225 10743
same 5698 5698
same 10246 3075
same 17169 17169
same 10687 10687
same 4755 13610
union 8567 10489
same 7749 1947
same 10302 365
union 6858 8797
union 3509 13120
union 17995 15832
same 7143 14467
union 8601 3157
same 16712 3075
same 16038 16038
union 1018 3987
union 8787 1714
same 19696 6779
union 19482 7733
same 14594 11303
union 12221 3515
same 11819 3649
same 16503 6363
same 4451 16284
union 2217 14943
same 533 4712
union 4432 10206
same 12377 18206
union 1442 5722
union 14189 11944
union 7095 8714
union 5568 13544
same 2320 4046
union 4378 7511
same 16381 16381
same 4940 16017
union 12013 17759
union 3432 11001
same 17704 12977
same 16323 13635
same 16461 7854
union 17725 15632
union 2825 2463
same 8584 16026
union 9999 12720
same 4822 17436
union 15397 2960
union 8715 18821
same 8015 17980
same 17346 17346
union 2185 9515
union 14383 7962
same 7836 7836
same 12718 10484
union 18502 10028
same 12538 12538
union 6064 2456
same 10421 13969
same 3603 11357
same 13944 13944
union 222 18135
same 2706 14601
same 7396 7396
union 8344 16319
union 8445 11438
same 11352 8494
union 2513 5719
union 5566 16682
same 5917 8571
union 2583 11727
union 15440 16769
union 11864 3074
union 15625 4522
same 1767 6082
same 12094 12094
same 18232 2774
union 14672 1991
same 11631 475
union 18169 10003
same 9563 9563
same 8287 8287
same 18206 9925
same 15636 15200
union 18354 1293
union 15850 2644
union 4803 14078
same 10272 17458
same 6478 6478
union 6696 15744
union 12323 6872
union 18624 15014
union 7091 4302
union 15340 13498
union 14530 12789
same 18235 17652
union 13502 12384
union 19351 10735
same 4229 2006
union 18844 18676
same 9792 6393
same 3159 3159
same 1162 1162
same 18405 18405
union 2963 12282
union 17260 19304
same 2280 2849
same 16508 522
union 19180 19480
same 2261 2597
union 978 11955
union 13350 4827
same 1863 1863
union 55 13707
union 985 6345
same 13062 13854
union 4491 9626
same 14223 14223
same 16961 11623
union 17163 19090
same 16880 19400
same 5651 9746
same 10387 10607
union 2864 709
same 4342 11423
same 3556 14804
union 4880 15055
same 413 14470
same 4901 15567
union 12196 15009
union 1112 8693
union 19783 14921
same 1333 10495
union 15647 19873
same 11946 14996
same 17635 8484
union 4899 3735
same 4573 19189
union 13321 16855
union 11598 2104
same 218 19398
union 8200 442
union 2639 1657
union 7076 19465
same 13652 14942
union 11143 7387
same 16456 19744
union 410 17878
same 832 17209
same 7384 12385
same 2243 10384
union 7367 8060
union 1529 13670
union 1079 1431
union 7819 8581
same 626 4496
same 19745 461
union 5880 9514
union 10400 15857
same 12856 12856
same 4088 1278
union 11127 16489
union 1769 16606
union 9404 5774
union 4730 6931
same 10733 2388
union 12078 8935
same 11593 11593
union 733 13560
same 1327 3123
union 9529 19243
union 19799 19851
same 18827 18827
same 18146 18146
union 16684 10177
same 161 161
same 18963 5577
same 17653 7225
same 1227 16992
union 19776 18687
union 14283 6730
same 10261 8655
union 3191 18615
union 9925 8599
same 13423 13423
union 8278 1212
same 10068 6525
same 4828 408
union 17899 4904
same 550 550
same 5910 5910
union 16191 11448
union 4231 3898
same 9982 15164
same 8703 8703
union 15831 11560
same 19356 8044
union 16463 12074
same 1703 1703
union 11529 5657
same 15469 8272
union 1346 6892
union 18851 12850
same 1702 8359
union 19638 18825
same 9925 7601
same 7581 16311
same 6800 4524
union 1925 3114
same 6140 19063
union 6899 17402
union 8589 11857
union 11291 19108
union 9866 12758
union 12343 7441
same 16940 16940
same 4922 4922
same 7903 5938
union 3691 2102
same 12875 5034
union 9596 12360
same 6441 6441
same 11429 11429
same 18391 11415
same 9277 10148
same 17070 13266
same 14557 9895
union 3743 15874
union 14683 19022
same 7753 16736
union 1869 4647
same 15464 15464
union 8879 2035
same 15681 15681
union 8233 14713
union 2284 17299
same 5615 11157
same 265 16641
same 11131 7087
same 302 9371
same 17717 1698
same 18687 18687
union 19965 1229
same 10242 10242
same 17681 10199
union 17764 13243
union 17705 4267
union 2464 5971
union 10968 9848
same 350 14430
union 17563 19096
same 11510 16374
union 14306 9320
same 18542 19767
union 30 863
union 15327 6683
same 12635 12635
same 4684 10495
union 16605 8067
same 9314 14266
same 8984 110
same 1120 4800
same 44 44
union 19427 14029
union 11935 8901
union 10884 2069
same 8253 7775
same 11914 11914
union 19402 12000
same 12001 1337
same 5378 4175
same 1236 1236
union 15871 2664
union 5809 14469
same 846 846
union 106 8697
union 6951 12698
same 4671 11602
same 7764 9394
union 13060 5562
union 3474 19242
union 13787 8621
union 7777 13916
union 12985 3253
union 15357 1083
same 11097 11097
same 17251 17251
union 19423 8411
union 10103 4463
union 4648 12
same 18161 14533
union 44 13791
same 5457 803
same 3721 3721
union 19498 14712
same 13270 15014
union 2876 8045
union 4938 19749
union 12051 14657
same 14424 2458
same 14878 7674
same 4115 17709
same 17904 11611
same 9071 10140
union 14053 8020
same 13437 15394
same 10068 14718
same 8670 13845
same 17736 17736
union 11461 5425
union 4917 2458
same 18232 16777
union 15805 10287
same 4268 4268
same 11930 11930
union 3277 6775
union 670 11391
same 12468 12468
union 8117 10593
same 14977 14977
union 11795 3723
same 7439 7439
same 3549 17592
same 6688 6688
same 15489 15489
same 19284 19284
same 18179 14097
union 7213 8260
union 10329 9547
union 14864 17332
same 3406 10444
union 15134 12777
union 14861 16575
union 19622 5657
union 10798 14401
same 7186 7186
union 10781 19328
union 10758 6620
same 2695 16695
union 18175 147
union 2537 16631
union 1813 11381
same 19541 19541
union 14825 2453
union 19953 17881
union 17255 11546
union 17634 5149
same 17188 17750
union 10901 10920
same 17702 17702
union 18102 6715
same 2934 6607
same 3213 911
same 9368 15411
same 263 263
same 8735 8735
same 10630 10032
same 2389 5566
same 3224 19463
same 2284 2284
same 14679 11779
same 16528 18066
same 8388 886
same 7370 12468
union 9403 18387
same 10709 11183
union 14034 19366
same 3928 4163
union 16678 15688
same 4255 13727
same 14812 3210
union 11232 19989
same 15571 15571
same 19319 12728
same 3908 3908
union 17946 6886
same 12117 15311
same 7639 2644
same 2124 2118
same 15103 1678
union 3778 19205
same 1794 17010
union 15735 6701
same 2046 2046
same 18632 18632
union 16091 5131
union 16363 15758
same 8901 8901
union 16547 10653
same 12368 17162
union 8409 19092
union 4502 17962
same 5741 1693
same 7386 7247
same 18558 18558
same 9831 18631
same 13852 13852
union 14753 16808
union 5818 12235
same 6449 6449
same 12050 12050
union 14494 17383
same 11996 10704
union 17437 8890
same 9087 8763
union 6600 10458
same 17754 614
union 2484 4779
same 12300 12300
union 5142 18627
same 7977 5832
union 16503 18612
same 12112 12112
same 14023 3953
same 10531 19486
same 19444 19444
same 15833 5741
same 7405 7405
same 4493 14732
union 83 11026
same 1234 1234
union 2444 10903
union 11605 13713
same 2582 2582
same 13402 13402
union 5455 10534
same 15666 15666
union 4009 9562
union 3709 2710
union 4249 5202
same 2056 11588
same 834 10179
union 9787 4284
same 2526 2526
same 3021 6078
same 19785 12441
same 13640 14467
union 3417 9303
union 18985 2545
union 1447 3365
union 16764 5520
same 3757 3757
same 12306 12306
union 310 16930
same 2646 1873
same 15985 9382
same 5168 1243
same 547 547
same 13208 13208
union 16889 14140
same 9094 19754
union 4203 12159
union 19581 8446
same 11087 635
union 5358 10213
union 406 18543
union 17284 17820
same 7928 7928
union 16469 18836
union 8104 1765
same 6650 6650
union 13151 1669
same 104 2100
same 15029 13691
same 10100 321
union 515 10808
union 8556 19078
union 8702 6731
same 1007 17785
same 1315 1315
same 356 10994
same 2310 10885
same 18842 11048
union 2047 1608
union 7938 17364
same 14724 14724
union 19673 5541
same 2165 9530
same 12748 12748
same 11119 11119
same 16277 14927
union 1327 2098
same 7023 17542
same 8315 8315
same 8144 8144
union 18503 8247
same 16849 18175
same 18101 8038
same 1799 5493
union 19503 12109
union 12060 7906
same 18182 11159
union 12999 14377
same 19252 3215
same 10751 3437
union 15990 4974
union 2219 4194
same 19786 18102
same 12971 8291
same 11713 6226
union 10002 9575
union 11410 16530
same 12661 9082
same 1441 1441
union 3649 2153
same 8584 8584
union 11748 12829
same 9208 1186
same 8662 8662
union 13875 11420
same 1012 12485
union 11373 11739
union 15951 987
same 16593 2053
same 16955 16955
same 8911 16345
union 7602 16348
same 9937 9937
same 11707 11707
same 9743 18657
union 4771 1562
union 14818 6435
same 1816 1816
union 19324 15540
union 10556 13452
same 1126 10500
same 8597 8597
same 6049 6049
union 19549 8584
same 9745 9478
same 9695 4513
union 12883 5548
union 16958 11117
union 8966 2311
same 4918 19022
same 4511 4511
same 13842 18411
same 14214 14214
union 3241 17075
union 868 17002
same 4138 4138
same 19320 3420
union 19712 3148
union 17445 8894
union 2453 10053
same 11479 304
same 17327 2805
same 4183 11060
union 6654 8965
same 19800 19800
same 8892 11932
union 8052 3875
same 4438 7245
same 7041 1
same 4731 5820
same 10545 2669
same 10123 10123
union 16529 3369
union 10323 8185
union 2003 1202
union 19540 767
same 16645 6673
union 1468 5781
union 3784 3550
union 15771 19195
union 18202 16044
same 2231 12395
same 9560 9560
same 15875 4102
union 775 14086
same 16720 2795
same 14188 19774
same 15204 7952
same 9666 16093
union 11938 13804
union 11420 17663
union 6682 19966
union 11016 13534
union 14641 15575
same 4894 4894
same 5257 5257
same 4907 4907
union 12051 4684
same 17464 6578
same 11153 11153
union 764 17948
union 1182 269
union 1784 2101
same 11424 9062
same 17969 1994
same 5346 15081
same 920 920
same 2680 2680
same 17821 17821
union 8280 8512
same 10455 16418
union 5776 7572
same 18340 18340
same 16952 17810
union 7952 5258
same 14735 11323
union 4845 12584
union 17044 17448
union 6544 776
union 4961 8514
union 4610 17934
union 12199 15349
union 18457 3911
same 5928 5928
same 9506 17689
same 13600 19623
union 2724 11501
same 1727 5255
same 9280 3256
same 10702 10702
union 7513 981
same 14176 15057
union 1263 11029
union 13600 994
same 8295 8295
same 8043 19455
union 6598 1666
same 1121 15481
union 14233 6330
same 5162 7542
union 16393 13520
union 17815 18270
union 19689 14900
union 8821 17109
union 12336 555
same 10616 8788
same 5178 11652
same 1292 1292
union 13148 18192
same 10884 5802
union 4673 12046
union 8892 10077
same 626 7031
same 5270 5270
same 18880 18880
union 19481 7928
union 4300 4239
same 5029 2642
union 19487 2738
union 221 11964
same 13015 11629
same 1747 15087
same 13145 13145
same 17172 9832
same 3675 12020
union 16128 11747
union 6269 7443
union 9244 6473
union 6908 4262
same 14569 15999
union 16015 11306
same 16931 17335
same 11080 11080
same 13306 13306
union 2305 50
same 15381 14874
union 14781 16939
same 8805 8805
same 8801 7774
union 17799 5935
union 15148 5756
same 422 422
same 17818 4994
same 2673 4411
same 12136 12136
union 4397 10427
same 11723 11095
union 9240 9058
same 13009 13009
union 7963 15880
same 9931 2270
same 2355 2355
same 11320 282
same 12354 1706
same 11716 3267
union 9918 11579
union 9667 6410
same 8173 13334
same 4447 7413
same 11307 11253
same 9638 6395
same 13815 15258
union 5985 638
same 10963 10963
union 14272 16021
same 7484 17459
union 7524 7768
same 13449 15352
same 14013 5712
union 14465 18864
union 19630 4933
union 606 17767
same 12392 12392
same 17404 5129
union 12469 123
union 5784 2450
same 15532 232
union 3936 9398
same 2165 10777
same 17601 4062
union 6231 6087
union 2077 9538
union 8417 18004
same 4401 2020
union 16244 15861
union 4051 14466
union 16139 12255
union 18681 15495
same 8505 8505
union 19207 8455
union 17586 12690
same 1646 1646
same 6416 6416
union 11775 2589
union 18203 9066
same 18432 11416
union 548 18384
union 16766 11408
same 9194 14456
union 2750 18425
same 13791 16059
same 4921 4921
union 12354 19434
union 7919 16452
same 19741 2706
same 4362 4362
union 14979 6610
union 12997 2726
union 453 626
union 4693 19285
same 11889 6676
union 15305 607
union 12347 9750
same 7627 217
same 3262 10264
same 2538 2538
union 3335 3654
same 19008 19008
union 7532 11356
union 18696 16299
union 19200 15770
union 15902 2993
same 4935 4935
union 7983 6092
union 7702 11826
same 3691 18576
same 16901 5753
union 7542 7083
same 4112 15892
union 2867 10830
union 13442 4492
union 793 3537
same 9004 9004
union 2899 3637
union 8696 5719
union 7068 7084
union 18758 15852
union 1926 12871
union 15335 6917
same 1248 13594
union 12954 14149
same 955 955
same 8312 10413
union 13226 14138
same 7734 3397
same 8160 243
same 7667 15905
union 7319 11600
union 16831 6873
same 8100 16986
same 13262 16399
union 4928 14981
same 1553 13104
same 15671 1544
union 8050 6664
union 15859 7342
same 6175 6175
same 19232 10957
same 19170 19170
union 12358 16056
same 8709 8709
same 13605 19552
same 229 10910
same 14287 14287
same 14686 349
same 7551 3642
union 2302 15231
same 9399 9399
same 19787 19787
union 14928 987
same 3632 7210
same 3334 3334
same 3220 4056
union 10519 9842
same 2873 17825
union 257 4553
same 5815 5815
union 12291 17390
union 8181 17479
union 7111 4212
same 4519 7070
same 12473 12473
same 3053 3053
same 14095 14095
union 9809 8037
union 19590 7051
same 9468 5754
union 2657 16991
same 6054 6054
same 19239 1385
same 1758 19062
union 13959 19693
union 5661 13361
same 15526 15526
union 14717 4934
same 11105 11105
union 7247 4305
same 3691 5357
same 17452 140
same 6787 5748
union 12400 2578
same 17116 16330
same 91 18191
same 13621 6096
same 16592 3926
union 3214 16494
same 3048 11461
union 6695 18806
same 6298 10634
same 7508 5514
same 3527 3527
same 19857 7605
union 520 9104
same 17183 17183
union 16345 19924
same 2848 19855
same 16341 16341
same 16787 19744
same 3659 17731
same 6969 6969
union 7277 9678
same 937 937
same 4697 6603
same 8002 7831
same 1256 1256
union 19944 1648
union 3381 12266
same 8914 19974
same 1324 1324
union 12752 10827
same 3493 15663
union 19507 8335
union 19283 17344
union 5911 14435
same 5818 9158
same 5051 17133
same 1014 7510
same 4504 8151
same 17279 1716
union 4725 8802
same 5911 15223
union 14395 8784
same 2270 2270
same 18160 18160
union 19543 14594
same 12080 7535
same 3709 3709
same 16833 14083
union 16578 8623
union 12014 488
union 16164 14544
union 16624 4052
same 17030 16008
same 3795 6433
same 18761 439
same 10152 17213
union 4525 18661
union 10872 1379
union 13967 16436
same 19514 23
same 72 8814
same 8931 5324
same 5466 7980
union 3569 4720
same 18292 12305
union 19914 6666
union 6753 7462
same 13600 6603
same 9923 10767
same 19640 12314
union 4977 18658
same 10748 8717
union 15244 15026
union 183 16304
same 12787 3052
same 7351 8402
same 1690 14324
same 8229 8229
same 11447 1512
same 6995 16672
same 8396 6279
same 8833 8833
same 8922 8922
union 17392 11601
union 5656 15268
same 7526 14574
union 14353 18679
same 5231 5231
same 11181 11181
union 12423 2883
same 19197 18847
union 2248 12515
same 17068 17504
union 5692 16106
same 15936 7837
same 8227 8227
same 12669 12669
same 14750 14750
same 130 3060
same 14880 14880
same 5872 4536
union 15380 2519
union 722 1457
same 7660 7660
same 2475 2475
same 8268 4773
union 16319 14139
same 13713 12893
same 10512 6233
same 448 448
same 15757 1970
same 8776 8776
same 15595 9747
same 5266 14615
union 18578 19074
same 7474 7474
same 15118 366
union 11704 17846
union 10 5801
same 14997 1278
same 14904 14904
same 8094 8094
union 11920 6558
union 19651 17217
same 9912 1397
union 17405 14562
same 15412 19365
same 2629 7774
same 2779 48
union 15239 18711
union 11612 16024
union 10460 3172
union 10649 4339
same 15778 15778
same 2982 4671
same 8902 8964
same 17131 10580
union 16976 760
union 5129 17007
union 13013 4155
same 3934 8312
same 14136 14136
union 17432 5756
union 16132 11666
union 9484 13812
same 4468 4565
same 15906 1560
union 7340 5294
same 530 18025
same 18543 5938
same 2750 2750
same 17207 14443
same 10745 17605
union 10396 4010
union 14118 5734
union 3257 7342
same 11018 2339
same 19420 12055
same 3647 6559
same 8410 5186
union 9777 7211
same 4166 16662
same 17597 17597
union 16408 19541
same 19900 7301
union 19670 4085
union 17824 7000
union 10461 11248
same 18966 17578
same 15551 15551
same 1304 1304
same 12349 12534
union 11731 14658
union 11420 15400
same 17529 8222
same 8463 8463
union 10928 123
union 19219 19687
same 12403 3162
same 16704 16704
same 12602 7427
union 11039 8382
same 16487 2433
union 8215 6508
same 11715 11231
same 9627 16938
same 16838 13879
same 745 745
union 1411 9490
same 9753 16612
same 3224 6049
union 1011 9809
union 3448 17475
union 1594 6632
union 16430 1124
union 14553 13263
union 17578 10235
same 7201 11302
union 18712 4631
union 2028 16812
union 3219 13376
same 1954 2121
same 7234 8411
union 8750 1749
same 11377 1003
union 765 4665
same 19090 19186
union 6548 10478
same 2283 12384
union 425 19448
same 13022 2577
union 319 3847
same 11575 8435
same 18691 1950
same 4968 4920
same 10660 10660
same 18132 3547
same 18880 9568
same 12029 6409
same 7722 10725
union 14761 5940
union 12672 1223
union 5905 10811
same 12890 8776
same 6253 14403
union 18379 2544
same 4075 4075
same 743 2020
same 4707 248
union 621 2308
union 3477 7867
same 2275 16957
same 3192 5243
same 17406 576
same 2886 2886
same 11124 18622
same 10118 15366
same 11539 2156
same 16676 2869
same 19055 19055
same 4122 14396
same 2744 7879
union 13434 4194
same 10765 17611
union 16182 3155
same 3965 17428
same 9359 4893
same 5491 14537
same 756 910
same 6884 19660
same 17056 11721
union 18100 15629
union 11042 3031
union 18555 12510
same 6379 2430
union 13745 8730
same 10631 10631
union 5846 13967
same 11156 7993
union 19981 8546
same 6788 12124
same 11123 17310
union 14010 7550
same 19134 638
union 8029 17461
union 14971 15562
union 14291 19107
same 2041 14247
same 9276 12418
union 14324 7320
union 18359 10667
same 16741 12838
union 2602 12354
union 5865 6013
same 18061 18061
union 8350 2687
union 12946 8566
union 1874 6710
same 10134 11947
same 15107 6617
union 17242 4852
union 4242 16473
same 13902 4238
same 15097 5951
union 4879 11137
union 5887 13081
union 14551 12285
union 4563 1224
same 5945 830
union 5546 9279
same 15859 12149
union 6396 12857
same 18810 10569
union 6460 6390
same 18160 10668
same 13924 10485
union 2258 14400
same 3188 12202
union 9458 17741
same 2307 2307
union 7020 18160
union 14477 19731
union 853 11282
union 17501 18532
union 18481 14255
union 11698 18877
same 7060 19336
same 11546 3650
union 12463 6408
same 886 18462
same 13004 6658
union 9701 11855
union 1167 4669
union 16624 18636
same 19380 6794
same 3583 10924
same 5092 18446
union 3017 18750
same 6078 6078
same 19455 2022
union 17888 1806
union 9169 9700
union 14540 4945
same 15561 15561
union 12064 10271
union 2864 2404
union 11965 10578
union 19750 7209
union 16559 10846
same 3142 2390
union 16427 16524
same 12350 12350
same 2680 1452
union 18378 13240
union 19441 634
same 3329 6168
union 10122 13325
same 1734 19784
same 11564 11564
same 5184 13111
union 13802 15018
union 8520 6451
union 255 10712
union 9691 18220
union 8346 17442
same 12525 1793
same 16600 815
same 12684 10440
same 2976 16913
same 8445 223
same 9683 9683
union 698 4693
same 7769 13926
union 6136 6414
union 1595 3150
union 627 14555
same 9615 8665
union 14306 15593
same 1974 1974
same 6193 15457
union 12956 13933
same 17655 6664
union 19397 3736
union 1447 2560
union 11080 8663
union 1200 7755
union 15604 15204
same 2517 18973
union 2062 9523
same 5389 4327
same 18522 7160
same 3487 19320
same 4125 4125
same 13588 18022
union 6316 317
union 335 875
union 17936 5411
union 15441 12611
same 12504 6396
union 6971 14658
union 727 19387
union 3434 12090
same 9142 13549
same 8308 15059
union 15546 1289
same 19724 19724
same 14164 11756
union 15153 586
same 7122 7122
same 7369 7369
same 3181 3181
union 16205 3867
union 11597 17217
same 224 224
union 592 191
union 4071 3421
same 13264 15909
union 12084 13503
same 5735 11901
same 12776 12776
same 18064 18064
same 8469 19988
union 477 13743
union 18525 14344
union 18638 10023
same 18473 8815
same 5166 5166
same 5174 19028
union 7375 4131
union 2895 2747
union 14978 4851
union 8802 1002
same 2912 10271
union 190 7490
union 3471 12417
same 131 17979
union 1043 13745
union 11536 1960
same 19818 10595
same 8276 11853
same 1458 2567
same 13139 5266
union 8379 11335
same 14734 15387
same 19773 5246
same 10239 17464
same 1589 1589
same 17706 18080
same 18551 18551
union 3582 15472
same 13003 12371
union 12969 3735
same 97 97
union 5674 10028
same 17469 12876
same 12173 723
union 6927 15233
same 4804 4804
same 8147 6408
same 15465 4741
same 3656 18918
union 17721 1481
union 306 7569
same 3242 18645
same 2810 7406
union 5680 11986
same 3609 3609
union 11187 17747
same 11937 11937
same 6605 6605
same 1386 16552
union 18342 16460
union 8623 12000
same 11499 13616
union 2237 10848
union 1341 13550
union 8981 3296
union 10810 15173
same 4197 3588
union 10479 18657
union 4291 18733
union 1827 14909
same 1138 7316
union 11767 8225
union 2435 19983
union 17454 13218
same 4033 2867
same 15839 7521
union 16790 317
same 7111 13583
same 8336 8336
same 6657 7264
same 19260 18624
same 351 351
union 9748 9774
same 10364 10364
union 9096 11899
same 7261 7261
same 12459 6997
union 3443 6108
union 14597 17066
same 3837 18972
same 7305 7305
same 17327 15438
union 13890 15712
same 9467 16361
union 12859 12531
same 12538 17157
same 18724 10358
union 7029 13626
union 10014 17761
union 3598 14954
union 17686 818
same 6151 6151
same 13150 12313
same 12602 12602
same 1513 5499
same 4770 10023
union 33 10397
union 54 6504
union 5829 577
same 5588 14080
union 15518 2931
same 18418 14854
same 18883 19280
union 15309 11291
union 7401 3571
same 8501 8501
union 17959 14454
union 13786 13394
same 3499 11456
union 2136 14068
same 1718 12135
union 6842 2010
same 16921 16921
union 13057 8506
same 19281 821
same 3112 3112
same 18330 12285
same 2162 17699
union 4312 16219
same 15619 10824
same 18633 19164
same 12778 933
union 19354 10210
same 13641 13641
same 19890 19890
union 2079 19884
same 19327 19327
union 14221 8434
union 12799 4314
union 14047 5101
same 19504 19504
union 8255 13396
union 2307 9604
union 9968 13295
same 15498 2860
union 19482 13923
union 4996 10876
same 4289 16257
same 19114 19114
same 11400 17520
union 16292 19677
union 7808 12991
union 19271 9357
union 9249 18626
union 1354 17235
union 546 11379
same 11878 14249
same 11176 11176
union 10064 7870
same 3839 3839
same 13386 13386
union 9555 18217
same 1383 1383
same 9191 19644
union 19614 3842
union 17378 6381
same 3600 13096
same 13873 12657
union 4435 1507
same 5557 5557
union 17928 12
same 2310 19907
union 8495 9863
same 18069 116
union 13014 8419
same 13021 6157
same 9243 59
same 15151 2513
union 8154 11313
union 11889 1965
same 7058 4395
union 3735 19536
union 10820 12441
union 5313 17435
same 2169 1807
union 13891 17715
union 10562 11590
union 10442 4278
same 6111 81
same 10494 2359
same 9003 9003
same 19125 19125
union 9995 1185
union 11703 3116
union 1087 8073
union 18117 17228
union 3547 15459
same 16241 16241
same 9255 1871
same 14721 1017
same 3404 5098
union 10457 5321
same 7739 14945
same 494 494
same 564 18272
same 1844 6561
same 1152 18839
same 983 15706
same 13396 17502
same 15594 716
same 18204 18204
same 8356 10470
same 17243 4427
union 19997 4895
union 10906 19600
same 18123 18435
union 9229 11327
same 2515 5002
union 2920 165
same 12830 12830
same 8857 9530
union 11830 19899
same 6158 14139
same 12846 12846
same 8992 8992
same 10834 721
union 10788 16105
same 3913 7499
same 9515 9515
same 16168 4432
same 13664 10302
union 8351 9455
union 19165 16008
same 6599 7018
same 2247 2247
same 11271 18509
union 5669 9233
same 443 443
union 7840 17483
union 1654 6853
union 2010 18109
union 792 11009
same 9388 9388
same 11823 18534
union 5012 905
union 11015 19667
same 9312 8979
union 16172 5850
same 16881 10569
same 6654 6014
union 18576 3584
same 2207 2207
same 3959 3959
same 7876 15294
same 17388 17388
same 15722 6804
same 13944 13944
same 8014 8014
union 3181 5726
same 6813 263
union 17096 4019
same 15981 17131
same 18366 18366
union 709 11615
union 7211 13520
union 6257 17992
union 8076 19592
same 17859 19220
same 8765 3110
union 8849 15823
same 1869 1869
same 5567 5567
union 789 9049
union 3100 2600
union 3963 12404
same 5944 558
union 126 2641
same 8552 5695
same 10093 3771
same 8415 2887
same 10170 6091
union 15894 12846
union 4572 14405
same 17395 17395
union 15203 4655
same 11709 11709
same 19650 4983
same 5767 6062
same 4396 2873
same 16531 18085
union 13557 17791
union 15197 8295
same 9326 9326
same 926 1776
same 8809 9253
same 310 3224
same 16033 3908
same 826 1591
union 2032 11681
same 17841 17819
same 5554 6242
union 14266 2522
union 15254 3027
same 19162 19162
union 6752 8857
same 11681 15651
same 4112 18851
same 10232 13983
same 3606 3606
union 7091 14904
same 14075 11338
same 16345 6623
union 3438 14656
same 12754 12754
same 11073 11073
union 17744 18449
same 1962 609
union 3228 12837
same 174 5956
union 4179 19870
same 2907 12229
same 11476 814
same 14856 2694
union 8066 11455
union 14819 4618
same 17430 17430
union 2388 2910
same 14825 14825
same 11866 11866
same 5826 16914
same 7058 8985
union 9390 8277
same 4523 17048
union 6172 7501
same 13773 1531
same 12966 2439
union 8579 12063
same 9851 10504
union 10704 8671
union 19466 5688
union 8917 17159
union 424 11912
same 15269 15269
same 15950 3555
union 10322 4518
same 14535 14535
union 15311 14549
same 13131 7004
union 12971 18996
same 11661 11661
union 6006 5886
union 3644 19961
same 17886 8340
union 16193 12190
same 2203 11451
same 7870 19739
union 5713 15182
same 19168 6053
union 57 5402
union 7005 7366
same 3343 4168
same 11134 12112
same 641 641
same 18333 13161
union 16772 11640
same 636 636
union 17708 19158
same 9088 11163
union 11786 17157
union 11698 15256
same 8476 8476
same 18370 403
union 9933 15501
union 16189 13117
same 5279 5279
same 18014 18014
union 3480 4361
union 16168 11465
union 8380 12865
same 6706 17009
union 19358 8133
same 1640 8939
union 16044 17852
union 8331 3648
same 8510 8193
same 7883 7883
same 11390 11390
same 5610 2431
union 12755 17550
union 9830 15551
union 809 9745
union 11867 2260
union 8825 12671
union 17792 9923
union 11812 19919
same 11955 4954
same 17228 11964
union 490 18748
same 5075 5075
same 7725 6931
same 8875 17375
same 15268 11194
union 17443 15870
union 19550 4321
union 11098 7894
union 8345 18318
same 18431 19699
same 1911 1851
union 18323 13676
same 16560 16560
same 18926 12861
same 16670 8467
same 16771 16771
union 587 11604
same 3687 822
union 13347 18556
same 3876 12955
union 4439 15943
same 5876 5876
union 13650 9491
same 5840 17604
same 13811 5341
same 3640 18163
same 3178 3178
union 13255 10337
union 4346 15591
union 9017 19056
same 14094 14094
same 8655 18752
union 11756 6193
same 10800 10800
same 6044 4345
union 10082 15606
same 16108 5723
same 5124 15915
same 1673 3486
union 16901 13137
union 12957 5121
same 16629 16629
same 17223 1868
union 12806 1056
union 6082 10839
same 6219 15714
union 14268 13241
union 13409 4329
same 12208 69
same 16190 9671
union 7858 912
same 14417 4033
same 17113 19385
same 5141 10940
union 19596 6322
same 9627 9627
same 8377 8377
union 13689 14749
union 15172 15710
union 3932 19678
union 6292 11247
same 6367 6367
same 9276 17037
union 14202 12342
same 11966 11966
union 9671 9408
same 5424 18417
union 11857 4459
union 5196 590
same 7930 19341
same 12443 12443
same 5611 5611
same 10618 10618
same 8219 10339
same 2520 2520
union 7274 8720
same 9315 16895
union 1239 14497
same 2191 2191
union 15403 12245
same 16569 17736
union 11008 14925
union 11452 4564
union 16061 16536
same 4301 4301
union 10591 8496
same 5474 5580
same 3398 4360
same 14281 14281
union 9817 19903
union 1158 18188
union 7142 9103
same 4310 1222
union 586 5794
same 9698 9698
same 1482 18996
same 5107 7324
same 2894 2894
same 5774 5774
same 9347 9121
union 2497 16887
same 15023 19740
union 11190 6258
same 2287 6799
same 7786 16863
union 15041 19298
same 6943 6943
union 9410 18427
union 8332 19987
same 9721 585
same 10515 6752
same 13863 2851
union 17467 16060
union 18807 459
same 4035 2636
same 18197 11086
union 4436 2898
same 19506 19506
same 10098 7663
same 1035 1638
same 8087 3889
same 3663 3663
same 558 558
same 311 11947
same 3760 8890
union 17157 16493
same 5910 5910
union 16744 872
same 14284 10230
union 13150 3069
union 3785 15865
same 1400 1400
same 4732 9841
union 15754 5135
union 15534 19951
union 5817 13986
same 8071 16324
union 15541 4822
same 18460 6420
same 15563 15563
union 1261 3148
same 7606 18582
same 10387 3159
same 3415 2735
union 8228 18758
union 16558 16818
union 1237 4160
union 15106 284
union 7589 886
union 9758 698
same 2637 12738
union 18569 18206
union 7139 10468
same 18343 18343
same 3288 3288
union 4155 17722
union 11405 18256
union 9106 18522
union 19217 15736
union 4006 15866
same 14707 14707
same 6110 17833
union 5988 152
same 15736 15290
union 6608 18723
same 6237 11797
union 2519 12302
same 15884 10003
same 5155 11611
same 15996 15996
same 5686 5686
same 19979 7979
union 5163 17412
union 17814 8154
same 7269 2709
same 7078 15314
union 16082 16905
same 6814 3486
same 12254 11489
union 16445 3172
same 13515 11842
same 2042 11449
union 15350 9355
union 9378 848
union 655 215
same 16900 16900
same 14168 14168
union 11916 175
same 6747 11433
same 10640 3909
same 9134 9134
union 2 8690
union 12733 5838
union 1555 19473
same 9030 13763
same 15546 17516
union 18084 12502
same 19116 8890
same 885 12972
same 6408 6408
union 12752 2724
same 14343 11944
union 16304 16038
same 10571 13570
same 4236 15744
same 18459 18459
same 3907 3907
union 5091 16449
same 7638 1402
union 7043 11765
union 3123 6286
union 643 8675
union 6504 19862
union 1046 15444
same 19589 19589
same 6487 14331
same 1423 17374
same 10422 10422
same 2692 2692
same 19558 4430
same 6893 6893
same 6570 17408
same 19551 19174
same 11758 11758
union 18624 8892
same 5454 10031
same 8572 17728
same 15843 15843
same 8834 6701
same 11123 11123
same 18388 18562
same 1611 4525
same 5117 5117
union 14202 6537
union 12554 11259
union 10575 502
union 16694 12867
union 16334 9365
union 12242 11513
union 14549 9996
union 11724 12710
union 15201 10617
same 3713 8815
same 8151 1281
union 3540 11290
union 11211 2779
union 932 19950
same 5432 5432
same 1578 1578
same 18154 18154
same 5027 19461
same 16917 576
same 9193 9193
union 10665 14762
same 4872 4872
same 13639 13795
same 16074 16074
union 8123 9193
union 4057 3812
same 5105 5105
union 11001 2680
same 12023 12023
union 15221 5475
same 1467 1467
union 3615 841
same 6026 7265
union 19859 8800
same 19420 14542
union 74 17358
union 10302 6454
union 13517 19674
same 16964 16964
union 1584 1385
same 9212 18348
same 9035 9574
same 2328 2328
same 8662 3751
union 6774 12898
same 1415 1415
union 14945 11134
same 12496 8065
union 11517 8178
same 17750 12096
same 8943 8943
same 19391 11443
union 14327 10821
union 17667 2839
same 12061 19105
union 8488 17968
same 14192 18637
union 2171 15131
same 959 8405
union 3632 4490
same 10124 4349
union 14537 65
union 13914 11436
union 18339 3400
union 14954 10180
union 1729 12577
same 18625 8605
same 7021 3677
union 8158 16724
same 11311 11311
same 7630 7630
union 1280 11721
same 15575 15575
same 16800 16800
same 3273 3273
union 4921 14131
same 3259 19054
union 3918 4413
union 11311 8281
union 10771 18393
union 9718 18746
same 8401 13495
same 5559 5559
union 15218 730
union 12408 15481
same 13720 18259
same 14931 2531
same 15121 18439
same 4001 507
same 4949 14492
union 12086 6774
same 4890 19891
same 11961 11961
union 1236 1861
union 10113 3869
same 14993 5273
union 7918 16744
same 9299 19092
same 9391 9391
same 14810 15791
same 10071 10071
same 16233 15046
same 10657 1619
same 1587 1587
union 2582 4256
union 9568 8980
same 13336 5684
same 7967 16069
union 18965 15259
same 18355 14778
union 13801 8459
union 6527 9349
same 6552 6552
same 10183 8773
union 5974 12159
same 6819 3394
same 5078 11115
same 11398 11398
same 133 14066
union 1428 9197
union 17632 12095
same 16044 3609
same 17240 15145
same 14808 17698
union 360 18370
same 15130 8796
union 8853 1856
union 18126 19608
union 8449 3190
union 14057 15388
union 5938 6773
same 14872 19726
same 12948 12948
union 13924 46
same 19541 19541
union 2469 14983
union 9716 11509
same 2134 5691
same 6981 6981
same 13598 3679
union 11147 8324
same 8297 8297
union 10669 15294
union 5046 3878
same 3897 3897
same 6714 17069
same 5499 12955
union 10492 10283
same 16313 11031
union 5828 18032
union 16017 3618
union 10091 15953
same 3293 16428
same 14593 323
union 14366 14856
union 783 794
union 19864 538
same 8600 9807
union 3175 39
union 11114 14246
same 14209 11693
same 7376 7376
union 19158 5815
union 8745 11884
same 15165 15165
union 2742 6476
union 12748 5768
union 8821 19982
union 12529 7658
same 9034 9034
same 11522 11522
union 1429 4632
same 18150 18150
same 3449 3449
union 15024 18941
union 10694 4215
same 4877 2012
union 8499 16447
same 9825 6219
union 14028 4226
same 8989 13383
same 8891 1683
same 19717 17415
same 12992 12992
union 898 12964
same 19952 13004
same 19396 2490
same 13593 12514
same 16013 16013
union 18310 19143
union 14186 2875
same 9471 18466
same 13320 5614
union 12954 2
union 12659 4618
same 17165 4296
same 6225 16383
union 12846 14891
same 985 985
same 5592 5592
union 16429 8558
same 18584 13954
union 17133 269
same 393 3299
same 2491 14432
same 11069 11069
union 3406 2420
same 15778 6106
union 10593 17043
union 1034 4452
same 12620 11563
same 13842 3359
same 18419 13855
union 16656 15504
same 5671 5671
same 14419 1772
same 4621 4621
union 19954 5650
same 10006 10006
same 16539 209
union 2226 18854
union 1220 9510
same 15944 18809
same 10353 10812
same 11281 11281
same 8845 8845
same 254 9977
union 17360 15787
same 9029 14642
union 15194 19816
same 2923 10603
union 18856 13287
same 8840 8840
same 17509 17934
same 13630 13630
union 6923 14687
same 13750 13750
same 4397 12141
same 4304 7376
same 8238 1117
union 15140 19878
union 19254 6522
same 3275 10096
same 5430 5430
union 11900 14386
union 3092 6156
union 1146 4292
same 6636 2342
union 7432 587
union 7033 11574
same 6985 6985
same 7939 2546
union 87 14825
union 19971 792
same 16757 16757
same 10924 19747
same 3590 3590
union 16438 2998
same 2962 4443
same 15179 15179
same 15583 15583
same 9987 19736
union 6643 16248
same 807 807
same 6236 17526
union 16948 11908
same 1362 8283
same 17304 4376
union 7691 6962
union 12024 4523
union 2998 5372
same 10207 5042
same 8000 5620
same 2418 2418
same 1651 1651
same 5108 10205
same 13484 14258
same 2419 2419
union 891 15523
same 8214 19647
union 18979 14206
union 16948 9879
union 4980 6920
union 18653 11130
union 17510 12371
same 7498 7498
union 151 12890
same 9490 9490
same 9568 9568
union 4750 16666
union 19696 16736
same 11100 11100
same 10953 8979
union 9072 6014
same 13183 18344
union 8739 18305
same 15106 19599
same 1131 12043
same 4878 11295
same 16399 17324
union 5211 505
union 15521 7354
same 9521 9521
union 15568 9463
union 2534 6424
same 7619 16425
union 5841 4190
same 6157 2641
same 19144 11252
same 14782 6157
union 3019 10310
union 15795 2018
union 17575 16742
same 17659 16813
same 7627 1065
union 11834 905
union 2788 16386
union 4673 10430
union 17773 6311
union 8884 1240
union 5647 9694
union 10021 2485
same 881 15634
same 5240 14972
same 7850 17370
union 4493 18986
union 15742 17731
same 10386 667
same 3459 3459
same 902 12849
union 2029 6863
same 11403 6907
same 18952 11351
same 19084 16921
union 5283 11282
same 19708 5425
same 14034 18295
same 1936 2
union 1702 2235
same 12070 12070
union 9265 765
union 16741 19164
same 12173 14654
same 18868 9756
union 8068 16047
union 3256 1398
union 14495 16141
same 4414 13364
same 4382 4382
same 8347 17177
union 11404 53
same 121 12429
union 14418 1685
same 1482 1482
same 2347 12089
union 3136 9987
union 7834 16611
same 19895 9969
union 15440 11867
same 1584 6374
union 14090 12904
same 9588 9588
union 13831 17536
same 17664 16856
union 579 16706
same 2443 2443
same 13382 19165
union 7425 4789
same 13128 3511
union 11955 4115
same 653 10740
union 356 5837
same 13490 10286
union 1128 731
union 11533 14343
same 16809 17031
union 4454 2083
same 11213 14890
union 2533 18130
union 7449 15182
same 9994 7410
same 8513 9174
union 8653 8617
union 1889 15272
same 13186 10184
same 1724 1724
union 8236 12978
union 19284 12202
union 13056 9903
union 15822 13751
same 11910 11910
same 19790 16081
same 3702 3267
union 5155 2128
same 17045 4115
same 12656 11651
union 17615 7383
same 13634 1606
union 12846 8070
union 2364 18248
union 6850 9973
union 6306 5927
union 16793 15051
same 8047 16762
same 15914 2105
same 18293 6188
same 6246 6246
union 2590 1922
same 10800 10800
union 2817 13937
union 2169 14273
same 6808 11502
same 17571 4610
union 16047 1194
same 18215 18215
same 848 848
same 16483 16483
same 9988 11356
union 4944 13338
union 17038 16735
same 17683 18037
union 13929 9353
union 7203 9719
same 13055 3581
same 8615 6997
union 15211 15790
same 10797 12270
same 12380 6034
same 7941 5999
same 19126 10295
union 4448 16570
union 8535 6174
union 705 17773
union 7564 1440
same 14180 18285
same 2807 15226
union 14248 959
union 5924 9794
union 5298 11845
union 1538 6705
union 14285 6776
same 13919 13919
same 4487 4487
same 14742 14742
union 3722 1255
same 1606 17003
same 9042 6953
union 7840 13464
same 19283 13967
same 8879 19541
same 9224 2570
same 15426 15426
same 1796 2956
same 12542 9525
union 63 6374
same 4518 1257
same 292 292
same 19180 19180
same 14542 19465
union 7202 14101
same 457 457
union 19983 10550
same 18486 9205
same 3012 3012
same 15501 18373
same 17669 2440
union 17388 2683
same 14255 705
union 14866 15273
union 9866 16900
union 12154 9211
same 2869 14914
union 16641 10254
union 8998 18878
same 16060 16060
same 5909 19181
union 18934 214
same 2199 6995
union 1134 5463
same 12318 12318
same 9553 9553
same 13544 13544
same 13439 14229
same 8888 8888
same 12749 10834
union 5530 1667
same 5197 8619
same 2504 17319
union 6684 7049
same 8567 8567
same 1840 18133
union 3989 13356
same 127 2576
union 18499 15790
union 15418 2716
same 10701 10701
same 11169 11169
union 16329 16295
same 1875 13195
union 13169 16843
same 11235 10373
union 1515 11942
same 6031 4245
union 11878 16394
same 7678 4850
union 19042 3296
union 6521 3490
same 13815 9176
union 6048 684
union 6597 12821
union 12431 16947
union 6943 16088
same 2396 2396
union 50 18395
same 8916 7999
union 10328 13696
same 1582 1582
union 17953 8994
same 3344 191
same 13694 11855
same 7372 374
union 2243 6762
same 2711 10025
union 509 13751
same 18370 6400
union 9966 8523
same 2545 8111
same 17780 17780
union 17943 1441
same 19943 6737
union 14017 12057
union 12873 15156
union 15324 2436
union 9915 7220
same 4041 13535
same 9298 11187
same 18885 18885
same 19362 19362
union 11954 19107
union 19551 11600
union 8763 3263
same 9159 850
union 19638 16299
union 12343 8906
same 3479 3479
same 927 17904
union 7810 128
same 12591 7980
union 18029 6710
union 3319 18819
same 11769 42
union 19165 6222
union 12602 18908
same 6462 4807
union 17564 8859
same 6111 6111
same 1988 19306
same 1241 1241
same 18109 15307
same 6470 16553
same 6995 6995
union 14124 8229
same 1942 9475
same 19743 536
union 5589 8394
same 16810 16810
union 6252 19149
same 5548 7423
union 13682 1165
same 5717 7003
same 10644 10498
same 7122 7122
union 335 15436
same 8346 3663
union 5379 18049
same 9620 17119
union 18877 14257
same 11795 5149
same 10051 11676
union 15576 13586
same 8828 8942
same 3846 2043
same 18365 18365
union 19057 17630
same 15933 5232
union 14953 5628
same 12522 5480
same 15332 15332
same 1590 5748
union 18877 9917
union 16725 758
same 8903 17814
union 17484 3406
same 19896 19896
union 11055 15485
same 14137 12514
same 16893 15339
same 10405 2656
same 14371 6121
same 11061 18961
union 8140 18732
same 2598 12428
union 6665 2339
same 18582 18582
same 15503 14071
union 3646 14380
union 1824 10797
same 18499 1290
same 14231 9766
same 19287 19287
union 14895 10042
union 19698 9480
same 13540 3230
union 7298 1405
same 5146 3635
union 11416 14465
union 13843 19313
same 1242 1034
same 11344 7577
union 13115 16620
union 8306 15300
same 19860 19860
same 8016 16581
union 14099 1935
union 8017 422
union 15610 4291
union 15894 19822
same 9205 9205
same 15725 11872
union 10948 16398
union 428 15829
union 7975 3717
union 6741 6719
union 9260 18756
same 2151 10677
same 9892 9892
same 10079 16085
union 18621 14116
union 6090 5033
union 16138 4443
same 1533 3813
same 15503 4720
same 17826 14085
union 7726 9141
same 15237 13643
union 6486 7130
union 17702 250
same 16188 16188
union 221 19514
union 4462 7023
union 2524 2961
union 3494 19947
union 19145 5213
same 18737 18737
same 17619 17619
same 16006 15278
union 6179 6850
same 19719 9243
same 19292 19292
union 10579 8588
same 90 5955
same 2990 2990
union 19239 11923
same 1620 16599
same 17794 5844
same 2710 2710
same 15789 15789
same 1349 717
same 13977 584
union 19554 15646
union 6587 17882
same 7293 146
same 1665 1665
union 7856 18941
union 13849 18941
same 16755 16755
union 3594 12006
same 6738 3905
union 7945 10687
union 8407 13504
same 6124 19758
same 17986 9188
same 8153 844
same 19965 2602
union 3571 10725
union 9157 1398
union 5042 5784
same 10167 80
union 4229 5727
same 10024 10024
same 5737 5737
same 1350 6702
same 5616 5616
same 19604 8461
same 2641 2641
union 3238 14474
same 17212 11300
union 12706 11989
union 6912 9119
same 200 7095
union 14358 11431
union 1110 18021
same 6429 6429
same 8237 7639
same 13564 7930
same 7949 16195
union 19782 5874
union 5459 16176
union 16935 7741
union 16122 14306
same 9098 9098
same 9720 9720
same 5002 19643
union 16965 13698
same 16935 16935
union 12785 16159
union 2637 10171
same 11162 2750
union 1114 10620
union 3629 319
same 12995 12995
same 2249 2249
union 4705 5592
same 11472 17731
same 13162 9050
same 7793 1629
same 12312 12312
same 3488 3488
same 4563 1844
union 6205 7417
same 9576 16801
union 15008 7387
same 15038 15295
same 11030 16410
same 8843 10679
same 16821 2604
same 3459 3459
same 9727 19727
union 13567 2480
same 7005 14806
union 17072 10867
same 15306 16423
same 17311 445
union 6112 6673
union 12528 8781
union 19618 6329
union 8445 19040
union 14378 8972
union 12548 12602
same 5839 16682
union 1855 6929
same 7105 7105
union 6835 18657
same 11346 4113
same 2541 50
union 1606 10181
same 1713 1713
same 3751 10987
union 5376 19488
same 9045 4304
same 10421 10421
same 10319 12783
same 14449 14249
union 3797 14546
same 3956 2670
union 19000 6704
union 8565 19625
same 1826 11811
union 9893 11516
union 1031 6356
union 14091 2742
same 6053 18671
union 3297 3402
union 11793 4209
union 5499 9829
union 17481 8413
union 19127 9266
same 4259 4259
union 13634 4723
union 3305 11037
same 5452 7045
union 4968 17049
same 79 79
same 7254 3504
union 10784 19554
same 469 469
same 2382 9652
union 19540 13453
union 2662 13785
same 5928 16397
union 15272 6753
union 19934 19534
union 17461 8788
same 6167 6167
union 581 19062
same 19711 19711
union 16495 5691
same 1242 14739
union 11908 17078
same 251 251
same 17033 17033
same 9199 4105
same 5299 4529
same 12998 16453
same 13465 11034
same 19368 12248
union 13087 17957
same 16545 7995
union 16261 18561
union 5957 3686
same 14452 10916
union 14030 1796
same 17072 2779
union 19183 2051
union 3887 19471
union 55 3926
same 1301 15106
same 15620 16280
same 4834 5996
same 8937 19285
union 17788 19066
union 14397 2561
same 16830 16830
same 18059 979
same 6215 1020
union 1663 10177
same 10747 18072
union 14152 14853
same 4398 12379
same 9321 3873
union 18976 8551
same 13782 17649
union 8415 18784
same 13071 11337
same 9815 9815
same 1781 1781
union 19130 5885
same 1666 16949
same 13015 14133
same 4540 9382
union 7204 5620
same 10671 8809
union 5966 13013
same 3539 3539
union 15049 13821
same 18546 6078
union 13014 18754
same 15336 342
union 10714 18364
same 2120 11849
union 19369 158
union 2524 7175
same 16336 16336
same 11394 18414
union 1676 16577
same 19586 1700
same 2027 4606
union 1516 7191
union 11942 19053
union 5485 18686
union 234 17836
same 6054 6054
same 1263 5337
union 15988 16827
same 5540 3329
union 16225 1054
union 997 2599
same 12506 12506
same 1875 1875
same 14168 17085
union 14807 16024
union 17829 18189
same 3794 6605
same 17153 17153
union 6647 2437
union 9971 2320
union 15490 18911
union 15276 10829
same 14874 14874
same 3199 5085
same 15469 7332
union 8488 18734
same 8740 19120
same 19407 4580
same 17974 17974
union 6687 15263
union 1124 11708
union 13646 8919
same 19570 10566
union 14979 5676
union 6041 17117
union 19148 10013
same 16210 1239
same 17284 17284
same 3630 8050
same 9669 11411
union 541 14751
union 2445 8253
union 5041 17316
union 14138 7765
union 8640 14339
same 7532 2818
union 3346 5244
same 17050 19314
same 1710 1710
same 8274 8274
same 16068 4417
same 12491 15078
same 7512 7512
same 10530 13534
same 8899 832
union 8815 10444
same 10223 17830
union 6255 1842
same 16075 15459
same 3381 3381
union 14189 6325
union 16496 14534
same 9282 18597
same 10592 15199
same 19754 631
same 12356 12356
union 7096 1135
same 14016 14016
same 15172 16054
union 6207 18540
same 15218 15218
union 12195 17205
same 19873 12640
union 8664 12170
same 6517 6517
union 4618 16132
same 11104 19962
union 1146 7028
same 10372 5003
union 5934 4261
same 4192 4192
same 5677 5677
union 1333 15852
union 2729 5022
same 18911 6737
same 19448 13006
same 3238 3238
union 3851 12031
same 16127 4079
same 15875 12169
same 4160 4475
union 7064 4428
same 18587 15409
same 11744 15476
same 17314 17314
union 185 3755
same 15871 12729
same 9381 12756
same 6072 12964
union 5374 9020
union 14216 15377
same 9646 13269
union 7621 7057
union 1691 16311
union 13301 8588
union 18127 18943
same 15020 15020
union 6591 3026
union 9549 12648
same 11888 14335
same 6522 19166
union 19637 10025
union 19509 7100
union 17855 361
union 1279 10890
union 16031 15886
union 12172 17310
union 10664 4482
union 17652 10807
same 2994 2994
same 18169 18169
union 10758 12137
union 14319 6437
union 6749 15820
union 885 10959
union 13678 11675
same 10790 3797
same 18238 18238
same 13504 13504
same 4323 1753
union 12091 5458
union 10469 12614
union 12349 820
same 12166 655
union 3338 4566
union 17449 9098
union 17675 8768
same 4241 18575
same 19331 10387
same 9448 9448
same 16189 3050
union 19848 17588
union 18317 6359
union 7226 10230
union 6318 8220
same 7963 12152
union 15469 14921
union 4747 907
same 2866 15127
union 1776 15642
same 13021 16445
same 4709 14656
union 4119 15638
same 8835 8835
union 144 13116
same 12198 16326
union 17953 1682
same 4339 791
same 602 602
union 11242 6589
same 6220 14378
same 10263 1200
same 1358 14355
same 6569 6569
same 12761 120
union 16918 11604
union 15620 15166
union 5004 12746
union 907 874
same 2216 12740
same 12388 13693
same 2093 2093
same 8900 10841
union 17079 1679
same 2392 12632
union 11090 14645
same 162 4073
same 16065 16065
same 7572 786
union 19737 2440
same 17781 16665
same 8136 8136
union 4371 9748
same 6332 9547
union 18140 7275
same 3718 4581
union 18123 2745
same 4300 13375
union 19619 14188
union 9318 7714
union 19222 462
same 18461 8140
same 3012 3746
union 8504 7181
union 12040 15952
same 1151 2053
union 16378 16325
union 4189 4478
union 7012 16401
same 988 6268
union 2114 13828
union 432 6358
union 14341 2394
union 13669 11413
union 18061 15354
same 2130 9162
union 10796 12824
same 16078 16078
union 11141 2589
union 13890 950
union 3824 6523
same 16768 16768
union 3491 19718
same 8899 8899
same 3046 11805
union 15635 8372
union 17627 7389
same 17560 17549
same 6560 7796
same 11111 3404
union 15226 4990
union 8096 9778
same 10013 6983
union 18460 10695
same 6979 6979
union 1041 6312
union 9986 10065
union 12096 2018
union 18677 9286
union 17361 2760
union 8516 10935
same 16542 18515
union 17117 1230
union 19130 2275
union 15977 10219
union 10586 11231
union 16316 5511
union 11559 12536
same 7037 7404
same 4430 17726
union 19778 11568
union 10171 574
same 6987 7797
same 968 968
union 962 7191
same 19012 19012
same 8579 18420
same 11013 14870
union 6820 14555
same 10154 8112
union 16828 5580
union 15624 1487
same 10088 10088
union 3488 4802
same 5869 3097
union 3608 6544
same 7676 4108
union 8171 13146
union 8415 8545
same 3930 12193
union 9045 14783
same 12124 11380
same 18396 18396
union 2898 5593
same 4673 13503
union 4520 16266
same 14363 16069
same 3947 3947
union 16657 9357
same 14079 14079
union 18267 12161
union 13869 15534
same 12596 18213
same 6377 6377
same 813 813
same 8458 18080
union 4117 5477
union 438 6445
union 3153 2783
same 15675 16975
same 4625 11616
union 13130 12333
union 16192 4515
union 9487 10065
union 8946 17455
union 6080 3295
same 262 14690
union 12937 9164
same 6257 6257
union 14988 9287
union 13563 18301
same 6611 13769
same 9896 9896
same 5175 8847
same 4019 12631
union 19382 16704
union 12136 19200
union 19593 2405
union 19330 11655
same 6704 9468
union 19100 5114
union 19439 6878
union 14088 11963
same 1845 17455
union 6467 17520
union 4231 12298
same 8422 8422
same 19081 16791
union 5557 6217
same 16945 10430
union 13884 14401
union 8359 4307
same 8748 8454
union 6921 350
union 16967 6588
same 7237 17285
same 12615 12799
same 14329 2453
same 11010 2249
same 4237 5722
union 7976 12406
same 10612 5229
same 16203 1495
same 5816 18896
union 3077 10195
union 15175 6282
same 11493 12857
same 5889 7708
same 16188 13648
same 16215 16215
union 18097 13660
same 17557 9763
same 11366 11366
same 4359 4359
union 15299 274
union 11449 16591
union 17769 19722
union 1220 7163
same 13511 13511
same 15618 15618
same 9010 9010
same 18413 17286
same 14528 14528
same 8530 16730
union 11385 5424
same 7148 16153
union 1401 16244
same 6580 17059
same 6955 6955
same 15131 5505
same 4436 8810
same 9129 19151
same 8824 8824
same 15087 15937
union 18891 11755
same 3736 13888
same 9374 11174
union 7913 1491
union 23 9280
same 5179 5179
same 15466 9216
same 18814 1064
union 14816 16477
union 1627 8911
same 11843 17592
union 16537 16646
same 244 11685
same 18456 323
same 2322 14888
same 6423 1766
same 3422 19747
union 18567 299
same 9561 4275
same 5929 5929
union 19042 8175
same 6064 5555
same 1247 1247
same 9241 9781
same 2736 2736
same 10353 19222
union 6228 15642
same 4611 15706
same 8103 8103
union 5242 17743
same 6222 6222
union 14891 304
union 1872 4300
same 14744 8054
same 2548 2548
same 5219 5219
same 19452 6578
union 14301 10927
same 1658 6303
same 17359 17359
union 10137 7161
same 19145 14235
union 5678 1369
same 12916 602
union 8051 13066
same 19266 4074
same 19574 6673
union 14631 3490
union 12424 19339
same 1193 16149
same 14980 14980
same 958 958
same 6344 5734
union 14457 16275
same 19692 19692
union 5834 19598
same 12661 12661
union 15783 9784
union 10915 9981
same 5011 19290
same 11308 3682
same 9184 4358
same 8689 16924
same 12900 14788
same 18622 4148
union 902 830
same 14382 9153
same 14743 14743
union 9091 6757
union 8611 11833
same 9406 9406
union 5589 1853
same 6826 6826
union 14169 13125
union 276 16527
union 2275 10824
same 19873 1721
same 1481 84
union 7634 11923
same 18083 1228
same 12888 12888
same 6382 6101
union 14320 10987
union 969 18191
union 1579 7052
same 15869 15869
union 5387 17492
same 13245 10346
same 4076 17347
union 1814 11145
union 12161 205
same 6826 6826
same 11800 15310
same 5081 5081
union 11307 19365
same 8483 1770
union 1087 781
union 10784 16248
same 17832 5150
union 5708 19707
union 1645 1014
union 12974 18444
same 18942 16848
union 18626 19501
same 19668 8133
union 13456 12563
union 8883 16897
union 4055 3219
union 9362 6926
same 3982 13291
same 8493 18876
union 11322 16231
same 12209 758
union 5663 9969
same 15862 11770
same 18812 15061
same 6931 19115
union 200 14616
same 3691 3691
same 4604 4604
same 12344 17581
same 11504 12852
union 8582 3678
same 13254 3136
same 6496 13266
same 5376 9766
same 12537 11725
same 9580 751
union 16000 8426
same 17423 13119
same 9661 13451
same 14136 14136
same 1218 1888
same 12812 4582
union 2974 6234
union 9323 6155
same 8714 2711
same 4549 6471
same 6406 10526
union 1206 19482
same 2072 17513
same 12984 12984
same 13101 16027
union 14535 19688
same 16182 16182
same 9572 9572
same 1780 10268
same 12066 3354
union 17983 15664
same 2698 12321
union 10636 17454
union 5540 12140
same 6709 9501
same 19673 7703
same 10196 7460
same 1477 1477
union 19270 17056
same 11477 10118
union 16340 4602
same 4117 13924
same 13663 13663
same 17548 363
union 15071 15259
union 11682 5523
same 168 19944
same 5069 4859
same 8832 6122
same 8441 7354
same 14863 16735
same 8527 3570
union 6867 14070
union 16597 2852
union 3828 5076
same 1201 1201
union 5417 5992
union 15997 6899
same 15233 15233
same 12131 12131
same 16830 16830
union 3410 11477
same 4487 17521
union 17385 12192
same 7475 3013
same 1851 9985
same 18543 16034
union 4920 16869
same 18670 1554
union 1920 3117
same 7123 16959
union 17004 13598
union 1984 13792
same 9438 16149
union 18733 17262
union 13501 18749
union 6465 1493
union 3249 10163
union 5387 16670
same 963 963
union 4880 10371
union 8119 16761
union 4377 19071
union 9149 17168
same 12152 13280
same 14969 16715
union 4800 7177
union 13315 8194
union 15396 10461
same 3682 3682
same 16767 16655
union 18517 9939
same 9842 7952
same 19405 18202
union 19677 16584
same 12263 12263
same 13263 6458
same 10821 7067
same 10668 1585
union 18612 15109
union 7434 1176
union 17450 14715
union 13799 890
union 6847 5645
same 15633 15633
union 9672 6645
same 4830 9698
union 11144 16399
same 10040 7356
same 19190 4370
union 14260 2042
same 5328 6427
union 6143 12637
same 191 15441
union 6175 9234
union 14265 17533
union 9063 8896
same 9844 8765
union 11834 7672
same 12889 12330
union 5619 12536
same 13066 13066
same 15060 11559
same 2601 2601
union 16007 18897
same 12688 18093
same 4769 11262
same 6645 3604
same 18081 18081
union 13531 8694
same 15966 13159
same 1631 14770
union 13180 1387
same 17372 13819
same 7551 7551
same 13297 4164
same 15516 13281
same 5358 7137
union 16621 4093
union 17413 4751
same 19997 12079
same 13066 13066
same 7605 18247
same 13601 13601
same 6773 15544
union 19127 15428
same 7321 7321
same 18993 18993
union 12383 9312
same 12366 12366
same 7439 10141
union 8780 1614
union 14340 11800
union 15573 18833
union 19461 2723
union 11168 9154
same 10956 11802
same 13302 18383
union 2363 4097
union 10714 4107
union 15623 15570
union 18119 4601
union 16872 2290
same 8124 3042
union 18717 14384
union 4962 10893
same 9499 9499
same 1173 15764
same 16932 15173
union 10687 2289
union 8941 2037
same 6943 18205
same 704 10228
same 11218 870
same 2842 2408
same 19800 19800
same 16826 2019
union 12325 10670
same 15766 5985
union 19762 19823
union 16193 16283
same 1906 1906
same 8852 8852
same 9515 9088
union 9287 4990
same 19343 19343
same 17958 11885
same 19042 8358
same 8243 19469
same 16179 16179
union 16710 15077
same 5967 5967
same 5431 570
same 12984 12984
same 5762 3710
same 11296 4996
union 14357 826
union 6863 15817
union 3200 4301
union 15137 12885
same 7103 5426
same 10452 2414
union 16609 10381
union 8119 5419
same 4373 17944
same 19274 19274
same 9548 709
union 2661 4160
same 3460 849
union 148 1978
same 4961 4961
union 6851 6691
same 4202 3794
union 2519 2014
union 17078 6786
same 16633 16633
same 6834 711
union 13109 12096
union 6752 19452
same 7248 4408
same 14461 4644
union 16062 4767
same 13079 18583
union 19133 18015
same 1135 1135
same 2453 11428
same 9425 9425
same 18199 7639
same 6928 8195
union 13656 12386
union 16831 17926
union 8772 2724
same 9880 15793
same 6960 6960
union 5335 16559
union 19037 6909
union 11576 17302
same 7088 17427
union 16697 540
same 14 11723
same 12035 6417
union 9655 13901
same 10475 7581
same 7803 7803
same 15127 15127
same 15648 9081
union 13879 4740
union 2716 4149
union 65 7836
union 19141 7879
same 728 19086
same 12673 3714
union 1506 13201
union 18126 7216
same 3018 16939
same 15556 16738
union 13697 19673
same 18839 4434
same 17179 17179
union 4172 19029
same 11703 13450
union 5274 10000
same 14509 6464
same 10349 7384
union 14098 5072
union 16708 917
same 12119 14332
union 14612 14784
union 16162 4966
same 9655 8253
union 3222 19357
same 9113 14342
union 11929 7481
same 18444 9691
same 5672 5082
same 1305 17965
same 6718 6718
same 5089 2974
same 3063 3063
union 9140 13131
union 7646 13310
same 11039 11039
union 18900 9115
same 2206 14648
same 6904 11010
union 8618 17253
same 9748 9748
same 15486 15486
union 12664 19425
same 15681 12322
union 11397 11432
same 9742 17360
same 18645 12572
union 6915 3928
same 1298 1298
union 15778 481
same 12728 1822
same 16046 12754
union 2277 451
union 19051 19269
same 6838 10712
same 190 3480
same 15250 9702
same 9829 18116
same 18519 19962
union 12562 10535
union 18877 3894
union 5218 12727
same 1450 15780
same 8974 10295
union 7816 15409
union 14006 17077
same 2695 4471
union 127 18905
same 13220 13220
same 5330 17163
same 12789 6358
same 11368 11368
same 4872 1166
union 10817 18492
union 5690 15390
same 5447 508
same 3935 4567
union 9268 400
same 12374 709
same 11213 11213
union 15940 1055
same 2274 2274
same 1991 14716
same 28 12558
same 16537 16537
same 16138 5942
union 13693 4415
same 10271 13485
same 1548 10030
same 10292 11589
same 18733 5118
same 1840 1840
same 19741 19741
union 15388 14892
union 10108 13017
same 16460 16460
union 15012 8675
same 14257 12521
same 6318 2033
union 10424 521
same 18078 7447
same 5604 5604
union 19788 16412
same 6583 15410
union 15717 15302
union 1943 7247
union 4162 9024
union 8233 7980
same 7414 16370
same 19707 4690
same 9944 8066
union 14110 19564
union 2408 17814
same 16591 6800
union 1404 13897
same 9506 10401
same 5815 13139
same 5707 5707
union 15854 9756
same 11223 14251
union 4713 7775
same 2460 17516
same 6237 15335
same 19274 1928
same 10857 10857
union 14307 19618
same 17478 5330
same 13566 13566
union 4780 4949
union 5106 14056
union 18431 16328
same 5880 5035
same 15674 2709
same 15077 11174
same 3550 4397
union 13336 12178
same 17170 17170
same 4964 19626
same 18816 18816
union 9605 648
same 4267 4267
same 3144 7977
union 9796 3680
union 4315 7295
union 18572 14028
union 1910 9547
same 15210 17113
union 8825 19267
same 9367 14796
union 17761 4085
same 11452 9275
union 643 18409
union 6126 16134
union 7081 5959
union 4861 1898
union 11075 10795
union 8355 13338
union 13782 15320
same 15665 16875
same 3737 7289
same 13536 13536
union 10555 10472
union 8089 12626
same 19004 1555
union 4412 6076
same 8328 17852
union 6001 19836
same 5010 1107
same 1672 7686
same 5684 18094
union 14216 5937
same 10564 7050
same 1738 11158
same 8576 8576
union 7010 4510
same 5293 10849
same 7158 8676
union 16786 18407
same 19838 8532
same 8855 8855
union 5 7742
union 13120 151
same 3014 17572
same 17441 17441
same 18885 12452
union 16107 9147
same 16506 9760
union 11756 232
same 11199 14257
same 5151 19435
union 3270 469
union 19166 13068
union 296 19707
union 10987 3341
same 7341 12912
same 7694 16272
same 8012 935
union 5222 15027
same 17333 10531
same 8639 14556
union 11801 15544
union 13640 5610
same 3591 3591
union 10368 3192
union 16255 11449
union 8659 10118
union 11933 4338
same 13601 12236
union 14545 4380
same 12208 12208
same 14181 11686
same 2295 18919
same 11597 11597
same 2683 18412
same 17737 19575
union 197 16878
union 7097 16335
same 10528 13031
same 13850 15532
same 15721 15669
union 7754 4316
same 539 539
same 4120 4120
union 8391 2271
union 15752 16627
same 17166 11740
union 8531 4198
same 13678 1516
same 16927 4366
same 9692 9692
union 11922 8952
union 83 5033
union 3633 11259
union 16678 8756
union 4293 1001
same 10580 5891
same 6817 6817
union 14116 13875
same 19342 16048
same 10541 17086
union 392 543
union 14530 378
union 3997 8735
same 12139 7510
same 1626 14635
same 8922 12024
union 12833 3011
same 3489 3489
same 6465 6465
same 8956 14563
same 2940 12958
union 12951 1006
same 9144 9144
union 1814 10731
same 2422 10934
same 6542 6542
union 13361 11806
same 17879 4963
same 19573 10867
union 17011 6195
union 18509 18264
same 12749 12749
union 8036 12005
same 2658 2658
union 11591 29
same 8018 8018
same 6098 1349
union 7366 15896
union 4993 955
union 6704 911
union 5907 1190
union 1164 1895
same 4408 4408
same 1776 14988
same 18307 16529
same 5471 15762
union 19003 12786
same 12521 4430
union 10259 9563
union 11813 822
same 4937 11024
same 15716 19708
union 17729 19632
same 19054 19054
same 19425 3270
union 6977 9854
union 6341 2605
same 11039 9603
union 16378 1303
same 1237 1237
union 13643 10283
same 16556 758
union 7501 12260
same 12421 15847
same 11192 10645
union 823 11882
same 4631 16103
same 8168 8048
same 1601 19392
same 12552 12552
union 13013 2604
union 14682 14699
union 19986 1513
same 6927 3556
same 7690 11201
same 408 408
same 10455 7269
union 16908 2403
union 2236 17057
same 3496 6087
same 1719 4346
union 10900 2612
union 16746 3707
same 18767 4787
union 1613 1404
same 13020 13020
same 14471 16378
same 7017 4330
union 4379 15420
same 10032 7697
union 1212 10885
same 10973 1721
same 7765 7765
same 9240 4956
same 17027 16706
union 7486 9469
same 7 10793
same 4057 4057
union 16517 1020
union 18406 12481
union 13872 19287
union 12799 8611
same 12378 745
same 16132 3387
union 7206 680
union 11218 7572
same 18636 9672
same 657 17410
union 2390 9998
union 2038 18527
same 13264 6918
union 5657 1932
union 19147 13644
same 8205 16575
union 5737 6456
union 8469 6764
union 11134 11471
same 4402 18348
union 848 8445
same 2706 790
union 2312 13771
same 5321 18601
union 16096 12823
same 5886 9638
same 15850 15850
same 8546 8546
same 16967 7444
union 13019 17532
same 19040 19974
same 10063 8338
union 1052 10101
same 10621 13822
union 14267 19442
same 17409 17409
same 3152 2396
union 16718 17576
union 9492 9669
union 3177 13879
same 991 991
same 76 11050
same 11627 11627
same 19939 7451
same 16488 3853
union 5050 154
same 15596 18659
same 2362 2362
same 2818 10425
same 2398 2398
same 9632 3174
union 1848 15138
same 16763 12365
union 18666 10589
same 13609 11032
union 12408 2648
same 16372 6968
union 5117 17545
same 15069 14885
union 14276 19662
union 48 9300
same 13302 8436
same 11624 11624
same 7114 7114
union 14442 7218
same 9872 10007
union 1837 5042
union 9942 13972
same 717 717
same 2799 10540
union 11438 1457
union 13665 3824
union 6911 12040
same 6247 86
same 9665 18657
same 14134 9386
union 3934 4528
union 9605 14762
union 17822 11090
union 9266 15468
same 2942 2942
union 6514 9912
same 14514 14514
same 8095 18550
same 19963 4009
same 793 13864
union 3383 5785
union 12489 862
union 16918 14861
same 10706 10706
same 1490 4259
union 5961 7787
same 10059 1918
same 12806 6364
union 14269 1908
same 827 14979
union 18575 16278
union 9029 6454
union 32 4853
union 806 13570
same 7588 7685
union 7556 9418
union 6905 3026
same 374 10458
same 2639 11807
union 2053 13897
union 1329 12734
same 7953 2705
union 18204 463
union 802 10131
same 12046 12046
union 13447 8370
union 12818 4438
same 8826 8826
same 2465 2465
same 12876 3152
union 7046 11506
union 14677 9269
union 18752 3887
union 15849 16064
union 7698 3991
same 1696 19667
union 15045 18333
same 2511 17306
union 9261 4806
same 11015 13865
same 493 4852
same 10711 11198
same 1012 14396
same 3499 3421
same 956 8747
same 12383 14008
same 1364 1364
union 15345 126
union 10412 10538
same 2476 13307
same 2825 12219
same 17492 15195
union 16259 5914
same 5845 7222
union 707 7865
same 12830 12830
union 19634 3272
union 10816 4106
same 10631 6508
same 10422 10732
same 19382 19382
union 3771 16770
union 11855 13072
same 19334 2655
same 10071 10071
union 16989 122
same 11998 11998
same 18751 18751
union 2742 14021
union 10390 11240
union 141 10960
union 15270 8232
union 18935 871
same 9080 9080
union 13837 14409
same 5221 5350
union 8760 12709
union 12947 8359
union 18485 210
union 10818 16354
same 17853 13717
same 14870 19065
union 14600 19573
same 10905 18193
union 2163 12735
union 10167 18743
union 3302 18280
union 7356 7968
union 7756 3339
same 12240 9009
same 17410 6307
same 10419 4509
union 15549 243
union 8354 5324
union 12285 12421
same 18577 18577
union 17917 382
same 1243 2546
same 4448 4448
union 11338 18429
union 3567 1585
same 12362 914
union 2515 9810
same 161 161
same 5106 1974
same 15109 16804
same 7537 7537
union 10452 10135
union 7998 14059
same 14122 13867
union 8430 5948
union 8095 7512
same 8603 2524
same 5448 9005
union 3875 17042
same 8550 8550
same 3604 3604
union 6600 11337
same 1719 16754
union 8370 1784
same 11246 11246
union 1908 5208
same 1879 1931
same 3599 3599
union 1396 455
same 19329 7602
union 6328 7457
union 15089 14233
same 10993 7262
union 10814 4617
union 13381 9470
same 11786 19087
union 10070 13245
union 1946 9788
same 14311 17910
union 5592 396
union 1897 16918
union 16821 7716
same 9073 6643
union 16395 16595
same 16941 16941
same 19400 2256
same 3220 16090
same 16028 18755
union 15712 8567
union 2735 9165
union 3772 15542
same 6194 15813
same 2978 2978
union 16572 4525
union 4157 14131
union 14270 4644
union 11304 4005
union 15557 14345
union 14805 10266
union 3589 14329
same 8542 8725
union 13269 1914
union 19269 4602
same 4515 4515
union 2905 1815
union 19453 6699
same 3918 3918
union 17664 18810
same 6911 6911
union 9041 18144
union 7096 10873
union 2743 13584
same 19606 4351
union 1716 9675
same 14434 18079
same 19323 7043
same 10790 10790
same 6514 6514
same 8287 4660
same 1617 1617
same 11267 19387
same 5795 10986
same 14175 7159
union 7794 9408
same 9898 2132
same 18510 4947
union 7872 16938
same 18915 18915
union 10893 2913
same 12985 2279
same 12289 12602
same 9719 16554
union 15975 1694
same 7237 11190
union 17069 6374
same 19816 6431
union 48 11525
same 19406 1419
union 19116 4864
same 15553 14296
same 13168 13168
same 11175 11175
same 5353 7765
same 3605 3605
same 10594 4687
union 6351 9549
union 4522 16816
same 9252 9252
union 19892 13219
union 17865 15000
union 3303 3882
union 15940 10545
same 2979 1869
same 14425 14425
union 17578 12024
same 1482 1482
same 9778 2204
same 1453 1591
union 10663 6700
same 2163 6698
same 10316 7019
same 2321 15849
same 560 560
same 4427 4427
union 12036 9785
union 15826 3953
same 17967 1271
union 14935 13354
same 9852 11216
union 1056 6792
union 1351 13594
union 7871 7106
union 9348 16126
union 15929 7204
same 8608 1319
union 2289 9360
same 8039 8039
same 12676 12676
union 16884 7292
union 4572 4076
union 2615 6163
union 16264 18300
same 17413 17413
same 6217 9900
union 8366 7031
union 9112 1488
same 12315 12008
union 5551 10805
same 13479 7245
same 8486 8486
same 5457 10020
same 28 8876
union 12358 7149
union 2675 5884
same 10852 13659
same 7961 4202
union 14251 5452
same 15167 15167
union 8923 10448
same 15952 15715
same 11446 10442
same 17196 1487
union 9446 7386
union 5412 2630
same 13287 11274
union 8941 19366
same 12951 4598
union 4301 14592
same 5760 523
union 4659 8132
same 14264 284
same 10990 17071
same 11740 9528
union 3176 7787
same 5452 7055
union 2825 6408
union 5241 18057
same 3424 1334
same 2024 13490
union 5380 4471
union 13561 1742
union 9050 19510
same 14841 8203
union 1624 262
same 19037 17176
same 17494 16118
union 7545 9833
union 15967 12354
same 14608 17714
union 19415 8204
same 17966 13798
union 10801 5489
union 4242 7840
same 1060 5474
same 1148 14692
same 384 11451
union 12724 16972
union 12534 10991
same 7713 17149
same 9654 9654
same 3424 3424
same 9165 9165
same 10427 7615
same 10758 5963
same 9564 9564
union 1664 6526
union 16442 4505
same 5627 8488
same 18588 10967
same 4043 5402
same 11590 17358
same 7572 1117
union 13297 7810
union 8267 15665
union 1553 3145
same 1985 584
union 16319 14822
union 10713 19411
union 8090 13791
union 318 9629
same 9021 18771
same 19945 809
union 9803 19431
same 9877 13911
same 7115 7115
union 18208 1651
same 15168 15168
same 11388 11388
union 7297 10250
union 17067 1705
same 8095 8095
same 6155 6155
union 5275 1882
same 14369 14720
union 9433 6121
same 7179 9549
union 17765 14136
same 1538 13949
union 10560 17512
same 11267 2578
same 6512 6512
same 13877 13877
same 3982 10667
same 17100 13056
union 281 16162
same 15628 13768
union 19539 322
```

```expected hidden
NO
YES
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
YES
NO
NO
YES
NO
YES
YES
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
YES
YES
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
YES
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
YES
YES
YES
NO
NO
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
YES
NO
YES
NO
NO
YES
NO
NO
NO
YES
YES
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
NO
YES
NO
NO
NO
YES
YES
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
YES
YES
NO
NO
NO
YES
NO
NO
NO
NO
YES
YES
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
YES
NO
NO
YES
YES
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
YES
NO
YES
YES
NO
NO
YES
YES
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
YES
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
YES
NO
NO
YES
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
YES
NO
YES
YES
NO
NO
NO
YES
YES
NO
YES
NO
NO
NO
NO
YES
YES
YES
NO
NO
YES
NO
YES
NO
NO
YES
YES
NO
NO
NO
NO
NO
NO
YES
YES
NO
YES
YES
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
YES
YES
YES
NO
NO
YES
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
YES
NO
YES
YES
NO
NO
NO
YES
NO
NO
YES
NO
YES
NO
YES
NO
NO
NO
YES
YES
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
YES
NO
YES
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
YES
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
YES
NO
YES
NO
NO
YES
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
YES
NO
NO
YES
YES
NO
YES
NO
YES
NO
YES
NO
YES
NO
NO
NO
YES
NO
YES
YES
YES
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
YES
NO
NO
YES
NO
YES
NO
NO
NO
YES
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
NO
NO
YES
YES
YES
YES
NO
YES
YES
YES
NO
NO
YES
NO
NO
YES
YES
NO
NO
YES
YES
NO
NO
NO
NO
NO
YES
YES
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
YES
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
YES
NO
YES
YES
NO
NO
YES
NO
NO
NO
NO
YES
YES
NO
NO
YES
YES
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
YES
YES
NO
NO
YES
YES
YES
NO
YES
NO
NO
YES
YES
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
YES
YES
YES
YES
YES
NO
YES
YES
NO
YES
NO
NO
NO
NO
NO
YES
NO
YES
NO
NO
YES
NO
NO
YES
YES
YES
NO
YES
NO
YES
YES
NO
NO
YES
YES
NO
YES
NO
NO
YES
YES
YES
NO
NO
NO
NO
NO
NO
NO
YES
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
YES
NO
YES
NO
NO
YES
YES
NO
NO
NO
YES
YES
NO
NO
YES
NO
YES
NO
NO
NO
NO
YES
YES
NO
NO
NO
NO
YES
YES
YES
NO
YES
YES
YES
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
YES
NO
YES
YES
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
YES
NO
YES
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
YES
NO
NO
NO
YES
NO
YES
NO
YES
YES
NO
NO
YES
YES
NO
YES
NO
NO
YES
YES
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
YES
NO
YES
NO
NO
NO
YES
NO
YES
NO
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
YES
NO
YES
NO
NO
YES
NO
YES
NO
NO
YES
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
YES
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
YES
NO
NO
NO
NO
NO
NO
NO
NO
YES
YES
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
YES
YES
NO
NO
NO
NO
YES
NO
YES
YES
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
NO
YES
YES
YES
NO
NO
NO
YES
NO
YES
YES
NO
NO
NO
YES
YES
NO
NO
NO
NO
YES
YES
YES
NO
YES
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
YES
NO
YES
NO
NO
YES
NO
YES
NO
NO
NO
YES
NO
NO
YES
YES
NO
NO
NO
YES
NO
NO
NO
YES
YES
YES
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
YES
YES
YES
NO
NO
NO
NO
YES
NO
NO
YES
YES
NO
YES
NO
YES
NO
NO
NO
NO
NO
NO
YES
YES
NO
NO
YES
YES
NO
NO
NO
NO
NO
YES
YES
NO
NO
NO
NO
NO
YES
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
YES
NO
NO
YES
YES
NO
NO
YES
YES
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
YES
YES
YES
YES
YES
NO
YES
YES
YES
NO
NO
YES
NO
YES
NO
YES
NO
NO
NO
YES
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
YES
YES
YES
NO
NO
NO
YES
NO
YES
YES
YES
NO
NO
NO
YES
NO
YES
NO
NO
YES
NO
YES
NO
YES
YES
YES
YES
NO
NO
YES
NO
NO
NO
YES
YES
NO
NO
NO
YES
YES
NO
NO
YES
YES
NO
NO
NO
NO
YES
NO
NO
NO
YES
NO
YES
YES
NO
NO
YES
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
YES
NO
YES
NO
NO
YES
NO
YES
YES
NO
YES
NO
YES
YES
NO
NO
NO
YES
NO
YES
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
NO
NO
YES
YES
YES
NO
YES
NO
NO
NO
YES
YES
YES
NO
YES
NO
NO
YES
NO
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
YES
YES
NO
NO
NO
YES
NO
NO
NO
NO
YES
YES
NO
YES
NO
YES
NO
NO
YES
NO
YES
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
YES
YES
YES
NO
NO
NO
YES
NO
YES
NO
NO
NO
YES
YES
YES
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
YES
YES
NO
NO
YES
NO
NO
YES
YES
NO
YES
NO
NO
YES
NO
YES
YES
YES
NO
YES
NO
NO
YES
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
YES
NO
YES
NO
NO
YES
YES
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
YES
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
YES
YES
NO
YES
YES
NO
NO
NO
YES
YES
YES
NO
YES
NO
YES
YES
NO
NO
NO
YES
NO
YES
NO
NO
YES
NO
NO
YES
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
YES
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
NO
YES
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
YES
YES
YES
YES
NO
NO
YES
YES
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
YES
NO
YES
NO
NO
YES
NO
NO
NO
NO
NO
YES
YES
YES
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
YES
YES
NO
NO
YES
NO
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
YES
YES
YES
YES
NO
NO
YES
NO
NO
YES
YES
YES
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
YES
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
YES
YES
NO
NO
YES
NO
NO
NO
YES
NO
YES
YES
NO
NO
NO
NO
YES
YES
NO
YES
NO
YES
YES
NO
NO
YES
NO
NO
YES
YES
NO
NO
NO
NO
NO
YES
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
YES
YES
NO
NO
NO
NO
NO
YES
YES
YES
NO
NO
NO
NO
NO
NO
YES
NO
YES
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
YES
NO
YES
NO
YES
YES
NO
NO
NO
YES
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
YES
NO
NO
NO
YES
YES
NO
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
YES
YES
NO
YES
NO
NO
YES
YES
YES
NO
YES
NO
YES
NO
YES
NO
NO
YES
NO
YES
NO
NO
YES
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
YES
YES
NO
NO
YES
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
YES
YES
YES
NO
NO
NO
NO
NO
YES
YES
NO
NO
NO
NO
NO
NO
NO
YES
YES
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
NO
YES
YES
NO
YES
NO
NO
YES
YES
NO
YES
NO
NO
YES
NO
NO
YES
NO
YES
NO
NO
YES
NO
NO
YES
YES
YES
NO
NO
YES
YES
NO
YES
YES
YES
YES
NO
NO
YES
NO
NO
YES
NO
YES
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
YES
YES
YES
YES
NO
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
YES
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
YES
YES
NO
YES
NO
YES
YES
NO
NO
NO
NO
NO
NO
NO
YES
YES
YES
YES
YES
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
YES
YES
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
YES
YES
NO
NO
NO
YES
YES
NO
NO
NO
YES
NO
YES
YES
NO
NO
NO
NO
YES
NO
YES
NO
YES
NO
YES
NO
YES
YES
NO
YES
NO
NO
NO
NO
NO
YES
YES
NO
NO
YES
NO
YES
YES
YES
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
YES
NO
NO
NO
NO
NO
NO
NO
NO
YES
YES
NO
NO
YES
YES
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
YES
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
YES
YES
NO
YES
NO
YES
NO
NO
NO
NO
YES
NO
NO
YES
YES
YES
NO
YES
NO
NO
NO
YES
NO
NO
YES
YES
NO
NO
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
YES
YES
NO
YES
NO
NO
NO
NO
YES
NO
YES
NO
NO
YES
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
YES
NO
NO
YES
NO
NO
NO
NO
NO
YES
YES
YES
NO
NO
YES
NO
YES
NO
NO
YES
YES
NO
NO
NO
YES
YES
NO
NO
NO
NO
NO
NO
YES
YES
NO
YES
NO
YES
NO
NO
YES
NO
NO
NO
YES
YES
NO
YES
NO
YES
YES
NO
NO
NO
YES
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
YES
NO
NO
NO
NO
NO
YES
NO
YES
NO
YES
NO
NO
YES
YES
NO
YES
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
YES
NO
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
YES
YES
NO
NO
YES
YES
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
NO
YES
YES
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
NO
YES
YES
NO
YES
NO
YES
NO
NO
YES
YES
NO
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
YES
YES
NO
YES
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
YES
YES
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
YES
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
YES
YES
NO
YES
YES
NO
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
YES
YES
YES
YES
YES
NO
YES
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
YES
NO
YES
NO
NO
YES
YES
NO
YES
YES
NO
NO
YES
NO
NO
NO
NO
NO
YES
YES
NO
YES
YES
NO
NO
NO
NO
NO
NO
NO
YES
YES
YES
NO
NO
NO
YES
NO
YES
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
YES
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
YES
YES
YES
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
NO
YES
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
YES
NO
YES
YES
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
YES
NO
YES
NO
NO
NO
YES
YES
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
YES
NO
NO
NO
NO
YES
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
YES
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
YES
YES
NO
NO
YES
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
NO
YES
YES
NO
NO
YES
NO
NO
NO
NO
NO
YES
YES
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
YES
NO
YES
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
YES
NO
NO
YES
NO
NO
NO
NO
NO
YES
YES
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
YES
YES
NO
NO
YES
NO
YES
NO
NO
YES
YES
YES
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
YES
NO
NO
NO
NO
YES
NO
YES
NO
YES
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
NO
YES
YES
NO
YES
NO
NO
NO
NO
YES
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
YES
YES
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
YES
NO
YES
YES
YES
YES
NO
NO
NO
NO
NO
NO
NO
YES
NO
YES
NO
YES
NO
NO
YES
NO
NO
NO
YES
YES
NO
YES
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
YES
YES
YES
NO
NO
NO
YES
YES
NO
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
YES
NO
YES
NO
YES
NO
YES
YES
NO
NO
NO
NO
NO
YES
YES
NO
NO
NO
YES
YES
YES
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
YES
YES
NO
NO
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
YES
YES
YES
YES
NO
NO
NO
NO
YES
YES
NO
NO
NO
```
:::

:::exercise Minimum spanning tree {medium}
Print the total weight of a minimum spanning tree of an undirected weighted graph, or `IMPOSSIBLE` if the
graph is not connected.

**Input:** `n m` (`1 ≤ n ≤ 10⁵`, `0 ≤ m ≤ 2·10⁵`), then `m` lines `u v w` (`1 ≤ w ≤ 10⁹`, self-loops and
parallel edges allowed).
**Output:** the total weight, or `IMPOSSIBLE`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n, m;
    std::cin >> n >> m;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <numeric>
#include <utility>
#include <vector>

struct Edge {
    int u, v;
    long long w;
};

struct DSU {
    std::vector<int> p, sz;
    explicit DSU(int n) : p(n + 1), sz(n + 1, 1) { std::iota(p.begin(), p.end(), 0); }
    int find(int v) {
        while (p[v] != v) v = p[v] = p[p[v]];
        return v;
    }
    bool unite(int a, int b) {
        a = find(a), b = find(b);
        if (a == b) return false;
        if (sz[a] < sz[b]) std::swap(a, b);
        p[b] = a;
        sz[a] += sz[b];
        return true;
    }
};

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    int n, m;
    std::cin >> n >> m;
    std::vector<Edge> edges(m);
    for (auto& e : edges) std::cin >> e.u >> e.v >> e.w;
    std::sort(edges.begin(), edges.end(), [](const Edge& a, const Edge& b) { return a.w < b.w; });
    DSU dsu(n);
    long long total = 0;
    int used = 0;
    for (const auto& e : edges)
        if (dsu.unite(e.u, e.v)) {
            total += e.w;
            ++used;
        }
    if (used == n - 1) std::cout << total << '\n';
    else std::cout << "IMPOSSIBLE\n";
}
```

```hint
Kruskal: sort by weight, add every edge that joins two different DSU sets. The graph is connected exactly
when you added `n − 1` edges.
```

```hint
The total can reach `(10⁵ − 1) · 10⁹`: use `long long`.
```

```stdin
4 5
1 2 3
2 3 1
3 4 4
4 1 2
1 3 5
```

```expected
6
```

```stdin
4 2
1 2 1
3 4 1
```

```expected hidden
IMPOSSIBLE
```

```stdin
1 1
1 1 7
```

```expected hidden
0
```

```stdin
3 3
1 2 1000000000
2 3 1000000000
1 2 1000000000
```

```expected hidden
2000000000
```

```stdin
4000 5500
1103 55 623809380
1411 517 740510673
1981 3504 655
2903 872 812191973
3250 2895 612
2143 3220 621728103
2972 1444 757511586
258 3634 694989015
306 3054 891902614
657 69 633
3978 3742 117436831
3221 3023 62283000
894 2462 512507765
1202 3648 492487209
226 361 562384875
1123 1593 653308690
3354 989 371062
3550 19 124626177
973 603 631
3889 3635 23606984
3218 2324 54868500
165 2938 373995523
1323 3700 576677931
2738 312 546921758
3334 2193 646651178
1241 203 893435077
1890 3523 74285212
677 40 108669923
3087 3287 986555128
2646 3655 774886902
3603 2097 753019903
2636 1738 913089326
2966 3131 487110305
3846 1111 172637440
3014 3031 803986193
377 2029 875400181
967 301 417761861
40 3288 943357550
2933 441 921
2338 125 726276213
1734 1717 6
98 2178 402447928
1133 385 474855761
1956 855 381568389
3172 3370 532
3951 3561 305677794
2593 352 753105749
1015 2157 349466676
238 3570 160991602
1324 1594 149295473
1666 1089 374567658
1009 643 527900880
2992 2806 505451677
2208 3500 88332147
3348 3169 879548050
3593 2071 960565528
3424 35 567196556
1993 3474 446757998
2701 774 450371508
3058 1736 582705688
1698 3001 65539629
2928 2356 340
1510 3833 552755483
1979 3082 674
2863 1984 741483024
411 3424 107135162
2543 3635 504669128
1113 3017 513652745
2544 1340 567035196
3634 3640 27569494
808 425 309
1528 1807 344511620
799 2112 571057373
3975 883 103571859
2295 1118 983022485
822 1883 869721641
1449 3859 27151658
431 2869 999973982
1080 365 747727458
2181 3710 938
2808 715 283
506 1035 301515813
3150 2181 708525227
604 1867 912638551
3903 1286 864371074
547 3155 277324662
873 3649 206616886
3800 155 360
1910 1594 625573100
81 1411 75308595
2616 3140 234520768
1524 988 50962272
3050 2921 514250548
320 3690 857767566
2513 2763 117786981
1953 2522 35529943
393 1285 471382240
1142 2820 851156874
907 2597 348915604
76 2070 869416885
3095 3005 361888356
2166 3659 876121856
948 3623 373721629
42 1706 657
3685 999 985
3659 1840 841110279
3651 1894 345
1463 2101 251326762
1190 2826 799007287
2731 1793 333420325
2288 2788 672260742
314 3309 954674295
514 2480 404896460
3152 1983 578
1208 3268 968314200
3269 3851 819693366
1712 2563 23369879
1017 759 916101622
2248 3981 248524501
576 3556 219498083
2578 2697 704802447
2329 3558 697648363
3609 2928 485862859
3553 895 349890734
2957 1637 190077737
1287 2539 138661303
3460 1035 612
2525 1122 636562386
3159 3088 67849601
1845 2969 838820108
3909 3455 503351663
867 3237 633073233
2669 1566 227130874
3695 2326 700777394
839 3870 554
1483 3194 654669983
1157 1439 511742426
354 3455 778442289
3044 3473 646155778
2619 852 720435237
642 2906 829
1150 3676 3917857
1669 1564 992743658
911 2878 788800200
1420 2742 244563547
1804 1058 46694500
3683 426 448962194
3242 963 225363820
2558 321 942904024
2208 3237 445
361 944 638659516
2512 3506 585938769
1431 3767 388888148
2740 1531 112237333
3104 872 963029287
3984 113 261886547
2692 219 399892876
1968 1673 54
1579 1603 767
845 2254 163587232
551 737 433
515 1650 244099032
998 1813 205746320
1347 321 589976868
462 87 220953034
456 827 56843571
2145 3516 969230579
1354 3700 538643353
761 1614 806664727
3375 1823 884388987
2944 762 414983115
3762 2425 829993592
973 1161 286785130
1068 2585 449919154
859 2080 48111258
2473 3091 536236821
978 2080 998927693
3847 410 313415056
1311 3239 451056722
1244 367 91671749
1495 1633 298083343
988 3511 519143467
3392 2585 682483903
3779 1148 915700823
487 3360 66399495
3368 3811 840189186
2 1841 178403140
2981 2144 729722384
2828 3613 822208079
764 1881 676102776
3496 643 79662746
2824 1380 244521507
2250 1876 544
1223 2837 830267287
1348 3308 455
2182 2699 583600125
407 2278 271034060
574 3005 319237405
646 2737 298387942
943 2576 693747486
603 1245 504409799
1756 423 250427024
733 626 891544540
32 1561 511
813 638 793883247
2050 3281 676042637
2995 196 591477236
2275 786 884975033
625 324 633265950
422 2700 270547482
3559 1594 547510545
2763 1214 752308860
2748 3793 18757551
3850 676 226274267
2130 3189 780776848
11 795 521591943
1915 3368 614133383
1687 3587 944189106
3607 2152 439970232
3587 1658 482680117
2793 2777 390012075
3458 3042 830598400
2775 526 500437573
509 662 79859810
421 2968 175701683
1904 2069 559
435 604 900436875
2015 1981 908860303
3864 573 136096813
3013 1192 663
3726 1732 461109966
2313 3963 826242181
2312 3182 940681301
1574 1466 750375313
3293 956 380896244
3038 1946 372771143
1739 78 582840602
1258 830 990670046
3336 1818 653556236
2949 2886 262
2522 3190 81
1845 366 495217679
2660 471 897
228 509 51
3952 2438 3175740
2775 198 571
3592 2344 259812577
234 667 889322793
2182 2331 623664575
2431 761 71
553 3447 604658700
160 1606 499804144
2879 3516 894085857
718 2033 719
2941 2565 440
3874 3538 372706834
3365 2694 407941290
1280 3623 494911879
3189 1594 316970654
2880 1455 18529937
797 1787 494
3786 3868 292487245
2954 3374 259924962
152 2400 815054347
512 3652 403
3501 3777 546140734
2715 3075 476070177
2126 1019 164
3542 2282 463559712
3762 3182 850372821
2818 3315 459747848
1195 124 889263951
877 2343 412848598
2065 3102 336
2564 1355 651946205
1398 3769 774242667
1452 2249 31265862
1473 2620 325239579
1462 3380 70138036
3045 3023 227727790
707 3771 331189531
2464 3851 417524097
1246 1236 433401792
1285 3211 345018427
424 686 717460722
1149 3343 724
1549 1521 50023365
1783 2650 223
2686 275 580797886
2851 2934 81935690
87 2142 825099961
622 880 317070386
695 984 984
2792 2876 92340345
2131 3055 872569116
1211 654 208055098
794 972 432
2833 2212 134
3233 1558 174887306
450 3606 27344558
2996 3080 227027165
2829 1494 221158249
3526 2212 583471919
1973 1557 761727679
3977 2841 75162544
1452 790 480
974 3383 987456312
156 3172 703306888
1825 1536 758862634
3117 2380 767
610 1549 147
3438 3962 13
2211 356 667
1378 1013 66481948
2529 3080 313165067
2838 3372 202923868
3570 2163 330755480
1449 2793 36044690
3641 776 362271839
2009 2006 582
1534 3642 728224286
2467 2169 960338194
2288 3861 154
3619 2789 658429220
1849 3266 970121502
179 1341 557918655
836 3828 10412132
2505 2729 951250698
1103 3715 280
1763 914 413663034
206 3147 919387288
2688 1359 418633143
3722 1225 82132041
2728 3857 882
812 3061 387728526
2008 2597 952
3287 2279 519017018
3103 3534 670716074
789 361 983326340
3084 1989 430615712
3012 3948 95873349
3385 1394 164
106 888 280843917
3381 3206 491641084
660 2291 300560472
2783 752 332
3875 3776 992
1138 1438 139099084
2254 889 446637075
2066 887 125058733
2717 1676 496525507
3602 3538 366282879
3401 3888 512503016
1207 819 134719835
74 1360 316
1057 967 719585605
1633 280 902450434
3102 1088 370480497
3310 755 488229876
3906 71 729618474
2974 3225 615940265
3246 1810 7
499 701 86539261
56 2124 543807723
3071 851 344186582
2477 607 653402573
1370 2003 360070730
3245 1722 706
2420 2054 934775888
86 1028 999569447
3874 691 93
298 2483 391
1124 3693 49
1445 3027 198564538
2197 1895 192
2873 2589 505668329
3410 2782 546293523
3103 412 466308126
2122 1041 751732175
3088 23 710
1541 363 875560391
3149 3833 878047024
579 2215 472
3223 3291 175863232
1973 3189 870280444
767 3468 557753296
628 505 345592963
3415 3094 263491644
1396 1620 4555501
3621 1667 420137590
2043 367 910593055
1572 128 146057943
183 2552 42103396
2541 3266 370342019
2212 3674 981967685
714 1806 278
3944 2014 26
498 2690 186493217
620 37 866175909
3162 1607 731973776
2159 370 580930505
62 906 710355174
478 1638 647314565
1363 3020 971058477
2951 1799 263
3734 1133 781252438
807 691 826571741
650 3959 797818468
313 867 22954172
3748 971 296306948
3651 2696 457477716
3203 1478 20047872
2106 2563 193535389
2045 1932 831896077
1774 2951 505
2932 2683 985803866
3356 2199 172
3844 2285 615
3853 3645 631710015
3298 311 46231247
423 2231 270702062
2009 3397 947389880
403 938 280801023
3 3603 509398428
2448 3880 176856020
522 2907 947010501
1189 1671 293433958
2252 128 927672879
935 985 380984517
792 3269 941228351
2443 2386 688354857
2855 2348 502284579
1377 2648 472
971 1563 850938172
3624 3204 234
1912 1840 731081637
1351 2507 760348219
2871 2824 47
2372 3275 418005396
590 645 125586196
3774 1797 942105594
2613 685 91410724
1372 1098 44553787
1909 1608 572262922
649 559 932032174
1701 2291 853519115
1127 321 107556183
2181 838 87862887
1519 3865 971105854
2118 2637 102
2664 1688 416655947
936 3023 403991256
1810 3643 179138468
2655 1391 196
2861 956 109384593
1722 835 489659852
3760 1825 672873530
1374 898 541239632
1492 1501 63611839
1186 1997 289460051
3171 107 986014789
1356 2266 118416683
1487 58 905340697
741 817 5935070
1685 468 761366840
2391 2155 419075984
2784 465 651540761
106 2897 447463763
1461 58 868864841
759 763 497569035
254 1771 281472847
2334 1067 6351958
1269 2461 409931919
1966 3004 407776578
3069 2676 711113907
3117 1538 256799136
2832 475 398948400
2855 3287 862537878
791 3196 330
1201 2130 529352918
3289 2792 248
699 370 82024606
2602 660 11823475
779 1630 198594396
3338 1511 629705011
2780 2910 360638801
2612 1561 248
2706 1576 142
3452 2468 131807110
1004 2810 359685879
598 1053 465547867
2201 2670 419
672 2926 747484131
225 3546 595455127
298 3349 843504291
2491 3715 838837038
3007 589 752903036
427 2327 330710007
113 1116 387099354
45 3223 121751829
2403 2846 956484608
2064 432 743581174
2083 989 121945037
1220 3897 138217545
2968 2152 501448094
684 1276 184
1307 364 763389855
925 1717 78298131
2315 2800 32183864
1575 225 541954918
1577 3968 698922766
142 2104 938078189
2184 3453 841411534
1070 961 995908533
2088 445 279596223
1793 1069 191761231
2924 2136 537826475
2153 3556 110
1108 150 762796793
686 1629 90365474
2758 3320 577301059
216 502 862868861
3363 340 66578333
2056 2019 986516465
358 2927 492742493
2054 1055 775823594
1315 2742 688500112
3354 470 695
1996 2176 55319068
2484 3101 767878827
528 1801 332537938
2910 125 55959943
70 2452 227
2122 387 400
126 2060 342
3031 554 818259685
2466 2669 680646903
1525 2148 638165008
2229 2224 128230076
1822 2904 967220047
141 3512 41328227
1596 597 987375501
1716 1546 527103298
1302 493 677156589
2933 1320 528473941
3125 397 572583437
1469 1860 353833256
442 1571 668
2401 1050 184206732
3642 1133 795247432
1001 3446 565
674 615 360561807
1770 2374 794925007
83 3050 372457246
3273 323 802507615
3257 3164 802461707
3243 1630 90351656
3619 41 190048026
3497 3167 266286228
3459 2757 28879533
3424 3793 412292959
3378 3579 239622264
2201 226 983113929
2621 2672 292823751
1682 612 951435600
1166 2310 459434603
1161 2831 321191443
2013 2552 419285203
105 2632 558080998
3572 1235 853991398
1445 2808 688
3528 3999 882732982
1741 2650 840905294
2379 826 924
1249 2022 997572993
3206 507 39514459
3770 763 176289134
1498 3031 364049137
710 1664 16
1213 1613 681625742
1615 2561 99
1106 1339 616034110
3939 2486 457190667
2526 2783 687209747
1488 3325 157
3825 1280 146901140
2335 2743 526
3169 2924 483168546
1481 3181 593627760
3389 83 572775835
1592 2798 213407210
198 1916 754
3188 3769 467628308
3042 1907 895
1067 3317 714792884
827 1885 122542579
1060 3103 551469871
29 3958 198554505
3400 3908 447225939
3724 2089 887957940
3747 3542 665900561
3817 386 680894181
2455 2036 626680988
2091 1282 998844536
1053 844 801051787
418 3875 895
2217 3162 532783397
2350 1245 632601930
1677 2372 257366261
2002 3533 2
2681 2066 694545130
1720 2057 276918348
1487 2020 964
3079 3481 595581535
1316 3696 741324970
3094 1267 616478795
1038 2099 948129314
1601 2531 884371821
1371 2999 11132900
2666 3924 890082832
454 2735 396176097
3563 217 954
531 1043 897114784
3668 2718 687252891
3296 1619 777492990
150 3779 717010060
3470 2144 726282683
892 3925 717
3570 3018 214616847
1564 763 722617575
3289 2642 726848541
3877 2142 594824026
3932 264 708
562 3795 205024977
1809 1502 239715333
753 443 672972783
3303 3233 949232581
3929 3056 879881067
1515 1604 979
3551 517 363134356
1145 1986 817676331
3731 2782 30523505
483 1616 443368294
3827 189 366049662
979 1829 208
1724 2955 425461068
1111 262 646783319
507 119 788
2493 3113 654515274
1078 738 832585401
3340 3877 74728151
754 1940 34707598
2599 3402 829
3908 762 492
2300 3711 327926729
2618 683 119137140
1234 3299 417131990
3143 1732 484074250
3815 3530 311106555
2988 2067 396243063
1162 11 213
2461 3640 453051533
3384 3988 939
123 508 438169911
1883 1423 215124010
520 2843 509584377
3708 1396 478146172
560 2095 804169131
1094 562 758910775
2242 3194 83
3367 3392 102
1331 2173 30693065
988 1990 302
2190 2270 1
3678 1035 962471643
3717 1149 745391538
3398 1522 291909812
3272 647 430167934
3048 3627 945558814
3397 554 410226050
2123 2869 495501102
2963 2127 341927077
3130 3094 699944293
3145 3351 322318920
934 887 54177290
2057 2978 315139793
2897 2582 165067451
3914 456 265822450
292 1972 980740047
681 3268 209173292
3890 1793 450719578
2708 3627 3531136
3769 826 33482126
1205 2016 180171272
2911 3571 662060550
485 316 204765080
396 1133 516381839
953 384 728042327
2959 1487 919406028
3502 36 123
2699 660 419211918
1064 288 265271029
2020 3088 559453338
817 412 697382181
2713 1028 695885869
941 1464 458240029
2209 1041 484028130
3610 1760 222555037
334 2210 380204801
1775 1882 52958704
3536 3606 502033908
2190 2700 848778314
836 22 840
1932 3556 142113918
406 1265 954025824
2523 2785 196619058
798 1039 471018704
2070 2321 706596927
1891 1510 28379667
640 612 798416417
1969 1420 998983599
147 416 10813130
846 2702 573440763
1267 493 924363499
1030 3948 784259748
612 2281 503961409
2698 442 283762241
1332 1652 255221990
3849 567 464
517 1069 826486609
1565 1502 161574301
3076 3987 616018794
2271 3726 200207857
1952 3091 148254027
2167 2661 176839221
3440 2176 294046598
2998 3630 691674272
629 1081 488789777
3277 2770 111389404
1007 1313 680765231
3982 2920 296140770
1897 3768 91108197
941 416 670102814
3548 3177 408206780
1921 502 74656333
2663 1053 981459230
901 90 653090290
3688 385 676115465
913 2487 41883589
1479 350 944
3845 3318 257613512
3823 9 21989837
1410 3928 194311488
3429 2181 410243515
3805 119 105718159
1789 2002 847217347
2375 682 629591849
1360 2375 633
2080 1732 194873315
2874 320 98020246
2340 3118 191536954
347 2027 974874023
3427 1282 527699715
3986 3730 767233717
2496 3286 158
2063 647 206720548
2056 1082 667
722 690 362835906
2892 2121 601197358
1115 762 723568034
2330 1035 717084396
3756 3239 899453935
1200 2558 481379585
2716 1952 30310121
3931 3293 981781978
275 2718 440915196
3974 2922 431641864
209 2065 504855297
2474 946 188195129
3862 363 496818254
2633 3967 74228971
1047 3216 744580631
2567 442 450717009
1087 1660 960673884
2649 1788 1338091
3535 287 295983636
3738 3153 167458309
3008 2182 864
2006 3569 414168932
3461 177 318016833
104 1901 398018961
382 979 122304899
1885 3143 303343710
1815 2299 725592545
1041 2243 518851067
244 3110 176715722
1700 543 843503920
1484 203 979856038
1289 1767 653699437
639 1778 120474281
3170 3473 236284516
1618 3520 145
2751 1239 710096734
102 1147 712682480
1232 3178 333079964
231 987 757252425
3564 2980 986691268
2694 2124 81304034
3773 1279 332948969
1393 918 610
1838 3181 151968599
3931 675 822300619
2510 2809 441076055
3580 1152 861142638
501 649 468169998
315 415 299912858
3278 628 913122323
1726 632 214167520
626 3906 537728135
1899 1598 599
2040 657 47808543
3286 3300 825555354
1976 146 317031407
3617 114 399880135
303 2144 111826480
3202 1415 350037078
781 3660 682
1713 3212 359
1655 2588 289087822
1948 3013 228839587
408 2236 677154941
3881 1999 925174146
2804 3332 928433338
1864 1321 675409638
2480 1785 146
3750 2969 697744084
9 3028 70400695
1265 879 442948554
2902 3803 304525720
2082 3244 276670836
3537 2594 730785158
634 1115 612
1509 3055 127666640
2977 1135 309578017
1313 3318 453311671
620 345 682
2750 3804 1172937
3925 3507 822573530
3872 3121 88707281
190 1483 482967870
3987 1020 46599245
1758 25 788459129
1231 3345 978464122
1134 2507 650894861
1962 1791 207705333
1514 170 545933061
418 1738 306922780
1399 1660 922778345
3246 1473 441254926
262 2505 199765577
3967 1602 546218817
2476 1319 610983399
2414 1251 176489542
74 2401 740800135
3694 1259 975109630
2657 2723 51445847
3173 2907 274607682
1274 526 574784735
2654 3928 46568402
511 3870 759583364
82 1459 30171951
431 723 410
2425 1738 815636193
2820 755 505197085
826 2136 940695487
2738 197 171120618
2937 174 378769090
69 2609 564034078
855 2770 772722829
3216 3697 128478678
3248 1771 290241222
3323 3060 322596499
816 3251 978
787 3715 210949180
2504 520 983394321
15 1660 624498922
131 2099 568845050
3033 2534 738774017
1007 1587 146643568
987 3044 917015228
3255 2638 119435077
1377 1727 330445596
2588 3378 394576382
2069 2610 159848742
2837 246 252494670
2832 196 549986284
1465 1685 325544505
2019 837 822738995
889 1781 183333841
1622 2928 978480983
1627 690 445
1609 3048 661781952
2889 1725 455804740
1586 426 162474127
2497 1564 502451065
2332 176 539750596
3024 1510 219038201
51 3901 281059928
3956 2357 539367934
3175 2507 296721694
3404 1824 118
205 3245 248518332
3475 189 552580449
3886 3452 580292379
1987 1129 257966763
2490 3591 435239249
3419 402 53543869
1804 2864 687005539
1590 2214 469038880
3561 660 403416674
3249 548 302442404
1418 2757 838074005
2185 2567 82926818
3481 3024 34174764
2419 2894 192963259
3650 3171 639983404
869 1072 932955398
451 3169 76
1454 2073 202699789
6 3238 757667024
99 2222 37307782
2671 203 327808658
3061 2924 138130664
2847 2840 351369977
3136 5 605698664
1422 3973 760569825
3147 3609 730580001
22 3399 241753225
281 2236 734346312
3841 3399 403080964
1998 3847 950048674
1694 1588 916
1264 1899 797809437
1215 2178 823374083
3681 3801 84875270
1665 372 314509706
2364 1034 753283089
1947 132 820669383
1407 301 195261741
1185 163 424831781
893 8 309561527
3099 2938 97
2872 3556 372724924
1045 668 998
1561 2178 58371923
2836 1015 380
1446 98 771256204
2199 2691 17838932
2585 1629 397891704
3333 904 968
265 1106 3
2970 2800 127744080
1460 1695 394289749
618 2946 886984151
458 224 979606027
3888 1695 807442290
2659 2151 981458289
3128 2561 694
3852 2205 378413142
1887 1676 242524538
1862 1261 106550770
482 2519 65417516
161 1251 271528217
3937 1544 283656346
1731 2760 571813515
3927 641 243109100
186 1655 851584856
3640 1793 199449465
3897 2408 111291112
1022 3544 824317215
2310 1384 569822586
1668 1459 837875795
2653 2427 191
3449 1574 842210076
3977 426 58133367
2205 521 383095099
3421 1573 36634456
732 1160 999403784
2774 16 376
858 2857 653386522
782 1306 516035644
1560 3053 931205659
659 3689 779737789
2426 323 376520746
1151 3205 186435948
3578 2861 114
3581 656 122408036
3307 1501 726482433
1758 2867 765477391
353 3031 723308156
342 2807 78144253
1298 1015 353558295
2549 2964 383306096
2794 2012 296784729
3283 750 748143380
856 2407 74290922
823 1889 583905045
2430 404 133
3650 2167 76957182
3738 2762 321217289
3499 85 482477214
1417 3439 868
2059 3682 46511886
3049 3055 684
293 2777 462882039
554 3519 657265316
2837 2766 608
3905 2029 508414977
3042 2348 829168631
1504 1225 318276591
905 254 239883851
1762 124 829669888
1771 1250 133
1188 2354 779326412
3220 3543 956299221
228 1251 633744890
2760 262 304263596
1406 1231 176129884
2601 2921 506985269
335 150 442106780
73 952 452474397
1702 974 669947445
2901 3356 155739849
3 665 853577361
657 3378 111671701
1886 2284 992727656
1752 1866 248367498
1079 676 533069795
1991 2656 98240033
3464 438 402818856
2159 1214 37
3527 352 686037862
133 2933 897513466
782 3103 20057707
3221 1991 713036687
1639 1122 391173902
1333 1104 11425821
1406 3137 990
2693 1025 134627033
1106 2526 958
1990 1822 689883497
782 2925 862
2078 2279 439852415
2869 1287 765013137
1738 1295 638683358
716 3873 253
75 1936 740
488 386 988458129
3644 3757 729024046
144 802 214245887
2834 3820 906
2464 760 218696528
1984 3770 305176476
227 2225 535323775
3437 3005 649237144
200 1692 2
2376 1099 816
1059 703 348444195
671 979 688488403
1330 3248 768347615
3783 3311 435
985 2763 503048285
1616 2731 340
2387 3870 751454883
2208 3217 957
2274 1671 681170872
2634 3467 107257122
2231 1932 436158039
2377 2308 157907258
3395 1588 491298519
3202 1627 851209395
236 2559 832550324
1290 3295 876874667
748 3263 661991701
2871 3770 2388775
740 3749 46565388
796 2620 53381871
3403 479 528604787
3081 1224 575498812
2918 1793 642488074
2087 3966 947664072
3342 3522 403
3383 2611 173799835
3921 1671 800811860
2518 2461 701211202
2795 763 899396387
385 1352 102364491
104 3154 326
1691 7 76926184
2729 2048 517949836
3960 2876 23
3819 1455 346922929
2450 938 215
2251 2354 136233665
3252 2168 410288045
1751 3380 793350348
1422 3940 634075220
897 2550 19799481
1899 3088 55057479
371 416 564108434
582 3803 573934740
510 1478 859809774
2024 3657 261575218
3910 3644 638321158
209 3660 438436200
1243 1190 435865846
214 1886 615873280
1710 2226 201
806 2741 132
2036 2284 926074728
810 1883 958054725
524 2098 519125517
3763 1131 34398187
607 321 620888748
2845 2135 852199457
3646 1265 785981365
1837 1133 132
20 3240 811459374
1417 199 234187204
3397 1037 573204068
819 3722 172019466
1314 1821 188661398
3955 830 315615144
2722 3216 594342003
2478 1465 2050259
3917 3623 726397462
943 3634 274041702
1322 3053 526668984
1084 235 613970973
1164 1876 379
1456 3077 951526736
2413 2763 466143086
34 1558 954902508
2198 1068 707041273
3892 3189 847110888
2839 2700 490128299
890 2833 235556114
1490 554 134647387
519 186 867121204
1449 794 300
1720 2732 741
3097 1630 602524323
1255 1566 414207727
122 1067 169
145 3260 487535361
2104 2871 854756088
2953 364 833854080
448 828 369455535
2375 3572 587207468
1174 737 356246499
353 2868 587014935
790 2077 733187590
3491 3770 907621925
1545 570 618130191
3737 326 396165811
1428 1053 258125050
917 1688 451676757
850 312 963091176
1671 3760 992625784
2820 2081 975008590
794 1422 488423437
1623 3749 182600985
1967 1697 182411194
1368 410 639436002
2868 1707 148843441
1282 2101 312466174
1866 3004 142
2278 320 756231227
1429 1894 680007033
833 3211 748975618
1880 2769 272
3648 2862 6813754
1672 2396 136610994
3511 1898 430344670
3667 3504 974485133
2895 2816 972834598
2189 221 141155838
18 2144 194511923
947 3291 113692251
1471 2429 539468914
554 2261 198
2165 2500 175655402
756 2242 208184952
818 141 334622789
1384 1039 605880760
3675 3484 121937118
442 838 940687159
3991 2332 9
3396 1536 613285526
1803 1006 314625290
3138 1228 388402805
1177 3346 166667667
3433 3890 120996783
3479 3769 626581654
900 3558 596100635
1231 3430 885
2582 3177 434840474
2458 1498 478317825
3866 2020 276771349
3623 2098 542698142
1511 422 214921688
365 3091 992046153
1941 331 185924048
2384 1923 885368621
1806 316 549595253
2964 3104 978130036
500 3054 189034381
384 1214 190253616
3108 2133 471529827
2770 1092 676194744
2507 1013 642942587
3093 2665 690455933
2476 1769 420906410
3041 2760 691254601
441 3434 717450777
3328 3876 387669993
412 455 304619472
3578 455 555487923
1610 1024 865766542
2899 3606 288881288
2313 2229 945
3733 2592 407613246
3714 110 309
913 2243 878687337
1800 2975 945492153
1295 2098 861029620
2179 2363 191550700
899 1903 861657180
2821 749 915278799
3842 3364 411492089
847 1321 184
224 3549 756109513
2397 2 420
2389 2812 224813027
475 1353 360985530
3006 3113 156729414
1920 1423 670422751
1668 2137 26
1840 1512 729429679
3097 1063 426707980
3122 3017 493868680
2073 2597 530246165
1680 2498 314059586
1365 1941 278367410
466 2271 707
364 1981 799456865
980 1505 625503424
1105 2503 587
2753 1902 397798075
1545 2988 365
2517 1211 173814698
70 1091 832980326
3660 1253 361
434 1234 401
3624 1833 538150353
2846 365 631209849
2333 1467 526559968
3467 2098 547413433
561 1620 302859697
1718 2055 659864632
508 2003 262135950
211 3562 216816979
3810 425 366716237
1810 114 874204036
496 1603 564605667
2407 2418 264651623
3791 827 19069710
2327 2098 763949682
2577 1609 300171574
708 2546 561106948
1380 3346 864754998
2264 3187 572
493 1935 150992850
1412 170 760835464
2210 1885 728248198
1434 1590 454373253
3311 3630 823175774
3395 991 192079945
268 3269 386966900
918 372 808728629
417 2519 901097092
1167 3591 310003974
3078 508 964482324
2366 756 611965000
2921 3185 581603784
3710 3558 745514404
1688 3164 857964583
120 3761 907349044
2811 1501 435988228
310 1406 532698978
2170 3189 144974251
1002 3803 273631355
3057 2544 404015644
3116 2071 808631490
1113 3749 58448784
249 1272 324790886
772 715 180268917
1957 1135 589631974
362 2534 453289659
2515 2700 786513602
1661 2593 796268712
387 1953 469524870
2732 748 847946197
1745 534 510399874
2095 3990 687919445
3035 615 449744914
2551 1462 194780719
2755 1030 275463893
3506 3356 560398188
3566 1135 523680556
691 1563 638549614
2772 152 656462608
659 578 286
3716 3833 432627669
217 1423 758000022
2186 1744 229662143
192 424 483023705
778 1760 476797801
3820 2429 406002470
3039 1173 216957236
3671 327 169755745
2984 3697 863539701
1505 3221 908
1094 3110 746936793
2175 3397 256742132
1 446 23829563
3195 2162 764958935
2734 1110 659968305
1616 2306 177942716
2516 1148 355620057
658 608 970223977
1706 1256 233287599
2424 1788 543411675
1693 2601 868532329
1890 3497 677
3213 196 25
2240 3260 876
2943 1386 617717410
2859 2341 572947290
609 667 140306994
2723 916 375875318
1135 2136 555548179
2535 3030 280
3799 1322 908853198
3953 2936 182022201
3470 73 576661491
625 963 9646635
1536 3834 866085944
1986 802 101734142
1296 1478 624258900
491 2580 445204710
116 1340 236
3518 1527 411212136
3276 2546 879010765
2138 135 563026835
775 573 733089047
3015 1583 614282998
2498 262 587663852
188 327 30644436
261 1886 421769398
3177 844 798163900
58 722 396372001
2990 1873 991440601
738 1346 141870243
2965 3332 330514187
2857 921 984628714
426 2838 263993347
3713 3752 167266336
2291 3364 735
3128 319 768362890
2345 1891 631060061
3107 852 492076779
2021 2133 253445083
3678 2688 226
3215 3318 443480959
3945 2307 323
3951 3521 493274321
871 3019 842365544
3494 3382 219877098
1607 3501 105135117
391 2314 241228556
3813 1067 335456825
3898 1979 268971412
2986 2960 987496944
2660 1558 903001452
2827 2631 661174083
3344 3911 242859186
802 1157 354
2058 1975 165768377
1136 3818 11
2667 3209 919488652
1073 2174 821194821
1881 2020 428526503
3051 1410 438568566
596 564 328513260
1537 563 813527011
1181 3873 995257058
451 2012 205630101
2770 2579 507885172
2806 132 775728586
3304 2061 7526071
293 2924 807837629
3478 3280 255461706
2415 2609 361
484 3662 702310786
632 599 155469167
1632 2696 345732843
828 2700 722652656
229 1251 691701318
2496 1660 340342875
1271 1002 89913817
3252 2036 230
2883 3341 373662297
3318 2284 196044316
1116 2307 885321452
1503 1498 927652834
1505 649 852455972
3589 3187 15347937
445 55 914180843
376 2013 343863181
676 3827 545070268
2445 1152 387887060
2426 1697 245
1166 3142 951279862
2264 1028 700
1501 3503 701028883
3967 2344 64968469
2359 1080 885949722
139 597 456635397
3893 598 515792665
1536 2220 627
1421 2386 305593266
3377 1645 518292671
1019 735 814723517
3185 1104 824960682
2243 2480 409154758
3323 1470 249768897
3075 2777 943798061
2624 660 931270359
3290 958 998365099
80 189 438434356
1817 2313 606374753
1866 607 177799493
3536 3162 191434710
76 1387 112598558
312 1200 830186283
2658 640 595563384
3144 3457 970560105
460 101 274150503
2075 796 717480962
3661 1235 285361940
3337 3867 311734925
1638 1425 525922890
3837 3227 639732335
1427 1993 572817774
1719 1151 752214865
2482 3340 574139634
1861 2534 90222924
1926 2142 568018448
613 3088 711491018
727 3214 62222370
390 1728 180390320
3784 2051 900630036
167 1615 424858584
2756 3452 730165452
548 1697 815922590
1811 635 269005085
1425 2795 234505554
2259 1820 847926562
954 1125 893
3117 3095 419321950
2369 3835 730059575
1776 3101 88068658
2733 1343 5394008
844 3942 66
1379 1940 308497888
3382 3237 14015945
3288 2408 362409296
3199 137 233683895
2340 3291 427594036
2454 3077 371924792
2772 576 533
136 2054 53417040
3793 3063 45810243
75 2212 395
3482 1337 912434247
477 1010 782761482
1448 2956 410
3358 1498 374508017
3803 1057 287
3547 1885 515852190
378 2281 264810115
1449 2267 547005246
3129 2490 591297404
1443 1434 939838406
2462 3161 926980610
3154 549 562682150
2151 1030 56122412
1838 568 384989888
3530 1671 752
3291 3266 507698876
2341 1286 87700315
762 1084 425620546
1200 513 520
704 446 651705850
2645 3569 598816613
1860 2106 9444426
2841 2682 811616372
2362 1239 456837339
1929 1864 676159087
573 514 540512359
1387 850 528647066
3508 3305 168049211
1310 2877 499200631
3562 3074 217806238
2570 3351 301800040
267 2507 705149580
1882 2301 956877175
57 1253 933
1306 453 394388664
3778 762 417273452
2384 3259 174645352
3499 3676 727709585
1390 1727 159546563
3654 2277 674418330
897 334 933
1101 1441 362
927 2587 510223583
2436 2735 551193254
2305 2193 156311839
1786 1473 679070923
3468 1292 20526349
1005 858 983
963 3094 29454926
1194 2330 752304226
2323 2968 321
3232 353 918955985
1714 1339 513959334
485 95 890749737
1979 1381 295606549
880 3545 963
161 3685 899
3236 979 43608532
1660 543 473673894
3276 2149 805479140
651 3018 176656839
467 1053 413
3653 2045 437510067
1784 39 408169256
1173 1646 624949410
665 2462 6624985
3625 1879 404055833
289 67 392748128
1124 2715 48300905
2150 2782 286000483
2174 2799 727
3270 1969 344526146
1684 3759 616083509
3330 1172 333733638
3016 128 504418251
1367 1170 216058964
174 2999 549399371
3876 1731 304136602
3725 2318 475501997
3739 3484 897248518
800 3846 907800857
2817 901 25973819
2834 1702 479768799
2575 2370 979
1046 644 862724226
2174 316 103192203
2787 341 860902617
904 72 21007735
3839 3852 552724957
551 3615 421419446
2178 1029 841491425
926 2672 866160268
1777 3493 257907866
3123 3399 641
2306 671 233467594
1029 1111 104550049
3906 1554 911750902
3973 3499 512322596
3900 3037 890019414
577 847 217225233
1063 3061 742509877
473 3771 705417472
2959 269 901849900
1823 3476 199043849
920 322 238641756
2528 3291 972757195
939 1916 214569341
3991 2243 107113611
2285 3226 588267212
96 3255 869349360
3645 2764 93
702 1867 983768162
995 516 560308483
1892 64 670926800
2496 2533 834609588
688 1362 213249487
3598 572 564416242
1653 2461 335
3920 1324 517998190
2907 1362 537697738
3302 3609 288972210
724 1233 271
594 2490 637276214
840 246 718893520
3971 2231 732640392
1512 182 882720591
357 806 961612109
3366 2335 32783706
3992 1530 305847673
1855 242 779093485
2289 2840 165366597
1388 3430 557
383 256 496517508
1765 3803 407812953
2077 743 317833813
3174 2002 796959378
1766 26 486159880
489 2924 219641125
1968 3018 490522824
2022 3638 582270981
2982 2637 617
806 1315 76865977
2922 3357 996
1414 101 172169022
2884 1650 815
1641 1525 233789318
2010 7 427667200
2457 3623 570836808
2790 2324 200332111
3022 1024 209029211
1554 497 829
240 1589 876229495
388 1087 432145144
2745 321 778419602
1052 1120 947316508
816 3816 585792655
1472 3218 501047276
1068 184 536
3150 1765 401666541
3963 3556 287422607
1692 3988 669039738
3484 235 352
1611 237 611816557
788 1636 817085453
1878 1646 288
158 3603 920256414
1385 3754 277
1392 2281 616534206
218 2067 661510057
1722 2994 311380232
2923 1024 732919700
3767 1751 435797738
1027 3492 541
3560 199 928158485
872 1573 878
2247 1679 185015976
178 308 871206741
2864 366 201120676
2809 2643 511
757 1529 67860174
749 1069 340701026
3238 2890 634849869
2614 1956 371360563
1027 3003 47142309
2101 3605 227219127
269 2879 379902903
599 1981 650378852
3487 649 991401631
1087 584 286344414
263 438 375135748
79 1147 65211443
1011 1282 125035349
605 3304 319662878
860 67 591073303
680 2937 559044832
3782 2122 614495578
2587 3048 211477456
44 3080 531248500
3324 1210 929384568
1209 3623 283053398
2223 2915 784463840
3605 2204 849329092
453 2113 912639867
1671 2802 934801418
596 505 833636313
3180 1868 643193143
1896 3088 778238277
3980 2370 112550119
3541 3599 317356001
2620 201 458911476
1140 2669 682089424
2035 2878 184839279
2741 139 865
1424 3916 454537561
3787 3896 300041975
3829 226 414930024
2135 3485 182531962
703 1795 486912880
968 37 206017786
1204 2757 176675656
2330 3639 795504365
3376 1926 73622273
2967 3113 524740534
1898 957 535803287
610 3626 425861508
1158 918 49814448
19 1718 948862031
257 285 62689529
2324 644 738116560
2404 2632 666933693
3514 554 918906538
2318 3499 353020897
991 3670 495305370
3098 399 571045295
1856 588 238288002
3196 1313 782844543
1025 541 904764498
1091 1868 483838577
777 816 473688724
1900 362 797
2740 1706 81279062
1031 1372 713025936
1327 3833 200418412
2323 897 417743544
1585 2259 680050804
1593 1821 580406822
3253 3712 213875770
3083 2869 8534668
2679 3023 836166556
160 2586 159903114
2812 3700 161138470
3018 1766 215724889
1197 3516 333164775
1120 1950 714425282
1112 189 989730616
870 3967 981621648
695 1467 79461263
359 850 210435947
3361 1473 708584438
186 2330 838196429
1309 2763 191894779
3112 2621 699076353
714 1260 531570093
709 111 571153610
2115 2840 523
1348 687 75269830
280 2304 691787600
3349 1885 163581870
1663 1885 257125943
3282 2152 77885109
3844 947 119153273
1962 3820 881
1131 106 333166031
1816 3585 242679165
922 2040 679416343
2116 137 483799460
3950 3985 908397231
1236 864 57825881
1836 67 285582417
489 3379 964
3308 1149 43
2694 2427 616127563
1462 667 251
1381 1995 886688808
2574 1557 382025309
1257 1069 238605535
21 1692 290566158
967 568 766418451
3974 1934 148
1857 1852 981360928
1095 988 420
3604 3872 623482224
728 3581 51888949
2186 1033 210
3408 254 412250868
32 1620 361180088
3594 3462 476392464
2203 2535 805888652
2469 3677 147413642
331 2881 535184051
2427 3501 653271527
3549 2749 134521670
2214 1771 978274110
2157 2418 515162889
3943 2474 854081080
1983 1660 337963751
1735 2106 558130561
644 1239 283060820
1624 3713 593459395
2137 2664 912
3926 2080 132450045
3127 1483 806782024
170 1821 523741700
3751 3873 238792852
3214 3448 624585376
1496 1069 818336586
536 3089 416023998
3312 836 254105690
449 3445 659934243
121 1691 896004743
1362 3779 689923950
1955 2040 570548666
3228 3175 939333555
2769 3441 830684111
700 2468 278858254
2376 2483 311274600
3308 719 35984793
1084 3300 288365579
2291 2763 879598994
1335 622 977572435
647 3035 916
970 3906 379634871
3486 2973 854218486
1425 2111 662910385
3224 3980 704
2467 1458 691885657
961 3071 866412970
3072 921 586872630
2783 271 145370996
3699 1455 464671532
744 426 80535341
3036 2798 247049381
923 2750 437210614
3626 3816 328748562
1318 1277 882217196
3696 1546 519
1199 1510 465961175
1051 1681 264429725
1631 2433 948989774
2487 580 714494139
490 682 789975277
1551 3996 30744414
466 1627 910432120
3607 71 200659021
3213 1523 178624456
2650 3947 115608592
3854 3293 320
425 905 275999978
1439 2676 179153640
2761 1106 366071684
860 1317 350743171
1002 3962 53
1408 980 627201920
2834 1159 246322156
1179 1098 974547228
540 3583 584175267
2470 114 723956889
2969 3025 427352476
1010 3028 607121010
2317 354 632648076
3124 735 28586606
1634 3179 64787472
2552 2825 984298780
1637 2318 625309175
1605 3417 489558860
1893 956 133882140
690 1239 592253803
1696 935 941
2195 3364 519495397
2973 2428 62533759
1488 1485 283321470
3488 3338 618518595
3196 1018 545554987
1699 2795 624779759
1861 3875 241122449
1089 422 881791681
2032 1650 218182447
892 2127 910766122
2471 2304 447915269
1755 1596 920461098
587 3771 489338535
204 1236 278303962
2450 997 22664209
2000 322 584601812
710 3629 680970691
2528 3680 45447483
1085 2318 236161766
3835 949 854933706
3219 1617 240593235
77 2339 382
2865 2051 534877418
3304 125 977932087
115 190 745966605
1674 1789 180110995
1905 3129 203
945 2225 950832898
914 2281 936826814
2644 2881 942514423
3679 813 534459318
2816 3189 242801369
2637 1457 722681267
3110 1746 190755092
210 1241 918932707
3070 2877 795306339
410 352 556185686
2004 3889 50383606
963 944 599313230
3339 1308 382107833
569 3040 372736219
1478 1732 649877588
2265 1366 321178854
1216 3667 22261131
1375 344 138101877
2907 668 557524047
1805 1527 112378740
3809 274 851066451
2951 3003 778887282
2236 2386 59774156
3500 967 932080354
1238 2376 330433162
2339 2593 234351342
735 2325 189268097
3384 2498 523622932
3265 3185 536843101
3865 707 822654268
3075 2421 233
3741 483 847353353
1594 3556 797251070
326 3801 407665931
896 2259 771191579
1851 2685 723102707
3065 3467 969373339
2545 2734 64089776
3442 1016 1638588
1857 2314 805
2356 3966 641750682
10 692 234010638
46 888 720816937
3362 1899 643399368
3133 2556 738328655
162 2307 222511877
202 130 306385041
317 3123 848702908
2199 3228 260178966
2807 2165 504750186
1155 247 291510634
3942 3115 854
1539 1171 453734186
1136 910 385
1781 2836 679400558
2744 3142 939
2233 3831 156622347
1477 203 332823122
264 3514 124243843
2589 589 614120571
1613 2409 751775170
1667 2386 372314689
3085 1284 97
457 1626 954
3067 1015 435593429
3387 120 40238767
398 1999 172268711
588 2779 922135999
1595 2106 745950007
3984 732 886004920
3122 3518 743120622
1453 715 623457603
417 2175 33
3027 319 662132977
1033 2340 286226750
2303 3913 771013008
3544 3169 556598806
1040 1414 773435324
2608 308 20669780
3532 101 464773678
119 2742 715723249
3628 2136 511352254
2371 1082 759736942
2037 1969 562560220
84 1857 189609837
2545 3540 342578223
3700 3003 150417124
1551 2816 78270028
3822 891 992497697
1865 1860 52818226
972 3648 5283810
3573 1792 562035510
952 3455 944137901
1326 2652 966
245 3288 150082449
3759 3426 343805795
1101 1308 775983684
2556 2934 828882458
3869 823 616190325
63 2574 418898749
3744 1126 654
2458 709 463
3996 73 640702379
2126 1057 448012412
1334 3349 273607743
2231 958 909
3455 3276 165923791
3882 287 245695461
1728 2121 195408603
2560 3312 478280465
2852 179 839
1654 2610 206447255
3924 116 259598677
3307 3690 606
2696 3245 951568624
2920 1137 279553104
8 3833 277908499
3588 838 235246771
1045 1178 21608116
1178 873 395903921
3807 3544 478483366
3421 3302 382
867 1283 455
2144 945 797717527
1001 3605 969021847
1474 3877 352845276
1163 3362 415064694
2321 669 697956055
1215 3669 220128420
3190 2801 472817987
3618 1496 954362626
2310 717 342
3495 1013 400047517
1441 2355 86914142
1934 3803 544894208
3425 2196 340390419
3561 1875 877
997 2011 480161710
3552 978 435061207
1977 888 946274578
3999 2071 405995530
559 1660 730448074
3826 2088 301118878
3054 2936 193444545
3806 3654 974
537 126 812135988
3627 3479 806531412
3192 271 958737290
437 1265 829492124
1521 3457 574413513
1489 1040 473444554
233 1255 749593607
865 1917 615324748
3632 3780 691364683
533 616 276572890
3386 2531 12204024
3701 3899 967736694
1464 52 501154113
2060 693 892
1908 3612 505637840
2211 1996 727
3371 3383 474276641
413 2893 329235919
2993 3608 456824041
3233 2468 294561712
351 1252 444790586
486 3958 741
114 2812 812734435
472 926 91710684
3445 3105 672233835
2894 2270 736336779
2566 766 443311178
3961 1424 124683727
2747 1315 338731295
1497 382 27552557
2298 3488 175879305
1898 1528 162092373
1476 1260 752899796
916 47 970
1036 2809 403769058
3375 1208 24
2700 3848 221
1905 1851 431610403
544 2810 8342673
1378 190 703399976
1832 22 9993096
724 1695 928074615
1612 3765 729910243
2964 452 227870889
135 3975 317762629
2577 314 206760771
2379 42 427534166
652 1104 422418118
2044 656 336450087
2115 2119 337608418
2529 2898 650508940
2588 2759 426
2885 424 246
3183 763 55413229
159 2873 620
1978 3573 98539178
1629 1793 700373047
3703 1301 595764000
259 2208 900402996
2232 1843 533019119
842 2597 52514059
2064 1706 113758846
1358 2932 310
1588 694 168666944
2364 3840 409945171
3289 3990 910
3355 3786 294378622
319 159 566752843
136 2121 968290492
3342 3886 391621130
1272 3375 341
411 14 518
3522 3261 829346098
2230 3495 566984085
473 1481 400862973
1505 3043 128741249
908 2877 993980487
3698 2361 908734190
1044 2926 639385736
1008 1483 701583402
2250 1431 810554581
1602 1068 857804871
697 1314 562006666
17 2568 926750262
1410 648 995327744
3676 2999 756285302
2460 3317 587917508
1563 3359 652303577
3081 1116 894551318
1791 694 715765591
3013 1925 436
2665 3138 477894659
2299 1458 921249193
3326 3623 983177556
2415 2674 39
1083 2697 614695253
13 2438 931331624
323 2611 841760175
1964 3416 31961370
2162 1018 712697058
987 281 919
1142 1729 680585042
2702 3167 392222822
3868 2353 934
3417 554 494866586
2852 1739 270152786
296 2165 417460513
1227 507 943812557
682 261 568965867
2776 1063 309
730 3437 780451080
2052 3671 814758984
2260 960 430631806
1218 3043 514616702
1279 2444 969146064
2076 3130 66259607
125 2458 903
3231 1291 268515757
1717 2605 801
3719 3802 452279241
2727 445 544076508
3590 3211 785444950
3579 1485 330907102
3998 3164 379303538
1340 571 973542356
2521 1048 298
344 468 302918559
2833 36 422277416
982 3315 987804266
87 336 253
1118 2497 184512047
3765 2152 181912953
2038 3665 441003200
2281 2188 306
2145 2842 211
1814 71 929834274
2593 897 951
1779 979 190914039
1520 3948 559733443
3109 935 10625733
362 1323 255940298
2767 3486 910888220
2961 826 310824149
3663 3890 535335242
3743 446 116538263
2792 3164 295019202
2949 2194 851983475
1299 1352 717622267
1593 3056 581579606
2134 678 761099762
3673 3551 110464102
2814 3858 633861064
2082 3666 424253701
3298 371 235334284
2495 1660 89070592
338 1451 701
3848 2751 72474667
2188 1320 757713060
1617 2708 416489885
2428 869 144672964
1942 764 866868986
368 1327 318
1923 3958 244845608
2447 1916 182896985
999 2789 847
155 3295 95911566
1035 3541 412
2573 267 699350420
1681 1782 8344081
712 1712 374625487
149 74 448772335
3084 1851 990057720
621 660 169417453
1588 1596 968525387
3507 448 186353098
444 3244 76491674
2990 90 859396154
1676 1069 826528340
2678 2798 264474751
1391 1515 461
3432 2869 840083346
1569 3795 498286726
2540 2925 477760652
2962 3758 64366605
2227 1688 308
1117 1199 227080531
932 1755 753
2098 1808 586090468
166 1801 732610004
1869 2722 456621777
1105 2932 758664456
3139 199 773343531
994 1506 722
1642 2934 787386857
197 2378 224064742
2149 1461 386826822
3870 361 308617663
542 3445 347084688
1042 152 904605642
3904 970 863404933
2116 932 586784457
3333 1659 507833342
2097 3293 260126090
1477 2340 214076053
2850 358 879374349
2200 1502 252963509
2712 1398 948234533
3567 640 170030048
1321 1701 732233813
2532 1676 526749317
1556 2498 158108273
3789 116 437342748
1818 2718 105037144
2342 1392 744500375
2227 29 686987052
3808 294 828029270
372 1557 776669731
1842 3999 423625665
3576 3350 6043668
3017 245 646370995
806 2697 621301939
3123 3720 439
3179 2972 624855228
3489 416 56470739
140 1869 552447020
1653 219 919851187
2276 2348 427251691
1749 2611 543515178
2565 2717 774076968
2512 3009 755
2502 3669 291559756
2227 582 123
2796 3491 922917256
2555 787 917543832
2536 3409 655377028
3666 3942 453
986 1781 61417427
2808 2052 313739497
1853 3008 504044143
2155 3053 109
3443 1103 976031529
2078 643 571609725
3792 218 703
2172 3501 887443957
3942 1157 17901039
1690 2305 500239731
41 2122 595274225
2192 167 581425846
552 1063 481893451
216 128 504
3155 3167 396601476
71 1455 120474539
3530 855 104050936
3898 528 584139861
2547 1618 961569889
1229 3328 849172628
3583 1100 749513775
3325 691 335
3796 3668 517189501
2504 1573 191971687
1164 857 355115615
804 2407 78286124
3695 589 27290354
1772 3053 870890557
1996 3189 881630312
1134 2475 399508706
2305 2114 362
2581 1601 769267893
2336 3733 674168513
1831 945 390947274
2638 2286 417319984
126 1791 517032633
2423 991 558490002
3392 66 39920258
742 744 244862076
1014 3420 202137776
1771 2862 723193881
177 931 749
2112 3512 984748585
417 2635 919
1352 1043 977824348
3720 2214 164665785
2114 1891 414040540
2737 2304 391687293
1037 149 847578039
2111 628 909064068
2825 3960 325
3760 574 3
3210 3274 727752479
486 259 284321005
3372 1315 931107639
1972 413 97957127
3703 3144 831
3836 1748 35430201
3611 1784 149034557
447 1402 955233033
3847 3049 725950828
713 3911 918773250
887 3621 283
3565 2934 246
2194 1771 951890640
229 2778 250426546
2947 3643 752147822
1109 826 172604458
1618 2092 922940668
1332 330 30
1469 1107 22390734
151 597 439520523
3691 2835 555440838
2835 3025 110312749
3008 824 593022279
960 2651 750421650
2138 3328 143443430
3524 2308 338846999
3729 1842 655717222
243 3764 484450722
3887 2574 334945202
3171 1518 503
1669 1111 477206648
2637 3009 289539809
1992 594 147628524
294 541 495634319
1261 2228 44066475
3156 3830 711978648
3951 3591 198
3370 1644 903546308
2804 2303 661
647 2453 421
124 1926 336616850
3360 2610 805674950
2915 3189 776804157
2154 559 628553743
1243 2811 592310670
783 3834 204770735
549 2312 835645109
356 2127 715
1679 2763 584674132
2576 1886 471225955
1056 1190 731330672
3315 2327 75352817
3172 635 747127516
1248 2812 462975657
112 698 544751894
1107 3770 993476297
518 1210 613846045
1608 3831 248214867
2102 2106 926005233
1187 2648 191446344
1932 522 848215882
2822 537 742865778
1411 3533 911787072
1302 1857 864443386
536 471 808
419 3189 802457073
3918 3083 839509146
1554 2690 38952680
591 798 373449817
1938 2487 269458730
1897 3128 128608773
687 3858 227564131
3362 3221 725
1500 1705 816373321
283 3351 907633272
1377 3714 533
1813 1799 540928439
1165 2563 357710949
2764 1567 149381627
3611 3013 668990386
852 3491 989706582
138 1779 31712878
719 2595 885789094
1775 2503 828
3919 1354 742
3314 3699 159
544 2389 249266862
380 2048 877350889
1747 3725 85360089
1742 1268 406866791
3185 3159 797959713
3639 577 704094642
2204 3135 42607908
2919 3377 634604152
1793 287 865786627
495 3548 199596886
1516 1387 639697001
1869 2321 617668745
3294 304 387866091
2831 739 509537873
1381 2212 145
3422 2727 398821045
2016 2390 618371279
1076 984 688092070
881 3738 320782666
159 3716 343946089
2987 125 990757033
785 35 3648178
683 3123 32378938
2368 3336 21327583
3406 1276 217001996
66 3352 844420102
1212 2921 932304981
2410 2012 754691799
975 3414 115252998
148 402 327294962
1916 1353 761099059
2339 1663 989090119
1211 3474 631476324
1982 660 599452001
1902 3514 767958435
31 2211 629672980
3371 2874 858
420 2444 397737960
3613 1916 443500615
2358 873 435393950
964 92 127062623
3801 116 922681394
2809 2277 381092272
3696 2416 287552293
983 731 781
2710 2416 417979120
3657 244 585
1655 1295 659447369
1502 3356 860265569
3732 2565 769354315
1600 1265 684766549
2673 2138 817605438
3806 3665 405389297
696 2374 288
1946 2436 128959988
3775 1193 154402382
2424 1367 272164121
2446 2040 940622216
2861 2205 71380796
1533 325 701608414
1383 1913 734680614
3966 2698 754024989
74 1612 163577607
1648 3074 251436248
3351 3266 823350125
3288 3019 858
944 1620 170565471
3831 2171 238011271
3739 1216 787
3341 771 773674494
54 1470 363
3629 3949 232466556
3858 2155 494
2691 3740 118782103
60 2705 590256935
3840 3359 701003483
366 2073 917508303
172 866 343516691
1291 2329 71629212
950 3253 294869447
428 2318 562
662 3454 206355467
2342 1470 282139418
2061 411 916627263
3988 1319 664941086
2590 673 43969953
1224 922 494
3764 3314 597835725
157 694 789377284
799 3974 24
3047 2043 320721692
551 2684 327
1467 2789 922402449
1587 753 940874318
3664 2622 9272397
3557 3806 138732344
3267 583 555117824
3645 1607 836936501
532 2934 743534549
3096 2993 550620193
1544 3709 98123362
1974 2596 933
1707 886 719
132 2795 787418071
3101 1608 520512323
3556 1886 50677315
3685 3431 113538472
1394 1438 193563040
1638 1751 221049187
2368 243 929
3299 984 350528800
2827 624 283033812
658 148 986
1362 2483 125487610
1619 1141 938123858
2656 2639 472708225
3929 2118 461033791
566 3791 17077656
2523 1867 502733611
1513 3798 50860062
899 635 911
2334 1618 701
3723 3221 120982979
2610 3240 118995824
1998 1935 208667532
1748 2443 895549114
3992 2609 309335326
2509 2960 826058326
2630 3759 638046428
890 2237 45281043
1210 555 347850167
1942 3359 383809863
3210 3116 758298276
663 2367 719791645
3032 233 883266845
3091 2512 485
2343 2170 545
3295 3847 685233513
3463 3331 941465271
2853 2578 144937743
3967 273 990951142
3359 2597 750260891
1391 3208 394331919
75 2997 400402796
2540 2967 292665329
843 3495 575308284
3527 3940 254
3600 3630 198272813
2489 3546 465942371
837 3880 358304090
168 361 25248108
3885 903 856328864
685 2578 623036515
2875 3328 302268528
1093 1533 276301266
420 691 142064947
874 3742 424959123
3332 2671 371436639
2396 3984 843
2161 2541 792796936
1048 3113 537269700
844 1510 747378356
526 2568 386335503
3314 2603 119813981
3178 2592 18395810
1224 3318 30727337
3350 521 327303395
2749 3761 473953670
1114 589 875462935
2803 2480 422171602
2683 2291 200359682
1901 1608 870814941
2352 1562 398
2765 3257 221572771
3378 2480 255049205
1876 2622 322915432
2001 1876 983042436
568 1751 324540605
1889 2724 818620237
2887 3356 494255781
1558 3516 592387866
3800 1589 456292837
734 612 550952859
1317 2108 458820503
2157 3407 241879465
3466 2248 883923289
2397 3320 689838401
1198 3669 489041797
1867 1199 146563260
634 3593 703255035
2928 3473 998539849
2151 1860 916048267
3393 759 9890725
1556 3925 653
737 2036 181235227
61 2870 499151564
815 2416 225778927
3707 366 99485996
350 2589 171894638
2437 1080 75256281
2371 1136 992261737
3009 189 529549575
446 1507 800994654
921 1069 36697632
1508 3655 770162654
3660 969 569401079
415 1017 347999275
1146 3466 933670957
2676 879 986606680
3927 2742 132016219
3234 2430 87051338
3331 3882 393
808 3674 692019644
243 1457 608830763
1284 251 243217288
2571 3788 410019195
1694 3790 335288192
2919 1392 709147329
515 2349 332377514
2611 2839 458925096
2090 2386 371038684
3861 116 528961170
750 914 149346159
2302 3244 195109304
54 2632 549
1003 237 870335281
218 1916 237879094
1625 2499 996878521
2562 1330 5166349
540 1632 504
1582 650 964783369
3404 2250 129067393
718 2357 279087599
2014 2055 689755073
3656 3892 878
3200 2460 145402395
1493 3487 66806629
1040 572 585156732
1341 2334 182642439
3052 932 694379711
1255 957 419004590
656 1412 409493845
1806 587 994781371
3082 547 449888036
1376 1698 990233094
3942 3001 604270452
797 3631 617773656
381 2354 928584008
545 873 695226405
2941 2329 561383392
1794 1685 518104854
3083 826 14
1620 844 781064498
1270 2284 304600742
1910 2682 658
3622 2760 39250097
1210 920 446
2791 3048 93184798
2297 3480 907369783
2008 1439 77
1987 3345 553840777
422 406 119363653
1020 719 982623495
2332 868 754686188
1087 2578 437537487
3345 2142 254440608
1570 273 396721644
438 3840 694119701
1773 2782 570234468
1288 1639 988144925
2198 2792 107
1395 3840 590843637
977 1924 92320911
2900 882 226059790
2507 507 746154149
1450 124 599965518
964 3994 628
1820 3031 63585546
250 1225 368594731
664 1245 545554339
534 1868 3572740
1717 1372 544754941
3136 2279 190777688
2394 1032 186068522
1228 1149 237767366
3735 883 137550161
1135 2022 967
2711 125 5224764
1702 63 701950190
1256 3335 411843675
1325 1197 544082234
528 322 776945125
2031 3156 526103254
2084 1825 48845023
661 1997 175994816
2377 3249 583803078
1012 1585 1846339
2337 254 672125382
1482 1997 897137258
1648 3550 676139174
1166 1799 230
2700 984 220200849
1562 3144 703570894
2976 3867 592675522
2535 516 603120944
3396 415 786921528
3665 3722 445318137
2028 685 502813787
2182 2886 738192121
253 2426 872504229
2878 1141 391240716
2497 1772 573
1044 898 304588431
105 3328 992145560
134 3288 574249897
113 1359 173
3241 3143 789821418
2144 2941 601
2169 2291 556464305
2411 554 387974293
3615 3608 567197057
815 201 91
3005 1865 438665493
1599 2188 298
1557 1701 345493678
820 192 65
829 564 259311578
2235 2306 585199915
581 641 550487710
3457 3170 897755650
3935 879 881115966
681 1952 454445075
2463 549 219142202
990 515 772181687
527 3982 307304651
3794 1703 992466914
2651 175 53988630
2325 3761 754336115
2480 100 170
1272 2039 59080489
1364 1399 694714161
30 2258 579
2326 2569 258156027
2221 1779 455433363
1072 3833 54579716
3138 2236 199195666
2450 1295 547609192
3245 3776 475866916
247 1244 987389596
592 1805 181764066
2799 3475 80279445
3285 1090 644396223
3673 1592 691315938
3211 2881 693557921
2155 1151 628963457
3329 592 943
2985 1756 730114916
399 3042 703274753
2211 2284 69844104
221 1013 701358337
1581 210 595
2987 915 882282245
2855 2243 676111128
1237 1852 742288061
1455 1466 856515912
3240 2558 452227945
3415 1556 85360597
2245 1068 621533821
2955 2435 73619060
2304 361 411585288
1788 1199 413027608
3290 622 191
811 3847 962451680
2948 1302 313278961
3448 3627 425860951
2680 3527 40992865
476 1789 308558802
887 3479 120926422
3965 808 381344354
222 642 760208584
1614 2045 969037703
3980 2199 349
3608 2742 698751849
576 3293 178
3413 2753 576917670
2885 3577 673643124
514 3613 789441204
203 2632 879630904
1032 1326 617978054
271 1932 551262354
2719 416 461806878
2217 770 243806846
832 1581 774300014
3431 1308 770600454
758 1412 432823515
2276 2597 821502742
1433 2400 577110322
1693 2566 197131916
1075 708 919470729
1517 3906 841177720
1796 1444 31
3879 1862 81
1444 175 261758823
1343 541 409553783
2632 1460 403308715
2263 174 744054678
2862 3941 573981043
2880 2904 757
291 1614 249284608
3003 3785 910
1016 2585 803692493
981 3280 597838385
830 1627 307030286
360 2526 442842749
1107 1946 214922078
3514 2611 224
2546 2862 489410254
1795 1111 284820537
1159 2742 507245882
2336 461 671177235
316 827 961060534
3901 1425 463513756
1129 2230 522682
2399 2293 297247011
286 126 65768266
177 1323 919129737
1888 2818 939
3976 2136 330167163
2575 230 828609865
3575 3113 685631101
2369 1500 17
3267 567 817379360
51 1621 224
373 2090 726685997
1394 734 19549166
3749 1984 338483366
1500 1859 529
3197 1695 231788647
3775 2999 850472490
246 1714 849459036
3880 28 807533952
1350 2012 658581595
2468 1366 808902828
2711 351 95
1026 1069 180424531
2825 3514 14485305
2697 2155 673870809
2349 3413 442279073
1439 3541 312105283
271 2518 681004002
2479 2027 582516380
1562 211 117128153
2999 3516 751033893
721 1847 722980876
2597 3329 67
1736 3725 856956334
3322 226 388709610
3019 3805 73628441
1278 354 258618526
3108 1216 578399143
1122 3777 385980374
1656 3356 854762364
3582 2971 510503750
1098 2715 184
2967 2205 607
1022 1373 835780921
2952 660 115279666
1247 770 805922519
3385 2173 38508220
1723 2086 35734660
946 3003 690135859
3453 326 32
1516 702 463152849
1154 577 751554326
3565 2102 875753413
3653 373 346862979
3949 3457 722851784
1485 1978 34654312
57 3208 14540372
1404 2040 408426857
2430 3761 533368312
1182 2539 852650142
432 838 322466695
128 2346 906
599 2075 528
126 1309 514458667
2463 191 8
1254 100 827958014
1143 3627 30340848
3883 1867 351747796
3262 3113 395353092
2215 2118 111635806
3187 1854 743
1530 333 132321254
2592 3854 68852057
2386 2672 67016273
1679 3834 549455554
3953 3003 402352836
2348 3183 798240854
2958 3630 704383619
854 1519 319060963
39 1409 549222872
2264 1134 685535642
107 3591 868749012
1589 2662 636057409
3265 3183 534971472
2142 2589 932725972
3922 3936 572268965
720 2174 495246464
2367 3663 426697927
2435 3205 142
327 2306 567640586
489 1794 82257656
838 1327 853282760
3994 3854 49245732
1215 2205 824100521
3418 511 73875672
3873 2479 341608439
3755 354 793494608
2852 1639 307330529
3732 1454 869995892
24 1400 411592434
1044 2354 414029766
3798 25 432894489
3484 370 19798540
1104 656 224849028
3669 37 423
404 324 173121394
2559 1397 334191939
3013 3449 386827457
1643 2114 786
1090 55 408377542
3261 3931 886137582
1578 2223 590
3825 816 743
1013 366 374
3533 1200 711759546
2830 3444 835759748
1906 2861 454183496
3212 3431 890302913
2152 2306 490394894
1894 3561 720436235
2836 2925 17578566
502 1324 988865631
1344 1402 350964484
2538 491 586713745
1021 3710 931228055
2891 3473 414105083
395 2291 800
1581 2330 97
1210 3031 870575092
675 2389 930246336
580 3014 953864407
130 1017 769332231
2177 3229 328419475
1125 3593 622998289
52 263 408925964
1878 819 84570687
3567 3348 245763714
27 2851 855356516
715 2480 691589017
2939 451 532869567
469 361 688348352
182 2873 710544101
3493 3359 583851600
583 322 185882661
1440 1268 762322029
2356 1261 635
2438 1370 397883128
1646 1803 76881785
409 2093 69880274
2062 786 115790454
2431 2721 466253899
2788 759 378869006
23 970 192348215
2709 2285 824522904
2137 1346 402083834
2541 2575 97515779
3863 3631 58720791
3163 367 246931574
2282 3521 835880543
3938 576 136327522
2125 3797 60626664
2494 176 147090409
3441 2402 147541291
1495 3080 932665456
1664 2503 586426192
3121 273 108954218
684 423 617118402
3711 831 894615438
3894 1748 316018435
2786 3768 965112650
1312 3834 218504087
868 1472 806337448
2355 1832 749923533
2065 3712 338218771
2960 2701 141993645
2886 40 1594922
2353 2705 447075579
2432 36 143197036
617 3151 330056401
543 2284 25211328
440 200 682902407
3847 1066 132
3428 1496 613728708
2196 37 598906167
30 1935 305926437
2704 1695 923109579
480 1583 373344551
1074 1523 83503612
3729 1924 666423695
3828 2988 397987894
3379 840 442061525
3137 1782 788733895
2459 3948 721182315
2768 1185 104609789
1018 1111 504
1591 691 829662110
1240 1676 172900946
993 3581 331414099
1385 2894 146281316
2864 3928 782
1095 1061 704895460
2844 1348 628671271
2400 2873 344918241
3037 3700 673784237
3752 3145 373478477
781 1996 161139691
1971 853 508887994
3069 1008 931092159
2148 3293 496742171
1989 650 550299419
2661 1771 360283358
916 506 733493985
3021 134 696607535
654 282 316362036
2743 1412 210
2757 877 575352449
2985 1558 16
2100 3897 792
1603 463 714190949
1225 2221 839697786
635 1580 113070445
2755 3413 281776799
51 1088 993
3251 1637 672526566
1873 3164 729788237
3390 2751 748763655
244 3215 485442915
3325 224 550585142
125 2984 485
3190 3129 514
392 3 771801605
550 446 70247537
1003 3035 45
1727 1550 586643512
2444 3670 260253422
746 971 892269894
3512 3771 372684281
1749 2681 760125323
315 3890 866
745 2030 432085778
3948 2067 19743924
3347 2163 711532003
530 3373 118053061
2810 1553 11214001
2147 3461 889594464
1276 2640 536
1819 2564 135688479
2612 3538 834357823
2675 2644 71821107
3009 1941 38
1945 1886 47735049
3250 1837 708789872
3087 3939 155735942
3581 3993 293724248
1538 2902 551531985
2982 979 134611416
2621 3983 26
3730 2795 868338149
3647 3043 678694989
3209 3035 871625861
2783 1247 362801674
1959 3631 357683758
1949 1642 480764112
3423 3863 512159572
601 978 752403761
3947 3823 248239607
129 1942 97859112
1240 843 900
2294 3291 723367694
3503 489 434090262
2936 3856 887687174
3516 869 297321445
2346 2850 533278147
2898 3134 32024247
196 2875 457210237
743 3359 4511328
3636 1418 179497619
13 1291 735364443
3777 3840 253
1737 3278 439178780
160 1334 1
2142 2419 50000291
266 2550 160327583
3824 2233 463
2557 3299 28712030
1827 1791 599983260
2978 3248 267301908
108 3646 219174143
2241 2205 771927743
1181 1229 989922877
1268 3759 338719612
2067 3833 172580878
302 3775 337984176
1703 438 945376813
2778 1340 396447683
801 1252 638715504
1304 3631 187494227
1529 2737 983
2956 3876 742053146
3073 1343 695364595
348 2134 907386864
1257 3001 671
1576 2321 630240523
73 1935 483297618
3780 2749 795059684
863 2054 526425027
54 830 830208328
1902 2030 250
1098 1345 887562450
705 3589 304
1746 1852 69868531
3126 3755 567216700
2480 543 583010733
3178 3955 876
2848 1072 143319286
3538 1620 969577822
1718 245 852
2158 2380 509066409
2453 884 842172744
1598 976 16447727
389 3024 536972077
1827 2549 525
116 2802 275887386
949 1667 339970629
1119 1969 206520692
1868 3372 144968971
14 3623 691
862 771 376065631
924 2572 948280418
3105 895 320271826
2782 1566 918895479
2914 1457 645087005
2426 746 361
1532 1896 313895290
2877 443 902783183
3523 834 838377636
1960 3556 794824814
151 182 480665494
1017 17 937738296
2845 3323 843500550
2876 3553 875013926
2539 3211 379853985
891 2907 547452354
632 3823 823004149
1837 61 860042584
1171 1431 186619637
3436 965 886
3394 1220 949
336 228 415366877
278 2513 49671206
3308 2311 204014914
1683 3455 772436953
1859 3705 734981773
711 1317 590589724
1486 2009 206790395
224 3690 112
3964 1402 149891143
1733 3228 73
1630 3354 418112393
2119 1694 316746239
638 1348 358662875
2317 1512 194
1083 3874 865667897
1013 361 751202757
2212 2193 824329159
1479 2700 791406382
824 3473 77833049
2547 2583 324742271
1394 2474 847
1826 826 102965076
2631 128 891392164
3352 2325 212705560
692 2437 576064809
1917 2717 718575506
464 3169 572308046
3194 2802 238328255
3908 3752 912143660
1004 1839 72
2697 1202 551
3693 168 92532205
457 1184 254430046
1415 1028 839338291
1730 3607 87046581
2110 3949 544257214
2514 587 860771131
2051 3999 643724492
70 3396 910111940
666 310 214264585
2157 2 682
1670 960 370147133
2759 3514 745467658
2499 2546 630136234
3906 3769 894260762
1058 3883 428840773
428 3620 81327172
1448 2629 42
883 47 575955040
36 2087 422459916
3327 3611 829646588
265 1744 891543446
3430 2432 199344146
791 1157 408483066
1907 438 157094116
2568 2070 688196055
722 3180 540
3158 1940 386212775
3003 1449 370
1249 1456 915637607
3383 1802 817423051
470 3405 983825765
2507 2502 961720445
2017 3465 975
2193 3562 480014511
1506 3299 881242581
1628 1893 213776424
2714 3731 809799735
1726 3266 856847719
2826 3351 868446139
2726 2477 282094541
2128 3376 82509122
3778 1295 110
1023 2364 256643451
3933 3615 284258627
359 1432 616
1050 564 30633922
2279 3110 916129643
2554 3154 124
2091 97 571129194
3553 444 524996487
983 3405 793
580 3496 767513635
2068 2574 324320228
352 543 821577960
1265 2794 254172867
1259 1990 774038893
242 323 190378242
3599 446 792902987
3812 1465 670036742
1153 3532 744
602 3102 885
1475 3713 723304982
2269 1453 35289852
831 2798 256480426
1219 3767 458699127
2187 1788 395791536
1518 3932 504031415
227 1717 261417328
3766 1434 557
2402 3233 503829179
3872 67 356
3944 3942 466135017
2947 3156 237110197
1202 3734 441
3436 3734 30017113
3630 2717 971676270
2139 3819 631231653
3456 42 388651366
3023 1429 87747070
3319 3319 571191480
85 3420 750612778
2488 1393 441315091
2418 1723 193152801
2926 1502 214180344
602 1678 558482760
1843 1079 26315851
1936 1036 161097371
3107 2411 977
839 1260 375717746
2409 1384 8290412
3915 86 572203884
2747 367 210613297
3768 1159 132408392
2766 2242 15410057
3260 2983 38148821
3148 2459 29422019
2640 2560 59278652
1695 816 877640476
1675 514 291169473
1913 2277 683215000
1796 2302 975741825
2351 2920 187254688
3423 3245 517211670
536 305 219933524
2140 2400 720533812
274 2541 523
2416 3516 378176393
2167 828 389297278
2991 147 535944574
611 3063 238476706
3063 2513 320793344
1144 2009 147019291
2904 1920 833
2023 3053 888981440
1342 688 222
3670 2589 700502268
940 796 301799876
3834 3968 995035912
2688 3133 388
765 684 182665334
1373 2517 535738043
1551 2075 637820825
1086 2212 686209514
1855 3623 687902306
786 1675 805973444
1821 671 369784529
176 2838 355841675
2255 2718 29327053
3797 771 778855977
3487 3010 667071998
460 5 621
1474 648 354360666
2708 2111 581
3316 844 19841633
805 2002 724034933
42 262 783876803
2893 690 729245263
1369 1009 260518381
3758 3047 617614428
913 404 55026713
2234 1159 673063057
3851 3669 444803614
2781 3951 366590316
463 1750 390890189
3678 1452 353
3771 3761 717571984
3838 1023 335556808
2081 1647 616795722
428 1876 788
3182 1128 608
3193 3924 288906081
1698 1531 855240926
1206 2756 837055526
3891 3452 439300812
59 1416 732693888
287 3061 865367261
2046 2978 528993485
1790 2218 667378298
452 3413 317294545
1406 2888 115340964
2485 3540 800416277
2331 2940 622998354
2511 371 869516434
3923 2012 445455506
2168 1371 363413258
3772 3868 361736092
1172 2855 430188718
3816 2873 751329382
2526 887 911914321
2184 2929 831755459
3865 911 7600786
2363 2140 417701147
2108 323 839521590
3387 2491 967621158
717 2810 989773372
1082 1457 968736208
1994 213 111757861
3305 2550 596603669
2053 2187 377881419
1074 967 193
1553 867 274
97 1252 959923181
3127 603 371313298
497 2237 161396099
1218 2598 326892908
1251 2300 288
459 268 2447026
341 3400 602639936
627 983 172853436
2180 664 379
214 799 841
583 3942 547542895
2994 3305 873058168
2533 132 556207352
3034 2714 314262978
77 2753 243139608
3004 2089 109493038
3449 3018 951290315
3591 3556 853008453
2376 2253 230595195
4 780 571144293
1848 631 969382027
3505 1959 370770578
3539 2340 601945561
1061 3369 268
3320 2476 644416261
1394 3837 239
3402 227 518086401
1873 1232 219
1207 1969 556047158
1782 1524 371
647 1696 486418762
769 3816 664874359
2047 2969 957335834
3064 363 543988646
2180 2732 920411587
3274 2154 464139804
2943 1239 511094563
1075 1395 218
1914 3518 670705462
2781 1652 706
3563 3351 645154806
2492 3017 366312911
2099 912 779934008
2146 3086 882876044
3035 2265 560419619
469 3498 729299597
5 2968 614410237
1780 1355 194802426
2944 47 136448450
3546 1808 494312916
2252 1774 947179313
2280 180 654343290
2769 1060 972355916
2415 1688 191079316
3657 2281 990559258
1705 2895 633301941
1180 1150 818321735
1136 3378 522987398
2773 397 407420014
1018 327 81477554
86 3211 947596484
1601 3694 304
841 3889 297040357
2813 1300 555
2540 3571 403
1039 3400 194424490
35 978 753546846
2724 2651 204570083
1248 298 217879421
1373 2363 186056514
2301 689 927
956 1787 538370813
752 2890 808040110
368 116 287686522
2174 1492 91
1348 1287 157711621
14 1866 984267111
2314 372 262145328
3085 1410 982069234
667 3497 1531200
3821 152 841485170
3981 2780 772087088
3224 1695 388792320
1573 1797 64057245
741 3010 418794706
230 3752 522551398
3314 1676 361914114
3068 2360 710040020
1559 1591 649536259
3116 2611 275
3792 60 636985806
1238 1848 404403147
482 2361 896103806
3329 2153 138789103
3715 2589 740724413
1958 2878 86496639
885 1080 295527401
3794 3774 544
471 2723 876732133
3682 293 443186116
1214 1420 552562257
3621 1673 548642411
3011 3687 291032401
2280 3851 972507844
3521 2579 766611528
1081 1122 369551967
3211 1882 403916862
2059 289 837660890
567 3236 969427602
570 3452 99005344
3223 2872 828
2219 2225 95466499
1676 3163 105366853
2197 1013 555312569
3931 2635 929273572
2870 410 68781111
3958 535 863172788
541 3543 313922792
584 2612 484583378
122 786 828255970
931 2435 487388810
1765 2983 755058219
1613 3001 188
1529 109 426843375
1470 1978 881865606
2866 2928 618907433
3686 2599 486858050
2504 3448 531
304 677 966462646
957 1902 984964197
706 2280 382139318
3111 1455 297463261
2030 1805 5448468
1854 3785 678303553
3025 3380 214285085
1457 554 387929334
3873 78 916
67 182 28021956
2273 691 393974214
3335 1326 81
1184 3377 554459100
1900 2349 614033348
2703 3605 127456945
1993 3843 178
397 2537 118337952
2804 2348 701899573
976 900 816376707
1875 1195 638949488
1925 698 183062491
2408 2181 541114473
809 1140 13
1170 1888 710694612
3483 2307 982292598
1468 1214 243186128
3990 1241 365049842
2226 1319 782716233
465 214 518090990
1367 1127 733665204
2496 3887 510
213 3129 781388580
619 385 484760691
895 3516 4539001
3689 554 247235248
3921 151 340
2087 3742 646
684 1152 531816489
1397 3678 285060858
3586 3999 49906720
2762 812 751756898
2419 3236 164
2224 1750 595536310
1939 683 964024157
2875 868 544223050
3260 2904 329221230
1466 2513 241
3104 3518 862
1319 3301 592286483
1083 1507 829
3204 3749 659641624
332 1126 771898410
930 3427 364525273
1415 3875 851948522
3552 3303 25308505
3872 1184 519159615
3259 3335 127570776
1015 3399 569080099
848 322 730534073
803 2219 752553838
1970 3356 593663800
3206 3596 672
3545 3628 334621496
2002 2089 303161157
2728 1163 889702056
2732 276 624
853 2211 186241811
3896 3276 25204836
648 1444 805906400
2398 670 43
3078 3357 570
3633 1223 451491041
2623 3853 786239111
3505 2582 576331562
1839 2230 123077989
560 3815 29
669 1009 201
2598 339 578005605
201 2563 78663855
881 3095 727
3785 1067 381153676
3553 2666 597
1364 3172 455
1542 3581 606926333
2011 1759 349077557
3781 3607 533014156
2307 3988 187155743
1357 906 418694710
3247 949 452666801
1995 2724 618255675
2656 351 563780931
1834 3606 308325500
1747 578 384216017
216 3654 141
1061 3777 662862187
3793 1287 219830074
866 3318 996810192
2906 71 124218614
2501 3811 49652263
3105 2940 883
2109 970 636946182
1367 3399 861925321
2682 2459 468134427
470 2255 692351810
3989 3567 61244716
2815 607 900373070
297 28 165765907
10 799 949638570
3160 344 626044275
2184 3032 911218793
1245 2284 740621787
3583 226 141319534
1744 3001 889719230
1494 1106 726595613
1745 703 971154513
3059 3539 835342906
3920 3567 280
1686 1685 585594414
295 3770 924983787
345 426 554523376
1571 3436 887
486 331 56807580
2360 1192 875755182
3230 3840 97241839
1627 2802 34870901
2589 1143 282102447
343 410 5887672
2359 2557 260
2452 3128 268649902
741 972 639
1139 3403 276098220
2526 930 802988758
1515 3710 655599874
2475 1211 531204290
3960 2749 158822408
390 1995 68
3275 3834 999582514
3297 3921 308540306
3637 3667 279294654
442 372 944656992
2596 859 88775571
627 3434 159848509
1911 3455 705609137
3930 1362 449859114
1320 3026 253871704
694 136 180
989 1771 246289539
556 964 13133084
544 1132 325005657
2380 676 402852090
949 1462 588563616
1081 160 260
3932 3236 995136773
131 798 341
2129 3374 122595427
3871 3483 469303667
2690 2857 178317710
2007 1783 822186854
2789 1027 177285308
3053 956 641817203
3157 3995 290460971
2834 1937 979394050
1550 2539 739017301
2639 2997 736
1824 1208 597550329
1632 168 590448595
2030 844 236912060
193 3100 566461361
2262 390 343
16 239 263805758
3364 3803 969139611
1833 1320 619969061
3106 562 379699353
2617 519 671130564
3875 2680 368159440
1033 2531 776721653
2754 2667 997692836
3861 2642 880
1812 2588 585169349
1055 2070 636532578
3740 3249 47158413
2385 844 317490640
2840 2904 950246975
3227 1642 435
3062 2617 672244977
48 1930 271721239
523 2361 228279639
3227 583 733805880
3979 2628 703306533
3329 3635 1083690
1123 620 915946597
1863 3144 949655578
3717 59 279
3167 2181 771081991
3226 323 3558958
3692 655 16632473
2880 3450 559527811
1234 1774 466578899
3176 853 886268512
1808 921 936961571
3721 423 859022412
325 2795 457723076
870 2619 352
3193 2120 497388069
1273 3348 676
1659 3393 988901919
109 3666 127531953
1580 2798 979510823
1662 2325 177109398
784 602 53271306
2592 521 583624007
3412 357 996386223
3038 3077 286971850
3020 966 925555451
1507 1144 808859702
3776 3529 212005617
2912 1282 3353185
623 2891 888
2352 511 874
1974 171 390694321
191 1981 680808795
2309 1930 526117582
1235 1931 250132599
171 3875 140786204
2616 2083 720261559
906 2898 776736662
2421 2831 351986125
3853 1903 9766261
2505 554 434119412
2605 1919 83064865
2499 1412 421773988
3356 1425 984382169
503 2555 747174788
19 905 961603467
2391 986 905925149
402 73 17876384
1137 3123 874084505
2925 2353 136243984
3964 3262 676501789
2451 1154 81168326
2599 1111 732742436
414 2631 183550343
1961 2102 659164704
1582 2732 710785489
2807 2160 631190502
747 524 980281599
3763 3931 607691601
1645 2271 962927824
395 468 508106694
320 827 149235547
2930 3891 249618040
1269 881 209
3294 286 130
2705 1420 630891031
1828 2320 835134461
2488 3513 227363971
467 1982 152660855
2072 1877 937
3830 2500 601844055
3377 2071 601852748
3679 1834 446132628
2774 1578 7968858
2218 2568 945941075
3207 2878 148180685
1217 1248 158891374
951 2069 171789348
3331 258 190606980
3912 3479 142446920
1168 3853 939179109
2385 3352 863
2609 824 116321792
2277 2500 460055514
3284 566 71643435
2293 2979 503619477
1807 3790 242654391
1337 3929 390056547
3313 1610 900579805
3656 3868 479449492
2792 2815 691223107
1231 2647 806056047
1468 2868 473
2597 1984 281891805
3469 2638 37716128
3502 3270 691733144
89 651 778704425
3631 3400 645537731
7 2042 858783703
2975 3 83461387
3119 1555 334449063
1169 1107 108573927
3264 555 101757335
3684 365 754283966
3995 188 112
3087 1971 215649478
2055 2960 884027760
2506 2471 534400422
1191 1406 235889139
2290 280 392859685
619 2685 489
94 3482 566795621
3841 1319 840205537
886 1009 217
167 3857 712857553
49 967 611432319
256 1707 866901761
2858 3478 351937904
1767 2910 927427847
2739 73 945357455
884 1433 595881354
2843 320 212
3300 2546 311589853
2522 3533 556879482
3804 1064 990703516
1790 887 10238912
3632 1856 233091138
2519 1675 367378147
1769 2104 915626442
3380 3833 923939064
3814 2935 370932862
3060 1592 849081087
1355 2807 619665922
3005 1469 984
3030 1058 339814908
1652 2587 18721176
3525 3849 920837297
3744 2699 17195408
1226 3751 502638391
1251 1144 189081026
340 3235 122073070
3955 1361 13720088
3819 908 266
3699 611 147444277
951 3600 295178469
1164 2391 453721978
1535 3432 929754771
1361 2244 953185041
223 1295 658819613
2173 1976 200160517
209 1286 511816164
72 2560 372544615
3714 3603 806967851
3115 24 138266435
668 869 205479361
688 936 877365394
2373 2339 277788836
3641 962 964151770
903 1622 874356120
3934 192 5
1650 3628 212908470
2737 1585 19374704
255 3616 749116371
3092 3606 385151502
2204 228 11697679
3693 2625 449
1142 88 189466873
3830 2213 96
2896 3114 836319863
2676 652 59
2563 3670 114016699
616 887 307614692
1707 3504 422511944
1802 1938 282056949
3543 3301 24204101
169 1620 899390873
401 2352 698748718
969 2419 154419460
1552 1370 870004776
3239 1792 423
1782 2251 321499794
3985 2505 134486981
2999 2610 422508764
2904 2352 413005427
757 1526 380383983
432 285 620540587
2155 1144 319136097
111 1270 726077279
3718 2258 309876657
835 3688 125724609
1579 1452 271859715
374 940 506323414
546 1227 493992367
1150 539 878509968
1980 2583 235968040
1388 3230 360374426
880 275 190971707
2537 2751 671266992
1281 2563 168888828
3482 1098 262549864
2908 117 178338490
1759 480 696093240
3153 2309 92929840
2569 1907 848009704
2089 3378 741161284
3394 319 333255876
2510 1802 534
1436 3839 536987330
3088 3093 181
3451 2280 525203827
608 2115 300990085
2244 3871 75217317
3141 2168 449376749
391 3761 582204054
123 226 9
85 3519 948254365
1550 544 48
3969 1376 451017493
2086 226 426933608
1584 1288 839271821
3399 489 587607471
3983 1913 425105702
3876 1261 22602627
3488 660 51326019
2988 3220 278
1879 3016 582434284
1658 2539 922
2051 2408 114776312
49 2351 653957716
3972 691 194605011
1735 241 287410602
1798 2737 45750696
2007 2632 724077088
3405 758 64857143
2272 1722 703
2398 2973 967338386
443 3932 124733428
3472 3769 836178755
2549 273 443724145
232 2958 80312027
909 1785 932773118
235 3376 563412535
3052 1316 897561707
1054 1161 280831654
3253 1737 886
28 1564 653360993
1117 3536 278784098
3848 505 419
3418 1467 625580088
1531 897 947
2531 309 362633856
2728 3205 787
763 262 884004617
2884 7 467739784
885 2044 599
1927 1384 219562440
2671 1449 238
2049 2389 214883406
2322 3741 262726943
575 3562 147961092
3902 594 86525794
433 1726 908285204
1943 365 531391023
1718 3593 686
2292 950 817474538
3697 363 307530654
1928 3209 380670434
2452 575 117822043
2041 1911 434312515
1704 1886 888981538
1859 2611 321
2736 367 272768592
383 1863 487788050
1435 2171 738841285
2604 2416 939069126
2686 2862 524901591
669 1255 249887297
2985 3856 94
1028 2312 632735216
1580 3747 523801747
729 1104 176662890
2946 2763 696910765
321 2284 13176896
645 2152 778686009
3954 1702 250469093
1300 3169 721422662
1673 3321 619852994
3997 2154 168
2834 521 991458838
375 1798 258880532
1527 2587 881021517
565 647 136863172
3995 3501 879842937
3182 2267 737991337
55 312 604452972
2600 1018 1507776
1097 2293 291040266
282 3748 534281295
1402 1512 737820886
3001 2799 731854065
3184 2749 873152429
1069 2407 102
581 866 416562393
3152 3457 605
2670 3611 60611072
2731 23 254
489 2009 235345828
1020 3351 220120451
2813 1955 905742195
969 1843 466637095
1175 940 500858776
1911 1248 842
1360 3883 847465467
673 1122 870305813
2580 67 34512197
1750 2381 368270808
610 899 459420573
370 3090 272
3279 423 439528011
53 1041 934968927
1960 1602 982283311
1528 1800 853950974
910 3607 738510694
2529 1149 577
1034 2257 731999094
3353 370 930253982
3835 3804 759588436
3080 1200 183265394
3677 453 677893638
1975 2304 254957612
3444 3411 922034894
2805 1484 837456451
3911 1200 39686203
1635 3033 868688730
3546 874 826
2935 90 58659078
3839 2205 626873722
2164 2503 456598776
12 2251 49609925
2934 3569 23779475
3507 2122 53019840
1931 1779 683306683
153 722 612021933
1752 3745 972569988
2254 670 265881245
3849 2368 299
47 2027 690636913
3321 3575 932736633
307 2306 794
594 2457 332
407 2928 106499702
3179 2450 617
329 1921 88053872
3818 3877 59850569
2060 312 982223763
2500 2175 942079682
883 2622 961171361
940 2580 671734687
3538 3846 20363302
2591 2070 307933092
2246 3495 403491331
1017 1814 167749987
284 3339 45095605
2859 3268 719
3477 2633 573445654
1442 2506 561630444
809 3166 647037342
820 681 328967183
170 1056 923
2012 2924 377451
386 1113 664591984
387 2443 897405837
2867 3328 122856733
643 2949 626465183
1308 1245 442638887
614 127 512358900
3088 1214 41845583
3258 3917 975026128
1275 2324 219309825
2728 3057 543
1128 3183 629588656
1037 3100 249545376
3306 1801 598405899
723 3940 604217557
367 3605 81440312
3946 429 265095413
2440 310 357977889
2678 3493 594
2608 3020 627837115
323 2039 386067703
1850 676 239053978
3930 3204 622
3077 1029 306909155
600 1034 37757197
1032 742 604370708
1152 3444 218337183
2105 548 59138740
1930 3696 744092419
3758 1053 169261254
1597 954 524910387
2653 3883 900582281
2561 598 600
270 1959 9
1389 2049 733876371
1326 2678 701317328
3728 3828 210225234
1647 2009 298068622
1292 3726 706926247
3490 714 386713306
3968 389 718122904
1626 1482 252281977
1195 852 116
1412 1580 491685505
1492 3716 656328817
481 2762 527641166
2357 2171 526358946
3605 1885 563080302
400 3840 122795184
2980 3591 538324982
2253 1441 576
3254 3669 887434617
2237 2951 119503949
2370 1024 712
1768 3870 503069799
2752 2506 624306616
3509 1621 135037201
1336 812 183967638
2017 461 505019883
1643 1837 424921018
3950 1310 667515227
2730 1006 688752660
307 2004 685747996
3165 2012 940785297
915 1159 203295761
1709 2236 881243231
1548 3749 283956586
3561 2108 741859198
2800 2792 638085823
1976 2013 592468141
3450 3271 414831138
3858 864 821405881
260 3303 283261683
1305 3742 872877947
121 1352 339608847
146 289 181854711
500 3139 574686902
215 1969 40256973
2718 1245 160632234
3864 661 802572836
3396 759 740
1792 3804 646143444
994 2179 943724033
1168 354 322300209
2684 1817 121
3367 3037 12624294
2882 697 230578762
2589 262 29385193
675 1613 399054184
2731 3117 605490392
18 471 740
1440 3454 750745706
1636 3664 659
3161 2989 970627885
346 3143 289754675
1818 3399 914
1005 2588 77
3146 3590 653446963
2997 3761 206396915
1547 713 711106856
3745 1962 30218348
2643 1937 553609246
363 2738 325429222
851 3205 227172175
2579 312 173489931
739 3716 937808065
3062 3077 307934689
2690 3009 698187386
174 1212 306696823
2909 3615 54802068
3860 1431 396324263
3151 3324 934426182
3811 888 800153446
1695 379 372
979 2416 543751044
2917 3946 619108965
1111 2437 395
3000 239 66080524
3923 753 208
272 2471 546070455
655 3819 342341747
606 1694 944212165
1678 2132 203025257
3118 1234 947962440
3670 3945 324
1522 599 282818754
1447 225 174914514
2238 237 774694496
2607 2492 95938842
2001 243 183908809
3962 1792 600453250
3492 2957 810834838
996 1457 394403609
2328 77 30110541
2042 749 560298339
3237 3134 20332978
1877 1745 584321090
1808 3801 422257768
3426 2506 383021896
3409 3087 284005994
1523 3561 302610670
2524 189 352113604
3500 2432 246628928
1880 88 181175723
3498 1697 790609023
2422 1485 379035984
2601 1762 215824493
2481 1556 676189773
2001 2674 686
771 2969 436863170
386 3179 454575949
1465 2176 400921184
3338 1521 782
1426 3671 176671568
3187 3827 886389532
273 2132 847803792
1328 704 110196660
2831 3131 396
2383 2798 894780995
814 2727 786601640
3003 1507 350404983
2365 849 709901904
3061 1899 177214291
2686 397 555033306
3120 748 207735216
179 3769 84465681
3282 2313 97
3660 3414 565441433
2238 1008 556359334
2584 582 523428654
912 2795 481764316
2029 2366 636131061
2684 3216 842300222
468 1793 633959804
1286 3295 389737800
3937 3142 389459416
434 397 555438173
3423 298 28426636
1400 1067 842274980
2996 1381 491421983
2677 1792 666322132
3540 507 76066681
1583 2150 941674931
849 2680 795970665
3388 3787 533355831
2905 1482 639372698
793 1455 305790203
3152 3006 775270895
189 3833 9094163
2963 2558 56407077
2683 461 235406491
3123 2500 948409191
2311 1054 220756832
577 1101 461725846
2945 1209 831062674
1617 685 922
2504 3799 261040437
3845 1411 307317046
746 3770 339900569
1069 2505 350208802
3002 2339 341
3788 808 428
330 1596 264192206
571 2340 592147861
3520 757 811022516
2449 3771 882523604
220 3487 276930069
2094 3732 348489491
2983 1054 872608628
2264 2006 307312790
3346 2178 429037003
3142 2745 752752805
907 2372 599733753
290 3833 962072945
766 1954 59399389
3857 3 853416250
1005 735 731558899
497 1516 9487656
3807 1415 293815182
1960 2958 498504570
237 1741 931821531
69 1143 159989715
1121 2473 608591511
379 2602 813922573
2361 1608 165177636
978 1799 454725229
3134 979 191329637
1176 1685 664383664
1480 3258 927989028
2284 3031 619283001
2645 852 639
3367 1139 139584235
2395 1546 682
349 2328 785437206
3571 3878 317509858
1379 2638 616
1615 282 922719120
909 1598 436208420
2779 2046 500
3072 364 688007854
2347 219 767765215
3519 1620 582134157
3832 213 341152329
3777 1069 481439249
2354 1065 501697588
1197 2658 584
2952 98 22763970
802 701 448166874
3941 1524 525924419
1867 3707 907220348
902 879 379672499
1141 3164 38556909
2033 1262 54
384 679 448
239 2849 846901034
2979 1346 28237684
1453 1653 452907210
2540 2728 110
3136 928 132227030
3528 3720 50351608
1527 41 774003596
3453 1934 278331946
1888 198 776676420
1150 219 510110807
409 3403 539
2248 3920 598027521
3465 232 945777912
430 265 752784566
3093 438 30
1138 2853 952020020
2890 2036 452031653
3918 3006 524910168
999 3189 673050393
2308 3558 116626778
1710 3851 606436681
1919 78 465
3091 3301 544416062
3899 2043 113285539
2343 262 918479166
658 2006 206996643
3435 2626 58716412
212 173 989525749
3884 3018 261910141
1000 1504 817580752
2100 2809 226739261
776 952 848908959
1298 1853 86
984 554 885596302
616 1883 589093178
1526 2930 104940771
3638 3425 748423550
309 2098 466482596
3266 2742 542229865
2741 3791 179
472 576 624
1231 3865 987527931
2922 1715 622992814
100 3923 745539198
3340 1046 777846341
2005 2253 887209589
1725 3742 907495732
3692 2091 406077157
2820 1031 496
3170 3383 964
1903 888 93994455
1339 3833 838200110
103 1214 684550051
2398 3216 706
2927 538 31224701
1130 1843 492805291
2628 1020 326962232
1049 1432 380526848
3089 1856 848384003
3658 2056 759408339
1649 2979 299631274
3086 2193 306025153
2072 821 377594210
3374 2254 179562451
1986 2487 311224330
1088 1889 124624745
1196 2635 424268459
1736 768 367980896
1756 3630 6781537
355 190 301275906
2778 3204 641
3002 955 604338607
1578 3455 631755702
1409 1516 889356764
2213 3500 157472609
2392 3193 598397713
2960 2645 58098640
3517 2705 85374282
2932 647 650
1898 3376 514
2623 2629 116547398
1183 3588 263426903
590 3851 117
3712 2242 736770424
1651 3105 42178740
2249 18 70976784
3957 1199 781252005
379 3790 996858042
622 2842 184
569 1988 593697150
4000 1427 886603864
3062 3647 452911494
1547 2515 74272620
1861 2182 772228101
1946 1555 641257349
3235 1147 962298407
2021 2182 405
2306 203 321
1221 2906 399973483
1697 1795 976975213
2929 3761 663410204
324 1167 74069813
3319 2582 941979185
3969 631 255945662
1459 2313 440679703
338 354 41153910
2124 120 379262642
3168 1801 676076205
2417 861 112266659
195 2127 480078092
513 1124 243330383
3254 3430 146
861 2359 919184336
3704 825 145401561
557 2002 944771490
768 956 886103955
2175 3083 40693848
2626 55 469494637
3414 1096 877634556
1301 1688 244971459
2026 2849 675149970
2704 3217 679
1132 943 338477444
2299 1718 590619765
3928 1557 559011684
2615 2909 899481540
611 315 568460366
2989 3266 216692842
1066 498 23414425
2240 3248 24857888
2532 3682 483
3182 3177 205830768
1077 694 430945177
1403 1254 890111322
994 2364 578982635
1430 1855 311671289
3476 1630 475606549
224 1369 598
3970 586 997281145
2483 1288 716301743
479 2730 172081375
2959 3383 658
95 526 54750265
878 2545 316695115
3867 1866 155032344
780 819 322071452
121 937 857
683 3346 863143365
1353 913 111422493
2571 1665 426
3513 2460 921622977
1278 3502 440
929 1930 504326579
3309 2500 798154424
1658 2221 356938950
2530 3868 872966713
512 1265 86453729
1621 3572 223717789
1708 2559 646220744
578 2257 163915686
694 824 260677716
1956 327 234231484
449 363 771
1637 881 482
507 2558 291028174
1330 3741 847
3043 1141 61479188
3606 1215 15973881
1937 7 244666248
2940 1215 439649774
2169 3763 387611163
333 2595 801967180
3529 2553 65982257
3767 372 732983705
2033 846 161216328
2621 194 787
276 594 525189393
1366 3014 266987366
3778 313 12448033
1904 3599 561930982
3895 1523 361921637
3170 944 985
93 498 259747901
137 308 328427284
1162 644 270490885
117 2069 720750117
1841 1423 774395688
1790 3890 975307034
3616 814 930684087
1664 797 490981472
2856 2225 452641896
3727 3169 883190567
2572 1829 748877510
2938 580 767131539
886 3962 481181681
3135 2485 185488378
3029 2364 424762481
3324 869 931789733
2439 3669 654011831
1382 932 387188636
3263 1697 879955077
3040 3949 172180147
3742 2088 614186257
2733 2701 169
1835 3706 503859932
2333 702 706735248
2746 2200 284527185
3186 2459 735700370
1872 419 933178569
199 1735 962051188
1753 3063 878788269
1833 613 382
875 2749 268288108
1051 1836 279
2039 2881 4278286
1715 1366 691381623
300 1106 430816682
1331 1994 388
1957 2981 471
882 2953 74109489
730 769 510122134
2125 1870 486527421
101 2460 162140899
362 3051 108867384
3046 996 115477391
1950 319 134537626
3977 998 70382565
2603 3848 74964555
3662 1573 837302802
2396 206 308369567
1884 896 911026386
705 1757 876486374
1870 401 714118820
1422 2477 250529341
1713 1562 904982514
2472 502 474795503
3280 2448 452459570
642 1586 896526061
2689 1787 243212186
624 1065 433262703
2854 2965 753963276
2668 2309 742561688
1 3325 803
3833 2284 140026544
2808 1122 947665577
3012 1781 268
2744 759 622626175
1262 190 570228308
301 2949 412472511
1619 125 370492167
2405 2806 960345531
1518 309 854919141
774 1399 30236678
3919 3366 559334568
2647 589 194328559
933 2301 264341422
3055 3803 724977915
2901 3203 836
1892 450 468605145
794 578 6004380
2046 2821 237840459
2253 81 323336141
2741 2914 154347804
1871 1585 812423348
2720 185 523127866
119 968 626
311 426 168697708
3425 2211 177904116
2262 735 226
1160 1727 88283546
154 3516 777082433
2322 1408 798318043
2653 2917 863
2136 2284 52219204
3015 872 751
1222 2657 462678756
1035 2171 520999921
3955 225 541
555 331 281459865
2606 3573 860082454
128 2194 150533426
1858 963 668274129
566 1945 573
168 2637 496
1743 1076 844148481
1209 651 737944003
539 1152 331085134
2777 921 582314357
3026 28 21498292
1006 577 231305920
1657 2030 356347412
1965 1894 547514986
2258 3048 216346064
1285 1447 309630252
572 3845 846026527
2652 2556 575165520
1844 1346 850131248
801 3670 600860026
864 3182 410122193
208 1669 287327206
1812 669 977695051
405 880 375793033
274 3123 481365391
1922 656 264755090
1149 667 665764049
1414 3372 272858861
1438 3479 910845855
872 766 975399313
3225 3399 211361240
1681 3995 392
658 1258 526935815
3936 1438 634965431
1734 517 287532514
925 1034 326
597 3976 598847343
3672 1176 459
631 3551 113435827
78 1580 896901615
2034 3861 711012356
204 3746 801
3987 238 818233556
615 1678 180748828
761 3613 327169556
2888 2544 679847413
1793 1133 945472490
1437 1497 70251003
3649 2560 742618601
3411 2951 710424260
3612 2609 844180981
2615 3754 132209364
3669 1245 131851950
1483 3042 713950755
1847 2644 230076309
52 3011 164772254
3894 1787 62310759
461 2079 987
2527 439 385694528
1260 280 55705281
3343 295 241646718
1375 1629 203797735
3886 1461 155
337 763 51915888
3954 2738 300446079
3018 3331 888373493
416 844 314722866
2642 243 110139974
3074 3816 809592799
2743 3629 64440723
954 2973 419524991
262 3843 415382087
1991 2329 527
589 258 57417180
184 2112 495492908
3878 3054 784291894
2417 15 834416559
3500 367 319461325
1071 501 958404012
3868 3055 964817613
2382 1342 852016856
3028 3189 111901182
3062 654 526092904
3319 678 230
2301 738 474821297
3994 3830 538236092
558 1471 956834002
3558 1061 154344977
641 351 323665384
3426 680 795
2894 670 646400158
2779 2579 728235029
1277 2580 474107356
3761 2163 224137245
3205 2206 695246824
143 2675 776996481
3400 2329 663458510
2486 738 867831470
3945 2770 979880459
1346 2676 412126288
3765 1639 898021900
2635 168 225496885
1054 297 481695764
1293 3255 780032668
3282 894 963480312
2133 571 1817146
2430 262 65253207
1345 2963 232618587
3314 836 521086453
3802 901 388735812
2806 921 943233431
605 583 122
1110 3561 452818967
25 1239 948831315
2508 2250 304279450
595 3724 698334402
2553 3880 458986047
1778 1345 869286268
2842 1677 915178222
3235 2783 715
3746 1646 902145735
439 3678 472577546
2178 930 197912409
2542 2188 584239538
1799 789 813167484
1099 147 543471143
2233 3634 612
1437 322 288552850
2906 3618 332
698 1192 55
938 3499 488173311
2202 2152 891616547
751 532 907124451
1241 1593 464
1147 3312 195338507
3995 2414 426330608
26 543 338528218
1553 1390 205761175
701 1225 29661986
3601 2607 186813039
702 257 848
3574 1084 573317538
3301 1945 299468516
516 2865 47911837
250 958 609459526
2805 3690 951
493 480 181519643
3471 901 529071712
627 2825 42
3555 1531 177710145
369 1477 778107376
1072 3197 786
1764 3877 986876498
125 321 67856034
1013 1212 687
3943 2922 718
1329 1251 226397358
2261 946 537033919
1172 3810 266776791
983 2546 671261695
1581 1934 303839508
1451 3094 117127301
1419 2253 977334523
3989 297 414988888
2025 3779 188678441
3034 945 523359150
1024 3467 223907306
949 3076 605
2071 2057 31575858
3687 2039 586036960
494 2074 351253822
2266 940 788369082
3879 3416 372009462
3071 3242 540517745
348 1627 816059223
3938 274 927984589
1604 1814 877691157
2335 1142 108722840
2595 2381 921694279
2622 3100 879289759
2296 2212 504496742
43 969 692586215
252 1107 751047256
2718 1578 760069541
716 3350 498371425
3010 287 322593198
2655 256 880058702
3595 776 298542187
2206 1375 375952403
1083 1960 170493554
3090 22 554783857
173 1493 802983157
68 2216 21327958
525 218 318787014
2450 2748 25
3540 3656 271
2662 1555 530589325
1787 1112 582095433
1273 3379 46499509
1263 3993 133994773
736 3242 96440698
1100 2795 568
2144 629 631
1740 3744 713596745
955 885 223718860
747 2747 346
2429 927 945150018
3736 2254 176796674
857 1935 155815119
2412 3139 279009922
1344 2875 192052704
3222 3293 542691471
1848 2812 841410795
2183 2160 265577824
356 888 628056608
1283 2205 754920356
3054 984 884461033
2191 2562 715424608
56 2464 551
3037 840 371143888
1386 1685 368698560
2849 668 839492481
2690 1192 490
2464 3189 390
2482 886 692
2045 2726 164
2018 1312 851432497
198 3351 269194575
249 702 2715729
3446 2916 822742846
1689 3433 498846681
166 2221 222905746
3164 1808 344753745
2092 3529 790037217
623 611 408155206
2548 3125 211039848
3934 1555 630008570
3966 1295 609080650
2707 410 567842574
1043 2669 854
3332 3764 663133913
2921 134 219300008
555 1585 588892157
2823 2272 870290615
3788 916 919305098
3957 1406 344321033
2153 3098 702211396
1918 3798 280509027
305 2621 778901578
1156 3772 315860330
2283 56 373371692
3891 2214 773
679 186 949065520
1757 3312 569047664
1644 3462 763264257
1416 2121 625514845
1797 1999 815113108
3046 1012 962445763
2687 2938 477152120
1801 1639 417897590
2997 3344 102133817
1640 1821 680526099
586 745 677150792
3468 2063 976
2627 2335 11976285
318 3508 474520435
3510 153 879643104
3753 2054 203523262
3066 2753 347414692
2048 2928 757356995
3531 1338 808071165
88 2212 12857659
2913 2017 175632517
3268 1614 436737477
3568 1944 684974732
1874 1517 456496269
3713 380 64584623
285 1652 96839922
3143 3030 180
966 1648 317868077
1969 1006 374
1491 3075 388953461
3551 1572 840112641
3680 3301 907598760
3391 1477 812495687
2085 1097 749374615
533 1997 754
439 3420 949551600
492 1119 679623763
273 3633 103
2309 2430 465218011
1013 85 59
241 410 901347099
3281 2680 312425120
2121 3627 592109055
1950 651 181
2393 1234 8568721
1641 3125 776372180
958 2449 509218558
2064 614 954
1203 730 201019217
308 2589 174280168
2942 538 117896985
3229 321 7258869
3517 2180 971779072
1884 2003 115906872
3095 755 518342301
421 3049 123649759
547 1614 265
3434 2989 37922699
2802 1048 968670367
1471 2077 11525905
2395 2625 103
686 2425 684054704
2657 3203 823
607 922 48
769 3420 864
1019 353 988723833
2390 2121 584661305
1947 1548 847375103
3474 1159 757274629
1252 2570 482265216
876 3114 606201974
2534 1566 644796966
2721 1886 59644249
3569 3061 227688368
2890 1292 117970037
1202 2542 49
1543 839 696374590
2388 1999 202290955
1711 1822 767981083
1345 1977 93515910
2720 812 299603715
3134 641 435952826
3795 716 629391518
2922 2786 810
3790 1245 292048085
2222 3779 562274872
2625 3314 918493972
3485 940 481784030
773 1057 685567144
3118 530 792133079
2441 3293 722497172
2160 1743 821275701
2860 2699 866487458
888 1580 999614103
2207 3150 731534109
3379 1550 1022531
1919 130 873903339
3652 3042 844508702
1852 2705 696514372
3271 2348 62365412
990 2664 45
1566 3164 211499603
1115 1542 881626167
2520 745 569479498
971 2027 413
2228 2499 839402717
3460 948 722188927
3813 2053 548
3576 1657 588
2971 3499 685022219
693 1787 705078007
1546 880 725973945
2381 3128 580558806
511 1061 136
1988 987 481609950
3480 2617 508094610
2163 3397 108244239
2225 3890 468331074
95 319 196737518
1455 3640 937196544
3082 2838 808422611
2708 1594 165279020
3131 3671 142992649
535 8 154140833
3629 3838 466523744
127 2135 762427765
2070 3351 105698248
292 3297 329753955
3056 1592 689294014
3477 2327 917864481
3140 3875 674059044
1153 2806 192711428
3887 1628 835
2785 2700 725005418
734 596 240408533
3849 1348 695833462
1721 47 780091439
1170 3528 459914408
3358 536 41726373
2826 1876 800
2270 3886 632816755
2113 2644 177311555
1792 3993 598
731 1940 657339065
232 3897 740908684
248 2476 926435315
2864 2987 222629122
381 2785 408779608
1859 2758 430
1944 109 980611447
3417 2138 911970429
3075 2377 644107309
180 2638 181822286
219 568 209419926
722 138 947037313
593 2675 531891643
2776 2870 306907349
2586 2379 19797230
2465 450 436832123
2798 3169 573221158
564 3755 637914299
2699 1340 30009055
3040 3025 196257341
579 543 987330892
3171 3607 615803450
3584 1069 749662657
3904 3838 268
879 182 251822931
3329 2057 699760000
653 1329 602638472
3907 3114 579118112
1761 2260 931551506
1555 3055 469602643
2685 3643 228618292
3312 1585 3015134
3709 1095 615312558
2268 2582 968056302
1732 1159 270935103
3373 513 116950576
187 290 528951253
2120 724 644905740
151 1583 671163427
992 2021 676352256
2146 3780 222045715
1499 286 9417016
2651 447 339
2637 1500 501902859
2847 834 983
3534 538 81515528
3457 712 257530018
2171 1820 118155784
164 2052 326194713
2621 1615 941
3655 3261 26332734
224 2803 604113857
2931 739 928761
3447 1962 482177555
2257 3091 316497552
1933 1039 259918896
3970 3923 971578968
678 3572 272505568
1230 3324 844
1571 1935 24232709
3244 3254 487043319
1230 2275 959870009
2801 3499 721864347
1458 3153 479232331
3030 2095 367297429
2176 1660 414673401
2107 1517 841356554
726 771 227915501
2132 2284 351429032
1754 1618 941279717
2769 2165 523
691 641 661761241
185 1836 418320618
2287 2553 771964384
505 638 967674530
2256 1982 383601020
2352 1159 999120265
1448 3129 216603189
2595 561 840916044
3666 3211 426616414
2903 3080 689
3672 870 531910604
2810 1731 240873982
2629 52 570145698
1696 217 925383304
2360 637 457731351
2844 1319 589558761
2821 1389 780
444 2737 450
3113 1732 906068162
2093 3923 704016350
1999 3556 593840496
799 177 185163329
3114 2855 799144250
1065 1984 876175550
684 3189 997144485
1387 1488 251262057
2190 3243 732
33 3828 269362312
1963 155 791662959
1813 189 84
1959 771 639196487
1294 2169 656885519
3959 1327 79717173
3554 2839 34125509
2819 2535 611691816
2220 483 439337103
670 3349 923783427
1096 1715 309753042
821 3700 860346082
630 641 522569484
795 3054 84431131
1734 199 298503269
2023 495 124648538
919 3281 726628424
2370 3159 115190415
2554 3283 647961082
2509 284 456802302
2239 3015 750530510
1924 3467 130726820
2008 1779 942285686
394 2737 503770923
2117 1894 233813279
200 3578 557749486
2316 834 636512113
1100 898 738551506
2512 748 716
825 2051 412419582
50 2811 49334120
1102 3767 778
2843 2135 201057396
2771 3676 378252497
110 2420 55675311
1043 1029 318329277
2344 3538 898597331
2103 1328 283978829
30 3613 958
3473 2718 92723428
3439 2197 746264699
534 1550 362868721
3874 2859 684880309
3850 3891 702
1377 321 305
965 2588 975997739
2545 3026 138160861
585 2717 206707772
2381 1214 669557586
1805 105 720
2742 2175 994862607
2824 1691 79859681
2003 465 969073454
2636 611 345418913
2932 2129 651
1733 2703 728063491
1401 2660 374385511
3217 1954 350917108
1074 660 502
2818 464 922006144
409 2013 393128256
2440 452 308849107
1127 1023 765547288
2908 3354 588971375
698 21 857825692
194 3112 112914458
847 438 290337538
2709 1520 764731119
3783 1663 885850160
3799 2074 44652650
2127 2485 602965366
3916 2402 881675737
2695 1204 468005342
2096 3769 119997709
3997 2131 5893618
1423 1159 279474193
3724 3801 177925301
653 312 399043243
3955 1964 189793529
2320 2644 181199461
1722 606 488230607
92 3827 516927314
2378 2811 992172266
129 380 445035906
1092 962 763405434
2816 2875 327
60 1985 826517065
339 3867 691278368
1359 1871 748779869
1276 1065 737145148
9 3344 686
3357 1459 420508337
3502 3316 575
1378 3376 897142291
1223 1729 316360448
1147 1420 553746290
1102 797 641456670
3803 1214 861650483
636 1287 319757572
1744 3892 323241789
2319 944 587073511
1636 1971 438872835
2269 2856 268148553
132 27 502
1466 3959 105568811
2008 886 69692180
308 2247 913602535
3420 3830 179703785
1829 839 341875308
928 2221 748644430
117 3429 378
1400 1926 877
1358 535 820798383
2216 1791 408681092
1432 1133 9742305
3128 2045 312
1250 3576 386951887
3674 3945 289883439
3993 671 643161416
91 555 51396382
1847 2993 357080331
2374 1659 483917569
3620 3242 727105869
1258 3035 840650934
3317 2924 218722457
1981 3467 834616933
2395 178 447257575
414 3841 337632246
613 525 246
1089 1576 229563169
1062 1619 978951237
3596 772 394634659
2583 1133 205886358
1413 816 358028109
2715 3987 764
3054 2205 213986134
3515 816 947252510
84 3153 687474322
1297 1243 448783709
2561 1558 321237968
3335 3094 975677215
2950 3873 441986875
2159 2448 355
1266 2776 534684464
839 2867 525
3750 1011 811318099
2838 1285 891602528
2433 3372 101151518
1349 3048 546053718
2406 3594 135084097
49 1132 159
3206 1711 883
637 1607 180059679
2706 2590 396612138
2032 3136 217
455 786 710612772
2098 2193 928
3233 133 56
2456 1081 149698896
2261 428 930285289
563 3179 21838066
3063 2410 904
1654 3891 736882951
2262 507 423696808
3843 571 756724846
3900 2743 743
3416 3248 147575845
3462 3873 861851598
2550 1728 254743866
3614 1255 140193722
1148 2738 967882152
2604 3016 914
3757 2108 558043526
3913 28 560371697
1846 2623 644056359
1531 3077 390678287
1365 1876 219
149 3558 975806680
37 1137 451416851
3049 812 518493572
1074 754 171046643
2168 3960 755426018
118 1866 923715424
2574 2859 426
1342 3031 844717991
1978 321 256518433
2985 678 739523462
3577 2216 533742174
270 67 29749214
474 1965 319482917
461 2539 535037470
2321 3262 86667945
1573 1926 365
175 921 267023725
3191 2806 356998339
818 414 778
64 3833 494643756
2862 3014 373444854
3407 2121 142907965
1167 3229 816229350
2797 3080 211936209
2434 3772 634226165
3296 3501 910295655
3252 3524 763837254
2651 405 670
2249 584 748722386
2503 2935 343185758
2916 1194 915054256
710 1486 912
3690 1345 651831602
3288 3981 899
3750 1893 566015389
3201 889 750203321
725 379 270890287
1022 2335 113
2725 3380 398451753
3099 218 252202834
2672 3730 883778068
2141 415 862523808
1848 1819 206926865
3100 32 228683398
2661 303 695
2273 853 313
530 759 233634877
3585 775 548153980
1239 1081 767636527
322 295 375656544
90 361 316376062
1405 3626 881203382
3854 2677 369364107
1530 361 12324002
1565 3448 179768249
3198 3986 820674016
2181 1069 663167390
341 1001 539
2826 2593 57
2442 1072 809961782
3635 749 794711146
770 2348 120929443
1330 3123 365
3412 1883 815
3702 3793 821978059
1192 1527 58125070
277 647 162383843
1100 2215 723798200
2286 1886 276921180
1546 2753 209348232
2674 2786 806894881
3863 2362 622215380
1568 2890 358456613
929 3039 833961352
570 3073 369
3504 1594 594976337
1783 2176 478621566
2267 2793 801652891
2383 329 191435208
942 2000 192556876
3438 3623 364425582
1837 701 748337991
65 2838 764271890
262 141 323533481
1785 1104 139787476
2118 3014 91956811
1567 327 751303863
1559 3398 117232548
3654 1699 810478312
3859 815 675954773
962 3780 626145620
1935 1200 557446671
3166 1630 947581241
370 3716 817177935
2079 3807 94310510
1954 2230 219294574
2336 191 263724060
38 2130 505833112
2639 1420 399303749
182 628 107554280
504 1647 304605969
3454 1929 38172458
1985 706 436319306
526 2419 392768300
1951 2400 826752188
299 439 850044693
1393 2989 695509072
3255 2991 696
163 1944 292662521
3551 1069 215
1345 12 401479757
3208 2700 424669943
2485 286 89161337
1303 1070 892461367
3181 1956 185289540
1606 1655 508109232
538 2588 609383149
83 1614 30115012
1940 3620 203985382
3239 1165 85061172
2859 2181 64769724
1895 665 882810445
1003 3670 747572052
1538 568 12999176
633 1771 512809786
2027 3351 487738169
689 3558 510820693
1997 869 773669498
3754 944 303022366
898 3851 926180896
3643 3877 329087885
2074 3437 714284595
834 3281 477317878
436 3421 824776517
2687 3953 520813632
3256 2811 115311025
755 628 23028478
1888 3410 25063527
529 510 734328009
1484 1253 752
2281 1732 326616590
288 3317 304333224
2156 861 211047228
3132 3801 254980737
3940 2385 137830444
869 3858 342155684
2878 3536 381
3733 2659 5
181 3648 15720155
2735 1233 877092575
3855 947 896373832
1729 749 634931068
937 2664 867373587
2648 3194 471144332
222 3484 482
1233 3780 981296451
932 1095 742091498
429 1142 149780764
404 1431 815601753
1374 1851 513
3292 588 155471135
2272 885 427679185
2435 1239 55469019
1774 2657 15004812
3766 3177 204715717
2084 3636 728111320
1193 1952 267502425
3705 3891 631924774
3334 3994 117479514
3706 981 993279211
328 850 878609973
1760 3209 237889517
521 1251 117873111
2521 1014 669225432
2881 2717 601348575
696 3448 502286425
760 2930 920934717
29 3278 347227919
3597 1245 494445428
2594 1368 342039223
2641 3244 605346289
3369 2855 561901293
224 124 991
562 3543 604445170
1253 2413 78987223
3960 2537 237963081
959 3689 578645386
207 2304 821287238
1599 2344 824618520
588 337 672167116
2623 2113 753577506
1126 528 83552119
3824 3429 318568491
1830 1134 57345866
1338 2963 813186257
1247 3982 900722334
1423 1632 216
3567 3967 543533437
2242 3628 301861283
1886 3836 756981177
1242 598 600148176
1673 1306 272879032
1540 512 476581402
3178 2649 367
251 800 320308462
279 588 657524332
3856 2745 675159196
2151 1147 381
904 2654 883
2876 3157 594818729
1179 3584 907
478 2708 952854827
```

```expected hidden
1223866539052
```
:::

:::exercise Connect the points {medium}
There are `n` points on a grid. Connecting points `i` and `j` costs their Manhattan distance
`|xᵢ − xⱼ| + |yᵢ − yⱼ|`, and any pair can be connected. Print the minimum total cost to connect all points.

`n` is up to 2000, so the complete graph has about 2 million edges. Use the dense `O(n²)` version of Prim
and compute distances on the fly.

**Input:** `n` (`1 ≤ n ≤ 2000`), then `n` lines `x y` (`0 ≤ x, y ≤ 10⁹`). Points can coincide.
**Output:** one integer.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <cstdlib>
#include <iostream>
#include <limits>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> x(n), y(n);
    for (int i = 0; i < n; ++i) std::cin >> x[i] >> y[i];
    const long long INF = std::numeric_limits<long long>::max();
    std::vector<long long> key(n, INF);
    std::vector<char> inTree(n, 0);
    key[0] = 0;
    long long total = 0;
    for (int step = 0; step < n; ++step) {
        int u = -1;
        for (int v = 0; v < n; ++v)   // the cheapest vertex not yet in the tree
            if (!inTree[v] && (u == -1 || key[v] < key[u])) u = v;
        inTree[u] = 1;
        total += key[u];
        for (int v = 0; v < n; ++v) {
            if (inTree[v]) continue;
            long long d = std::llabs(x[u] - x[v]) + std::llabs(y[u] - y[v]);
            if (d < key[v]) key[v] = d;
        }
    }
    std::cout << total << '\n';
}
```

```hint
Keep `key[v]` = cheapest connection from `v` to the tree so far. `n` times: pick the cheapest vertex outside
the tree by scanning, add it, and update the keys of the others using their distance to it.
```

```stdin
5
0 0
2 2
3 10
5 2
7 0
```

```expected
20
```

```stdin
1
5 5
```

```expected hidden
0
```

```stdin
3
1000000000 0
0 1000000000
1000000000 0
```

```expected hidden
2000000000
```

```stdin
2000
985132505 114253090
302668746 792276691
985132505 114253090
477935828 283150516
734360942 862579260
933643519 458641843
651203051 139848953
176667284 741424226
789727649 115010444
246492475 84965148
937720478 684074252
286714530 2034675
894149499 629044329
598316593 653459304
977663190 118298994
780223652 666208583
706275013 76472095
418795953 549939614
976069355 919277518
485531012 149153659
191179638 62428695
455173354 437403805
150910590 317746842
424447142 985698831
707832693 840288859
738147362 113175285
794837449 453127743
739798337 889363587
73152646 403219233
500476254 689358484
466233285 505154083
822280120 769528471
404246445 994248269
844554566 111339009
361318976 102192364
707832693 840288859
69314490 489137080
45292309 97473780
269182446 324593859
23202062 782866262
381608153 317317870
524612209 543628339
292629178 99582829
836871529 807680840
73152646 403219233
577519764 977141881
395417921 183685533
527013266 142022504
26418677 760591497
473657896 586670733
562303090 327545749
966403426 270187824
824893333 572571676
936832460 684055111
574460898 640600283
924926082 188037224
499918160 387610620
736626719 418713763
990929513 899332851
466233285 505154083
223841818 331944886
985699156 774326632
790658550 62624873
499918160 387610620
304498798 102146588
880883220 709054420
240954762 67297297
213763785 522334025
587647028 742677229
725485707 886854769
189205718 308773022
270677767 953660711
434404087 154716899
44465528 764413352
682081679 130852691
134893468 35612120
438426119 891022651
217682400 77806540
395417921 183685533
323609109 244836314
116190716 55944707
944580424 382627650
162858318 3591691
724962534 44014287
701664470 20672710
630813257 583986990
977148120 806809958
273265993 264209129
734304973 463535739
747480472 769915160
49435116 110421945
73152646 403219233
669891272 128728541
497678324 567046310
630774096 406071967
593918603 762897912
936843707 219069908
977037780 983120379
638592688 503039008
612740041 639048105
668899166 894199193
302052651 973536164
612740041 639048105
216381142 369175082
580927170 664170641
446897456 987845301
425217598 437202600
445606156 716824567
237841657 40437114
483610380 759652341
23202062 782866262
168571741 111833740
406398575 715054498
958667197 734848946
5210759 977146975
54194468 151366013
223841818 331944886
541069820 317401020
723838548 675385808
339467497 206429607
717390686 952608847
596855538 997765198
350325923 438158073
948348061 111947597
690548538 62939861
995421364 690535544
882849357 940486398
11191188 508929779
925241757 702367294
976356140 836420
598353073 21916676
298282408 14575703
966136987 370347679
537691715 694105942
677088951 737089356
747649260 592231338
736662738 61143573
476260310 618893834
787983646 62621818
867789477 751462760
453081925 61305448
89435180 235093612
269541568 244897449
278899656 883594597
203139085 690459195
657799134 362440701
476323870 432817054
470295882 580861028
455735047 537031475
514200974 216627391
304750750 249444563
514520198 717255759
74495553 227933878
215790593 396575476
700350413 760727569
205897362 567117752
121706563 252572344
650186454 538498242
773121549 321270037
18469340 829017677
234057591 699627250
136994792 970096550
214097702 969191205
562657512 984889721
347089446 880441333
901887902 45774069
827105575 957378636
980372106 538908448
26439753 622376564
308588926 851003418
844526631 413940877
873986457 861430853
861969435 171776152
707562900 732393019
449427131 581415781
827105575 957378636
321646485 892899410
409286335 237832861
976857944 363072979
5647126 271854286
196107790 234030298
134261131 121225495
89435180 235093612
112047763 828941950
11202075 65411951
847512906 693401308
416504521 105509741
395955079 471563059
838990756 125470665
479617854 641623929
844319421 892570623
534633645 691075488
216778677 72621445
814325394 765755981
155842962 691969191
35023736 107878215
420386623 726997110
654078258 175601650
929376814 635988898
323609109 244836314
961056737 391541815
674266353 305590554
453081925 61305448
595368009 803950344
547432850 954618669
526756961 524617109
575024364 717091408
683438313 507224815
441579534 780708467
965713254 171506367
238310271 668027112
374139280 359671221
670334977 210103223
369666235 407483480
828227753 716804681
704327135 497826054
814319685 631775460
555902972 712502956
732472225 919319616
657232899 981077244
739798337 889363587
169786818 502900135
149507912 937067837
675453705 730022396
629890381 293931012
765559949 171558335
442867006 949386707
109902221 622011330
77664074 113146481
333356821 761832712
91977988 956395987
155291834 566453516
297206506 949366660
599327400 949727969
381370257 566612925
19128446 677334246
909215325 95061751
250158710 512136080
176710697 925003028
687192430 594034340
710621497 880535260
775509401 584257295
387980081 770764086
495739927 10912379
962703908 172399713
459979624 441855694
670828874 646981722
368464018 35133566
513944382 220659883
968397620 69391640
744409466 604939243
570815344 869712276
259818093 314684888
116342577 981282229
887986159 154072893
592257436 443911553
748865450 642160040
150727067 226727430
599634371 880481998
218656388 167285774
861969435 171776152
148945378 18649254
538638707 410451717
796015549 845293776
606294233 104766257
609134922 807070584
307466222 422461691
531291964 477067627
675132329 196382595
14029859 348442575
77992424 247697421
345600224 941209819
42534500 609301145
956895352 538945907
650869630 331933562
844590309 813035386
309762044 860074821
770941031 193909327
527013266 142022504
74495553 227933878
386942378 857417896
441579534 780708467
288069946 427763208
418725422 197384067
356417711 876752066
226211654 177954519
875829999 827571218
807915478 893443374
602124381 177537725
784224473 177732403
335263383 14822718
176667284 741424226
56657568 622499243
813457711 150998256
267766854 613079168
882758671 670549876
601813195 502583535
591290977 768418028
928166101 293662818
466053592 789520868
68853933 257004724
783984370 646854587
934692223 172797989
297831007 95257198
544127455 717581412
35023736 107878215
202540656 388374223
18906212 485479686
107037233 308291129
751853900 610631760
918191893 628049942
199817816 988012845
885713102 830724124
434655224 547902928
831203258 456459665
890457160 149674920
910206191 915004109
243218001 288063515
697687544 378822567
298221142 809420064
851577820 570227262
54064295 473234902
34565247 613032698
402738927 195840203
634174446 724991886
788814551 851041255
860965781 121881021
45671424 734863622
982440828 934159303
449112581 480893259
510327816 920454408
166993595 750007042
375387609 795413962
466053592 789520868
466241094 520546563
737032339 255584327
743613834 186671414
306808593 833828105
132387014 76356564
218656388 167285774
981224783 195318472
333792881 523639242
210107552 812111886
154885146 811185867
640989390 533010693
754707932 747471085
435766438 282251951
216778677 72621445
516195487 706772109
396223917 216482578
846990195 68903552
836775099 9236091
152114806 100058736
165459433 305396739
851137159 921021851
884612686 450623162
747392984 445947067
964099420 401729189
730130330 888734771
612357512 73762626
756991995 417052043
177661950 165261771
723293696 980387288
775635982 421019056
180787973 770711824
896261775 991835007
834028048 833074532
943774415 182717920
726879843 331474926
380536284 18272314
167718348 370337038
903753221 779414944
342048883 506347973
272113570 829122926
281382801 854113748
675132329 196382595
345476032 339161408
42890992 837568049
482384961 297576146
889401574 802007219
389517566 584661696
807451449 948193598
571345281 527213549
906135393 458038140
562633142 864062254
518247894 486364952
639085014 636964171
328289251 129691
38368917 234180452
19550824 148726779
29473837 239339277
842796134 95203075
116278978 448321109
196759636 300638761
421675180 941219197
143884240 743987951
543790135 878013710
675827353 26387014
423119596 864854676
277479905 178528576
159094474 548822799
10423385 172501713
500508642 261658636
962809238 487701178
870085169 638264140
525867803 557048135
37177719 271824422
934395557 606083679
743138998 333197474
317874160 648449681
691287705 773420180
454569042 409949911
720012250 987914002
143579726 767560824
878428573 257604498
706275013 76472095
762755882 806431948
103779082 581874207
303134377 109282474
933363439 370375591
870757064 876554220
599031328 484652248
27771250 504793300
30220909 213562836
118070226 354792303
959065593 461470294
757470242 764035828
846670201 372463385
444686794 22322106
189562333 868255260
38050012 663802860
505673379 130121993
390757518 187618387
303496129 368522289
929613387 307003223
956433407 744470711
928766798 431164110
473430531 945708067
688365523 931815559
533113479 68863074
335312451 558693903
903224242 773626543
308630833 929306549
977090863 539216887
264782765 94488402
640191123 646896955
295136333 517901485
598043316 598502093
843131729 303329373
171766316 245533292
553673540 264623467
168616826 993447879
612412028 607456717
216791908 732088513
3592405 43125364
657854734 209101199
858043415 339034964
961068817 522216537
98682373 998700674
521166716 631501265
743138998 333197474
347658286 764273045
307488113 89895024
547428679 360376825
292036489 649344783
148625579 662835701
943163185 197206968
188507649 363210655
388139785 786288661
19128446 677334246
782907174 702104247
696006495 637357768
545871389 86099220
308680476 172624914
653268994 754886218
507141964 820347337
312750603 89952009
371470390 755212433
867642648 577351075
746003203 764563905
106670778 842276126
129841598 208545824
509727569 695764051
176667284 741424226
273446349 82706411
145874223 992659262
717662725 343312389
628501067 66558720
363260414 658580754
816733005 320276779
167104779 408480889
151612022 104883394
579671018 78921632
843593130 386994616
551288327 924507369
607100518 155324644
34440525 588520240
359568514 382021376
646949637 424740536
879337160 464335498
274724312 187992309
821834418 316985817
499786989 157329361
651466361 983401958
772231402 444234971
25970647 899447458
344934606 318379776
934428656 51003144
790228553 461982946
768732544 464030228
961367250 586184610
834592911 633077326
644708820 317160965
783899287 797413516
752045458 375569811
371462477 51927886
569679031 287598777
650632430 317151265
260185987 172388848
45950579 176219646
21809335 851351367
203136881 362877791
781401283 714000442
990142765 59553210
225310256 496125435
240215633 900671977
987724275 239635213
760347400 626741740
483844698 155856498
242006929 15783340
499426819 545817952
540666837 394602788
794571318 877099330
448612538 346252740
641771024 655615029
493475435 127279209
25022086 124432170
910651107 684188942
916899344 7616449
893604393 877493983
213523306 85014651
248839009 512982103
858056765 887101379
649854066 509677918
150727067 226727430
241171565 659735745
364060532 377985407
363092155 327587201
61740951 216614452
909715981 240470098
591797093 705153132
389367259 109220538
841419436 327190000
812567232 334656175
690164691 219762513
40610667 326382829
249955806 126340217
176181336 997168049
671690672 180078151
640669733 203780603
708298713 758093960
857018737 81102082
505929115 189754192
956699646 911731905
979718620 58812833
505929115 189754192
259406321 181060238
553566606 228581648
874075955 385202136
66681928 558786545
803566608 755536237
470491321 195539638
38368917 234180452
539417734 481793772
123087713 560511318
790246168 173896984
139316200 980827369
881294153 334311035
323290262 423459085
620011452 171567861
116884600 955103142
155447132 973465314
644809507 833308023
369197773 975166956
393979550 710611699
130761098 586180670
595124240 128737959
741288003 63755322
797766178 318478933
337207783 672217026
537815367 98160254
709252596 751043470
429457730 305127376
121191687 957156198
132025054 214880467
402960532 941997167
829959109 822501459
698307724 613772288
726246093 800555483
483753017 940114164
619331727 316122375
40112173 241484906
269677709 609735713
584005533 29397593
873477752 429718483
46838989 420861799
149874641 755776809
266515635 634234373
996149439 361859280
148732888 166400768
241926124 545743436
191808236 977786856
40136626 787703957
584510899 841498947
572728418 235994843
310210390 214830134
262420928 743661611
387405008 923707663
454569042 409949911
129746068 297087276
395411519 308736712
165685467 334977701
470491321 195539638
984218189 470198001
970531086 187179538
759080063 501907719
959026074 35085137
818640254 611723311
332334549 340522629
758945069 525106414
795481573 229623070
924195630 113179587
261064780 249708813
406690280 342910457
687598933 997842045
533936520 344015107
75222911 439003607
582258853 836510271
935152674 655369353
209739910 895981611
786692180 302548975
218906881 128578515
523255157 523604113
961068817 522216537
27377925 310846317
591838724 828514099
600315957 79442696
455946406 571871800
247819782 432580365
285005637 882131948
129114187 315760233
890237112 277924769
599881323 790934250
65815905 967595303
26661461 592488249
512676292 680612396
810610727 55870502
534009460 178878264
653706136 693160475
154175311 755607781
919073187 915460816
765200754 210663847
816119439 726587190
236970726 862517998
670341973 805908230
787452209 322669421
923454174 672614450
647377831 557021878
738869384 248119212
108889115 31162246
905214907 860626833
604487317 871316642
56729241 487581949
434997006 725316972
705824669 948304919
102906643 178665839
225166669 127890442
275145375 765920152
289265018 961925762
694848136 906171457
359611830 582896142
687629729 719325834
152666282 559344386
383636002 888880494
49593410 274702072
561191142 151270966
254094880 946272563
790246168 173896984
732143989 307871594
98309705 962731117
778355572 676362857
313816164 64065291
927330406 780736005
707572493 28198570
154974530 80774562
644098557 442857663
840940004 401334230
527102657 541631866
950955226 889505755
810610727 55870502
977148120 806809958
965306794 75526953
867432895 809312819
700852787 715455504
858450237 131548761
35641521 291980086
140571434 792684974
837452282 754517852
78051774 839238567
272727697 598494186
96775203 127570154
538902764 987172073
691248942 783688889
737996822 292908520
812073785 496428604
278700014 437777947
97803004 984389760
355609073 600715847
121874737 603728660
529744853 985430128
501036144 437399381
371272108 913426938
914491953 866642611
566847527 213524283
757686424 95437868
63240769 768984634
661162897 107582886
247960796 125035239
509699116 191309270
840274080 138045028
640669733 203780603
735239982 176722532
892155066 90201313
192412054 240267887
698821954 273890093
880699481 108012440
310017491 148542949
89381094 532955058
623967244 556169515
140286632 452083064
532418532 924075720
215711458 343746106
653281982 6870674
700992022 755752920
302957144 808405015
929548210 772088034
699727741 376835942
950780924 430579631
284573922 557695077
266027267 622776257
586439064 960988841
759181160 989925410
779106086 986851135
647089009 845547946
583992832 506374700
245430994 345816430
468734266 210451420
178202181 18973292
117409344 414730455
174512499 380407781
689960301 870348828
997295922 632865937
755198321 752447032
460583515 611451237
402960532 941997167
722771211 949603286
455870353 404427599
831261105 332569710
43236238 732230313
482803016 638351502
838596497 266295485
924182034 237873136
543112460 60685366
77992424 247697421
403373991 27574831
733311889 831779327
761447281 668450997
483793325 152719198
370046773 513554684
188880923 798329451
192754188 23420688
245669592 596835816
901576165 771989990
376682166 897121569
239693489 887634765
647930303 979072127
564798242 695474163
737264754 765004954
778409824 304649710
486163277 63837973
426327959 148915872
973498676 726292777
797738978 282526878
844590309 813035386
907174794 948843882
684323297 698174404
799845733 771040346
553311515 645227580
740824890 236999482
393091651 539657651
247024710 999946190
493150129 351030355
235211669 53462384
344307733 951078908
320758848 568554385
503663992 653706040
720610953 151862553
349150903 487296535
545253213 628703418
384832049 336471467
650162262 848148593
682174720 66491872
748503873 25395711
808314793 40419097
303956878 28823721
197865905 232875723
515870629 639680997
699821998 739008703
506164471 229859700
249243652 707855700
836903869 403230532
17944718 149873630
493774482 681110837
11370613 949538041
71661669 103808548
846813951 927443331
670137177 447448533
527533913 596475211
408279372 546753233
288060491 625099466
339465695 230090663
390628226 620253495
402899992 426525440
691692730 319795864
399238738 930151358
889035015 993641511
11723815 720878825
847047218 946760362
832275716 542647689
674101564 485455763
698576547 65304357
30463410 67171892
811323017 586393794
119816310 286583582
191915002 781995791
140569248 132875165
644112789 464527038
161148576 237500837
799490527 754828154
33420549 483953153
426525806 837146506
724154971 469866714
402738927 195840203
12127135 10186092
505276772 644443214
244127494 493913734
250378275 909279734
533584907 658142778
262477319 607364001
567151808 994004258
575109394 520964590
496005777 393121709
747123309 962216938
66769371 191913784
386776958 124661709
36272407 213258792
121097900 548123429
538179804 881755774
116481568 556722676
682300119 13859594
508441568 349985612
952558463 158381201
624750028 12874911
259970992 532429834
230498156 800841538
869092907 94346393
963403913 751886048
49007896 384424834
825145019 612058501
639139342 250304492
559281030 902142275
431030893 374578998
989349233 644739315
430404930 438474688
687436749 167167727
997362542 214831689
474665463 452450561
141220273 810787660
493891475 912391397
982958515 701913302
343974454 497597427
410037041 941988770
510267924 76182490
639477012 176900305
730046803 675450942
102968774 412392703
897736886 361067820
163163842 157852142
219965605 759482336
68069673 950101631
995764201 117271758
495230587 961061565
568734672 826132982
829410715 190569024
877173513 212398986
531234994 279032270
316374323 677022197
500204237 13270414
599724213 361848567
298244910 445244171
433290760 261072492
568531742 10161662
480697958 707124154
19123507 573552047
938377486 650239789
485993518 785073709
372925901 253107983
218803969 437075017
261187341 353085718
686839223 195549619
212723711 261591738
703755007 923390909
55573952 253985181
462531601 404143392
812349323 658347749
153906234 876398148
543733496 225884281
902901667 411868578
661723731 243920744
643255991 520477746
818159832 711830967
367763421 73879613
843131729 303329373
581196575 683303079
987821533 668584858
635145074 609693665
766099203 65579050
756590613 749152960
324374347 227983199
334489222 970225329
916843638 669936009
776073307 346195617
253140654 403576345
907158309 338995597
580963211 4583267
290727853 372577893
17073774 496616856
216497667 340377866
900572801 846127258
342613832 988752316
307488113 89895024
198167550 648905945
93941904 556591540
654536548 62116618
686206484 715371722
635858137 105026914
326037374 279530145
408401097 923417550
29808355 160280084
505765770 600047252
990142765 59553210
268635307 529045880
958854732 542902538
647960069 728509562
905228607 878120774
387627495 401535577
348099137 228163375
698141893 827261384
853977334 311750990
270580918 540494581
59949233 748980749
102569204 521516629
141420732 544148437
269585776 46291452
571898112 397004939
29927403 461922031
840964162 686836761
158055632 369847079
986756490 228302796
484382084 286066242
862793 683720239
284660872 458344511
494877571 254979024
477574894 175739000
909007623 463194539
173972346 596905439
397119615 591606279
976298777 302187847
799490527 754828154
786217630 482244394
127774379 694232032
823756087 564402777
250885967 589402422
368356546 413729036
751176322 406590156
891003297 328090594
135025952 19206700
665788983 908792877
473623124 680699476
665894195 400725415
640495142 912194107
780827314 990342671
640435385 199840555
529172948 362084922
792763957 34968963
849502831 911161657
96939642 411480132
252560714 884116839
824588025 357247424
397020754 948338672
662560257 859384375
982986132 317925425
748998235 241945658
841461644 54951882
294239255 528547366
770363253 178974767
58879737 675558263
285072005 269337822
467170495 666510163
979929613 438751463
265354101 572225705
509727569 695764051
990165064 582683089
497449166 613017018
808204228 580584561
667977483 637385628
863707309 81709764
546375977 854255346
448889748 72062550
711189864 236754980
506880589 23244118
507938798 430745770
832275716 542647689
344688805 768897899
305623896 469436155
982958515 701913302
406750315 103993988
780336806 611241600
453658824 140148176
89941200 711855514
394265537 762764601
332938480 680835056
438676959 549744426
399053703 863302521
504811952 753892023
458347095 166727255
163815784 936084730
459974460 897626968
826894163 702030300
803673388 645812157
412660178 217856809
424447142 985698831
176878742 223163015
985113968 313792395
104567462 860967857
765656707 614615040
643188121 703092956
187628376 378269956
374084913 701947153
111877008 316944190
395143436 352733881
950934384 992367676
756587422 856280261
99422766 95595195
991834809 442746233
359084170 172076219
425736988 992420009
101407537 309071420
515604212 618387957
922097 607945478
561486561 557862621
976638701 767212034
751896308 836481274
363843310 85629151
558383870 326423600
140034782 893056432
430857496 427734547
96750836 685171259
731348500 966193416
557151552 516834002
844351784 463907063
431593698 287364142
602124381 177537725
693328770 253728934
489117599 497682073
706965019 847525349
615194192 486553527
760347400 626741740
924601172 685992198
88027644 113945270
488008634 318791490
434655224 547902928
508432556 921329847
123657048 730600914
852035691 295948449
181692990 453462723
770028427 779303403
397819289 824344417
391894602 773726546
866279910 236185003
383417172 648735581
258012307 249997428
10106306 86364408
874669787 596020363
680607892 144324842
337906400 564100261
657063001 663587323
142110310 273205666
887421543 617862006
769908396 1208468
551158894 515984168
971402302 599363454
843467328 126553078
56028579 124357056
236507401 775616637
498996050 942958795
1210685 681687917
907174794 948843882
285032444 405090012
312926074 274265254
95841968 346169926
724649197 773275418
136780427 171443077
297548167 710715401
360160331 84168993
272113570 829122926
746887230 582809990
21197730 55092388
98176646 201413654
476447293 340222414
720739317 804322359
919415000 929839245
110007037 206663531
497869518 135541842
658887165 164009199
816708945 769469813
439194810 33688657
931967782 167399989
605454559 116423819
778574239 933854986
190573988 342278233
975189788 80446628
51999064 586637861
309991896 16801918
27771250 504793300
747640681 969420988
604487317 871316642
81258271 250691267
849813914 472197337
260674276 500996518
492083075 972032587
529018929 868848290
104567462 860967857
679226652 387054411
491754486 341304712
438743829 650180883
900572801 846127258
153739286 260499143
704951174 797520719
963287174 406691466
443178340 478265939
175283837 197001308
279413114 442949299
443714178 524822478
835008310 341278999
414666104 355443612
598776785 861647739
404504393 56406617
513406927 413536462
348436076 48446032
377645385 824539911
723949460 872514929
463604498 912713244
145571140 615742715
677156099 680690223
363462578 786953323
404648067 445285114
183755196 312158864
604194372 699921415
84726381 80288282
339720866 186742126
678253057 86016266
8439630 360386490
456081562 793782741
570562206 156805770
611763794 129178192
96129102 182846396
47338920 777055967
883223407 21901095
821386498 147415207
37935179 602500220
995833764 101804145
482294774 774065311
867507799 190891468
238403958 461350676
394556328 29817386
642757860 536580038
345656092 618177516
53429127 256943669
949598629 402629311
816226004 430883387
137787890 269880036
580390546 894544312
503703654 273503091
274773737 119394237
770620846 954962225
34857359 975702953
134684043 232982164
121085193 742461711
379211365 205467455
148927674 921334495
739619534 210015235
965418075 666800161
69190433 400367097
179722316 439819420
435689880 63130487
166974822 218463917
525342361 502413126
958232626 288373385
308884605 636820032
331841530 959584469
863008260 427414570
69018680 26636372
913947775 89739534
364463879 501024635
545585615 957516996
234311059 839761840
518076581 605950090
810642901 861403932
708741427 766082802
281148716 675645274
811511236 933894029
88075982 637707953
183253914 818538918
355309969 493469394
498760849 365332488
399604999 266209793
833958665 44687444
200044507 672982265
457605027 184527953
535755034 302538323
738443556 500161413
804616172 688564781
894191272 16245292
594578276 830418218
321221072 258183816
837452282 754517852
435410156 201682410
49160524 797977499
367536915 112320771
421639445 792999695
436433354 977792529
705405409 543421343
472232110 211781372
599921480 63076887
627523656 798729154
241865374 704879881
686050177 668868844
569533044 223056110
250857726 664441469
808830002 606600522
279381759 748432233
309755866 312896734
154872894 89514538
813266349 458008919
800683212 251984213
675132329 196382595
43607930 884172282
241565143 865619066
525855917 114482489
804770156 661321362
786545634 957851286
594962611 221936001
676608754 168338072
547902368 166005438
16078169 264896927
463563000 405779269
126142036 90938924
480958543 121280180
486739373 590066202
562834125 328094564
437816365 905752954
826971292 187127436
350615680 424075130
873873730 633905012
538254560 596443966
587354320 954385267
188871710 825484487
118403612 520625825
88218173 869543204
760979429 675798968
717646766 509787744
363758537 202203103
916146109 238480591
440432437 991894699
526161122 191820367
762024976 188659448
241913592 669674512
936552094 328966837
275486582 386694064
118397899 488607811
538723176 940361091
229752390 332050384
818456431 376226470
573327528 37981863
405607581 54132991
158699902 174268652
2139845 969370858
492632241 212458742
199804595 314464763
306942584 577102597
671909549 943199351
716967340 533957056
525855917 114482489
468126597 213276568
443939901 29120297
389883025 614753872
267767694 166976541
257574019 636127407
965785379 865157475
685162453 488517248
882582872 758350111
227269103 239158347
368734971 633198047
236737360 103433509
490032160 381099193
187288030 469398683
212244543 231384050
591298446 542397483
591131173 606498494
637582257 558970469
396349429 325585937
656273965 467147400
208085995 550890356
272350332 514508575
684138121 230459018
972278749 569877054
111696278 253913891
172427180 720568425
858908400 351630914
724351189 214140186
573183078 449380920
803749418 652906285
504986017 267996296
878676629 452114502
530609472 170848016
172215745 920001055
919138403 640998489
918091551 539718089
282329066 587720168
378100477 587423456
593176373 48182973
601826737 957773534
430686151 305861338
516990940 772937654
920217674 356250868
607485226 29443565
436174751 637634765
79439652 132363386
373020182 476268858
440478154 617946275
293604597 853561570
821951885 490550985
81914658 753483266
936029402 10786522
14029859 348442575
788958059 492886191
241653111 482839187
650319864 652826102
79333860 418009856
292607744 853154803
816934585 541475029
551298451 542357892
338178696 942442042
727869504 878387306
314490481 891460353
591290977 768418028
903858917 718653412
551729125 279478331
926930821 32243378
99808059 805688391
473480277 56726852
735988811 453512886
374034858 444275083
808337748 178314930
616097439 363866909
903323133 10290907
98524306 875379032
811592954 873833299
615702718 405641707
473347711 369842929
615316917 872327818
912875581 662383595
153355948 947813325
489026678 770108281
507352729 677545695
577064826 435087371
928683652 470459331
999785003 855735912
440439891 443540896
962246316 854533581
607715197 956300547
595368009 803950344
217093147 67798662
247960796 125035239
493150129 351030355
827943447 552523518
846127561 975459317
857083604 435348316
220801167 898088752
302957144 808405015
412160119 545753683
476502675 575466842
976390685 47643923
899835403 554016943
910853989 84570539
80371749 857386976
955245951 917129018
441808183 460733952
179663829 290559322
425263712 203067609
988400766 129637092
634094110 33582640
868788332 695641504
483898050 812028380
623768462 185121243
442103366 160542735
304502156 501290600
539240835 796813556
655006467 870056348
968416426 807558480
67225286 173145194
86240588 626511861
221840410 395421087
302809105 777719540
832137338 223282349
598316593 653459304
395774771 485030006
717096380 444987612
677711164 906684466
207483083 760650711
193762857 249329664
309034020 200663122
33340001 882206451
364726461 60273776
396650651 782349673
319289941 847044309
992063286 642132919
623104448 829463925
377247937 869735243
538242049 889553458
458965873 653961584
846558877 196402359
397787722 803420831
487663963 274680025
374282074 786642579
12117838 737132995
179820083 987171557
629399692 408358208
516839762 687215906
224922086 116943528
777023812 965828476
507169551 50845015
273787000 479509758
612913879 461878279
817031463 710307353
991403565 589258283
215487934 373040607
285861865 266330473
974504644 449870146
301241054 597779280
137656739 586703520
959088545 157897106
602693354 579103433
222901068 268352280
644322276 765259602
717646766 509787744
652599483 134218345
767305059 492990269
785841700 942864596
201731210 577678722
360568666 62362125
163746021 168422867
935174101 900106729
841002432 359723675
615581639 105344754
820750590 465891693
48567925 783064793
491754486 341304712
911780242 635144356
627573563 921737865
375730491 375010927
711995854 393081470
714585404 547790782
271001686 945973327
324740730 179617331
532941243 159392269
347419472 68071676
87985093 882540952
690269660 166939015
874459914 267866799
556292618 984762122
67987373 97246467
936316101 815101965
290863892 483666409
235300354 375578187
221185063 980554048
648786806 466303796
292255173 734805291
171433446 777891137
415319723 133666690
506671814 773030538
924874790 579005609
276440191 353205162
762525700 742607012
692091358 608267694
315290408 229003309
962246316 854533581
757316554 742071574
96400749 745828697
600734932 637272824
675688185 263131748
201601115 304422501
344214207 827414353
21197730 55092388
71992037 788655920
697057133 112967873
831146631 540693703
671108655 894245415
995101483 878101240
685404849 34872084
858908400 351630914
299688901 637743496
595637475 372974547
630477196 317394897
959310233 915619164
276108940 679270984
339322564 43252329
443426726 403909181
912481192 790432212
548905909 239847294
506880589 23244118
105700782 494446386
530171021 32910580
111543290 445943529
665406555 194709811
320712224 931160197
275945893 740274221
88030583 197550433
180701134 298335600
178102193 665083706
771270603 79989179
178770670 525147601
128420201 783580335
64340020 388334844
328571980 656855411
165685467 334977701
971361564 698524176
623340306 362177357
627385461 451476211
83596573 45103909
670828874 646981722
333140030 129633778
992982771 277414372
997733706 997792679
733048838 946271648
148252717 630235393
661676686 617428494
835768991 31496886
85292597 234108057
916385251 581867377
392513530 639950133
216450181 526394643
116003557 447084884
400937956 398936967
456676448 298920643
470678217 245324720
865719065 280844051
628553251 945495775
72922108 31150385
830080809 653146337
284138506 335294775
427114313 161842618
686025731 747373755
924532753 936261174
483460182 638537951
230781443 781271816
493150129 351030355
703859121 890834146
862249764 809055217
134893468 35612120
469392675 769599084
618181546 816137857
340470978 239043000
759796231 207563548
142963760 762063048
92968989 178555211
438394006 448923902
545185683 943030156
212865907 470107561
646643875 31786134
43236238 732230313
137931193 937882896
660057853 13242753
630482388 263998808
90264336 166161644
439108571 479381537
781176505 390127840
113254954 507064043
229281120 648420365
312562903 208421903
661771911 658896593
498849832 645118853
105771154 287504792
363665618 235289201
79316070 365281937
184262053 804183425
951156174 71560184
667949904 298823198
439838616 248367012
98303466 491116405
287728098 896256678
572491339 905033192
160072207 466689005
414221504 928267279
101689543 46389778
825322717 954666348
307637582 724385899
455128410 740191364
184234326 53364356
244627005 476885888
376215622 119228670
573033850 938204219
181513294 671198238
164750516 954242826
919415000 929839245
484382084 286066242
366155128 529684035
172500611 893397092
242798756 66694913
106670778 842276126
872095208 275252777
691812197 243946179
312393475 293081932
915175660 541602095
191748554 955292222
576085224 367284187
440583343 904095372
720511043 599400270
468764805 213864897
122754040 573785767
193183689 497533599
268026615 49250850
864227637 930665936
715185979 376758481
176127988 295582085
555109240 455268257
166905184 441332321
677906010 285332805
628921428 60753224
85879681 774739488
506936209 836852073
146020814 481018459
450612690 275733324
161077856 559347714
677795692 476925660
70140106 595701113
922887034 582866314
413979816 549950598
699439972 353055527
462369343 903595921
932420452 608269268
194187293 323084529
922954895 449712268
384226603 39664696
715758368 869836044
893188976 886033157
425942303 820418296
905489517 787245036
561648183 438857470
943629264 840435442
990344350 380875546
690874475 386413149
156212773 478973324
269585776 46291452
354887494 143392097
98965365 680853089
587384740 865725856
959769335 871262518
317164673 749780673
730642127 216447539
146339357 384030847
18623086 748075280
178173650 179466067
150494467 972742455
260526847 222699409
362297760 300522037
317503647 509229233
306769502 994344243
413422186 538319894
612740041 639048105
705990902 238712789
764118766 61705706
897408766 353063954
227448269 506325106
554566458 371057210
314469503 589395800
947929581 341598783
77142633 728913189
728870504 930417926
789504814 477490169
302957144 808405015
371773209 633859206
308680476 172624914
872256051 737336001
23772634 686889819
260156453 499365732
273079851 900402183
325465642 936227928
441287662 801197626
958508947 820298124
364349505 594842255
131275779 200801722
926950213 112214819
148625579 662835701
443946426 258873241
82702174 288410914
37372028 820956039
827182151 490541434
638847707 594428281
813019841 756894914
672113520 363157238
874151480 250852564
558434967 296677826
223154211 76542274
463095477 823945795
556829928 938734669
162687199 149094456
390610104 12209848
166406288 294997819
418038515 288385513
322803568 832811770
97868414 302457879
540340052 219028823
320243272 300176911
804421375 667994194
900685988 867513497
868812505 284119889
556088419 195365175
918977211 482438631
542615731 941447285
355660914 978869683
812098937 253022101
778885297 126676832
623028716 507439730
588205428 209018351
93186094 761242690
89717890 382073631
205557252 799201214
443895642 614558640
949307443 82391611
851308698 371145951
857083604 435348316
716249404 351587031
303917079 313748097
4175892 758596295
946062947 994897205
252764039 666277109
625159534 988812527
504811952 753892023
558749136 631787202
517066284 204029038
621628984 603724059
107858563 94689486
175811243 489498528
639139342 250304492
722714560 584909843
692186100 921394341
635510949 653146149
419618358 736683747
77593249 302334299
639061054 570878853
290869863 882334291
925711123 377355474
453260789 571611894
745019451 454942553
896430756 920694593
378077913 758972519
446081190 811746664
911407659 368673245
745203255 169230901
230710038 364212084
840008733 323808251
342419760 612639998
233122878 666448681
123118456 446030750
968340757 639114428
644021563 848299696
512271064 143335460
61039734 808954329
373801792 578156913
686468380 605508223
402904416 76577603
80463334 174924327
851577820 570227262
166664732 43902732
157953809 51780257
215846705 817274476
370322853 197367877
985839219 957517607
448739907 590269443
585053591 461201915
464455040 617124900
457626033 104367891
225540324 616906695
261545613 157244193
604026608 706145827
683438313 507224815
112941918 580811966
348436076 48446032
34036012 100299309
298482340 359825845
804331298 450310352
915135973 560201239
753921352 252150849
2934099 668759106
808938274 636245033
453192133 274525355
907688538 810402464
16007929 792422616
684438218 897602285
904973411 182264917
362968311 812168581
662233836 311235676
903644638 492771812
886795864 981187599
750316343 9716135
461071252 228410945
375387609 795413962
215588704 134577980
801575806 361413759
153677586 532897514
672473511 432064733
591457107 794633353
448326779 471491069
389424792 564413982
984537044 911524300
374162484 884059590
354082692 484311592
155971785 73396403
890061240 277265801
389883025 614753872
599272491 903771143
923428821 806795281
311784522 611558575
276969451 539662781
863498097 413664346
844351784 463907063
254392119 329669496
823369052 351156557
579303235 381258960
566228590 137017821
439368654 991829808
921595004 522786384
361657686 40316542
574498445 40182363
375186247 261106744
948572268 148607255
629422665 216135664
917769450 995838234
7327412 168728352
483081540 526804572
60034451 241494539
169624354 189439425
338102056 748179964
510852139 736324739
913625130 124107338
855096821 211741677
931403254 346911990
299688901 637743496
917887736 111302174
397823229 547409188
983663757 960207912
176491807 846484665
121075934 752095790
189722461 549318335
3619939 417673474
894684920 2198330
928434939 475628853
685549047 996241551
200466207 461186079
706269042 832789096
461935578 487203316
371604183 233517666
138440474 930600204
85889852 910281673
605044060 962602419
293523369 958276941
778576789 247897816
195164836 590285687
881880295 32244443
351500988 122164472
77292523 409803327
496500765 799707821
667580188 202669610
641130855 633064395
754729621 620416373
339591122 699479434
656766271 296375367
456114968 500241423
289152095 203854447
651619822 486727289
43249834 629348724
867508605 558219657
738445276 20901359
896261775 991835007
918477159 545103004
95707029 360260546
54601531 559335674
946227379 580512330
892203781 826525265
420118602 764416286
461205038 435559031
774312913 356181012
684271202 258574647
236359548 190518593
910973168 116711257
788430106 904675454
47591094 289355906
256090534 235871443
639339823 167131215
907191086 219875089
875694545 615066300
403091147 729436318
946417286 642234172
486063384 319495064
839332570 215410554
997378699 135451825
142816539 287550383
943525845 553005374
218179194 110899148
26621967 127159839
97925909 987333741
49553680 870992385
158123365 714035394
300775671 585878716
294484456 372787866
991258526 179404614
282298729 122920360
234492300 655167852
191188787 745092880
889254258 135872532
933643519 458641843
554914497 547978388
487577980 730305806
21683884 84928616
753822998 704128348
770534720 946778765
108520979 389481833
676388058 3215747
948855156 871832262
999911114 916774191
494519828 309360409
372354973 230053156
305713384 45330072
765780436 443443121
332778630 415248511
932117256 73907045
264922109 336434914
805297943 777894714
73753304 989864055
136084301 47281063
125714263 811085490
236680201 203304012
280773267 815402389
481403196 727728118
605825313 495997040
82749738 825566186
801011132 648473152
574325710 855643956
240507439 989444524
975097686 478446369
280743437 352949521
822931804 830870932
571761425 694659475
517076888 471149963
464044141 694847887
285642259 218083841
487892846 501898305
60784244 531819764
666682108 418363646
751895603 352991414
912011852 791590447
637729131 670088287
121706563 252572344
908808504 734538686
415492032 904930318
715125824 792428810
819213611 120123871
400350594 208413365
```

```expected hidden
35546915722
```

```checks
mustnot \bsort\s*\( :: No sorting needed: use the O(n²) version of Prim.
```
:::

:::exercise Weight-limited trips {hard}
A country has `n` cities and `m` two-way roads. Each road has a **toll level** `wᵢ`, and a driver with a
pass of level `L` may use only roads with `wᵢ ≤ L`. Answer `q` questions `a b L`: can a driver with pass level `L` travel from
`a` to `b`?

**Input:** `n m q` (`1 ≤ n ≤ 10⁵`, `0 ≤ m, q ≤ 10⁵`), then `m` lines `u v w`, then `q` lines `a b L`
(`0 ≤ w, L ≤ 10⁹`).
**Output:** one line per question, in input order: `YES` or `NO`. A city can always reach itself.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n, m, q;
    std::cin >> n >> m >> q;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <numeric>
#include <utility>
#include <vector>

struct DSU {
    std::vector<int> p, sz;
    explicit DSU(int n) : p(n + 1), sz(n + 1, 1) { std::iota(p.begin(), p.end(), 0); }
    int find(int v) {
        while (p[v] != v) v = p[v] = p[p[v]];
        return v;
    }
    void unite(int a, int b) {
        a = find(a), b = find(b);
        if (a == b) return;
        if (sz[a] < sz[b]) std::swap(a, b);
        p[b] = a;
        sz[a] += sz[b];
    }
};

struct Item {
    int a, b;
    long long w;
    int id;
};

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    int n, m, q;
    std::cin >> n >> m >> q;
    std::vector<Item> edges(m), queries(q);
    for (auto& e : edges) std::cin >> e.a >> e.b >> e.w;
    for (int i = 0; i < q; ++i) {
        std::cin >> queries[i].a >> queries[i].b >> queries[i].w;
        queries[i].id = i;
    }
    auto byW = [](const Item& x, const Item& y) { return x.w < y.w; };
    std::sort(edges.begin(), edges.end(), byW);
    std::sort(queries.begin(), queries.end(), byW);
    DSU dsu(n);
    std::vector<char> ok(q, 0);
    std::size_t e = 0;
    for (const auto& qu : queries) {
        while (e < edges.size() && edges[e].w <= qu.w) {   // add every road this pass allows
            dsu.unite(edges[e].a, edges[e].b);
            ++e;
        }
        ok[qu.id] = dsu.find(qu.a) == dsu.find(qu.b);
    }
    for (int i = 0; i < q; ++i) std::cout << (ok[i] ? "YES" : "NO") << '\n';
}
```

```hint
A BFS per question is `O(q · (n + m))`, far too slow. Answer the questions **offline**: sort them by `L`.
```

```hint
Sweep `L` upwards. Before answering a question with level `L`, add all roads with `w ≤ L` to a DSU. Store
each answer at the question's original index so you can print them in input order.
```

```stdin
4 4 5
1 2 5
2 3 3
3 4 8
1 4 10
1 3 4
1 3 5
4 2 7
4 2 8
2 2 0
```

```expected
NO
YES
NO
YES
YES
```

```stdin
3 0 2
1 2 100
3 3 0
```

```expected hidden
NO
YES
```

```stdin
3 2 2
1 2 1000000000
2 3 0
1 3 999999999
3 1 1000000000
```

```expected hidden
NO
YES
```

```stdin
1500 3500 3000
439 1167 975931
320 570 600870
241 1138 297330
516 1204 555150
699 172 67005
915 346 633766
767 242 963239
257 123 268406
299 767 994963
1227 509 908707
1257 826 313632
37 643 304565
1307 1400 936558
1057 306 507046
663 916 492414
1256 969 286433
1140 918 31014
1319 656 953335
578 429 890283
1343 998 937549
565 313 35453
487 513 134119
238 210 890296
325 81 583546
1341 260 566119
749 1334 777851
897 1371 678913
324 1335 292379
1140 372 683131
384 481 720400
1215 1394 41904
1221 436 968504
783 500 513072
620 217 415420
1230 23 554775
538 1137 165441
994 646 198004
1312 249 605298
113 155 548877
220 420 945973
1272 1063 90307
933 1224 38694
987 1401 584217
500 605 248490
407 1389 120824
1297 1306 889884
339 1424 609726
802 1322 900667
990 1193 229506
1426 1036 109875
1044 1342 789945
141 1311 242502
350 1026 987599
1468 1051 261520
1326 526 817655
228 1386 472105
25 37 587482
1488 1262 125381
1196 559 636987
901 556 576463
1051 883 882583
172 1447 687642
71 1104 877100
498 252 39672
844 1407 187604
521 408 873875
644 1177 496805
339 271 480167
208 583 523445
488 104 210622
713 279 513208
668 588 833220
1188 1425 755199
1198 133 400852
1156 1047 258633
282 223 992568
398 990 874819
646 619 139421
604 1129 264556
1229 471 563927
64 1231 723879
1318 517 270775
1367 1407 364932
1138 1400 392039
1180 845 177
126 1057 24870
1398 307 258536
1154 762 12363
1033 1409 181139
375 946 967798
752 742 83009
332 1343 41691
195 945 679349
1190 433 980612
628 925 270020
979 396 347887
1005 854 208800
1402 24 139362
601 1187 824628
717 190 620020
562 1056 996186
489 724 748006
1035 197 683066
1411 261 569766
546 1452 17957
1377 1430 690774
275 1093 342250
86 1187 691797
655 1474 209460
1076 282 519309
885 934 141551
411 446 73756
433 175 944453
1382 1486 893330
620 682 54977
858 111 193472
518 1062 118935
582 300 724433
438 912 64510
1265 630 376184
1481 568 330926
1255 633 15525
1329 481 626551
554 1404 68087
332 328 996679
884 164 994412
513 400 193385
360 532 545196
999 179 927954
830 1056 893736
182 263 232149
896 341 396666
1460 1026 608733
992 849 173776
422 1108 682584
1381 1366 87545
896 531 446963
542 857 580818
341 402 571382
911 938 207146
843 1098 356383
181 802 562660
126 224 172772
673 1176 822424
1002 1313 358166
1348 474 434788
1034 248 949890
931 1300 909156
497 998 259107
1177 68 739204
983 1488 741386
1153 414 733962
353 475 518799
971 196 841223
602 1052 631808
983 900 194710
1140 723 74168
923 263 869852
1277 1077 420321
1119 624 127345
539 881 164086
1107 388 984641
602 7 148529
76 928 268850
368 64 997626
692 1379 645690
1222 801 953636
1082 371 899102
494 269 891959
248 1046 681282
299 958 72967
648 325 153467
774 1258 862401
544 529 251566
1222 183 442727
968 1040 768274
954 994 591475
354 96 13341
452 223 932693
63 1382 66922
1155 447 859861
229 352 997886
612 1042 873607
1125 1300 988156
1241 742 713993
979 67 971414
569 155 418733
779 527 575629
864 612 667197
1467 813 884281
1021 1238 185951
730 731 138626
145 990 764683
1118 658 971944
1184 862 655601
63 332 821993
1377 987 234387
1270 882 781780
410 112 138113
640 851 174916
1215 251 503383
958 290 607157
1433 522 646490
1379 1423 404650
899 1030 954986
1100 935 377965
431 1277 17557
575 583 589036
1083 679 392364
9 1292 396397
1324 126 696797
875 439 593732
473 1466 779946
938 128 482015
1012 424 120340
1148 1438 653853
100 1364 604871
1309 1021 132568
955 283 21227
327 167 338986
98 872 450038
823 1289 363615
905 1418 10852
444 1409 327729
1338 1119 346326
1228 874 745319
258 1103 40596
1238 297 686951
103 1404 366603
764 678 105222
421 1282 389089
202 544 209800
1244 1027 739108
506 1099 316883
380 124 32237
1195 862 813676
1383 340 300496
503 1462 678400
64 209 96948
974 94 936993
763 507 150770
133 864 225463
610 34 828319
740 1 39523
1053 1412 337631
1386 1273 260173
1464 301 742371
31 1144 187869
975 824 135165
147 521 558085
298 179 397890
1465 416 430929
1450 1404 856364
1055 911 217347
402 207 605878
465 327 896570
1036 1139 850818
1451 1042 364869
1424 1189 359362
323 1418 773234
936 775 872489
44 119 47375
1426 390 881506
606 221 839561
1457 841 707843
886 1208 83412
159 371 276688
626 121 534631
1086 31 506641
1079 4 922336
12 597 334668
662 1356 558459
1392 904 821238
1 500 284400
1380 1135 738195
98 39 716573
905 1029 51633
489 132 835445
1220 228 142008
615 835 807708
544 356 537954
607 408 203032
295 1254 591240
573 487 616955
349 702 315318
711 1056 4793
727 735 670463
573 733 596643
428 205 714024
634 1163 81248
1336 435 322818
1138 1341 377464
1061 285 673226
537 1105 720730
514 880 875403
447 230 399690
736 848 641794
1158 532 751068
341 934 109941
1330 1154 227536
1008 40 435290
25 1158 330795
1403 1415 255712
736 1023 608522
1277 1484 488753
1109 979 499279
1346 477 670201
713 759 811904
1231 336 730233
985 1363 500414
993 1315 189957
74 1229 408924
1006 1115 149095
1040 932 912195
1099 391 73331
885 414 597945
69 1393 45452
1113 438 635952
686 54 415321
377 1097 536583
118 249 909621
436 1410 168288
1490 353 565293
1498 1241 862376
1280 1363 478385
882 841 6001
257 207 407874
779 38 482366
1121 1311 206323
54 413 437906
1376 551 157642
1062 534 447547
1460 21 22251
736 296 908525
181 1463 364545
733 839 314306
1009 868 186197
828 367 682750
632 645 912712
624 453 363461
866 1203 189535
1090 34 532697
491 1098 240905
878 9 524377
51 596 850076
923 1303 831536
416 670 11653
685 1254 44660
1168 1434 887260
1005 1121 919684
1001 1494 892528
464 916 445432
1028 341 441273
1364 1146 603864
883 979 152748
562 1011 596753
944 429 92468
1054 862 799427
348 1471 125224
871 187 293482
1003 1469 67122
636 1179 118509
1413 835 605199
792 1017 673917
468 1472 327412
884 858 470631
793 1441 763081
543 820 429165
872 1276 851706
501 1491 108898
230 1115 740833
455 1335 351005
465 952 286127
1293 599 397756
1155 320 710773
35 233 53906
1258 1250 604282
1422 53 575593
862 1221 412322
822 36 753974
1318 797 844867
326 610 351324
98 574 217688
447 305 679944
809 1087 853493
1490 531 223290
379 371 635318
1270 753 494763
846 612 83861
1459 1257 99368
89 1035 496615
672 732 373426
932 998 6613
514 394 809617
1364 1080 120796
427 1418 339920
1263 981 55376
892 793 440468
203 997 70158
675 1172 384551
1420 483 837213
138 611 714875
66 921 524062
785 1203 66953
284 694 83828
981 474 555402
1346 1289 130804
565 611 30917
653 52 396575
1139 32 92323
1285 1423 923404
838 1410 188124
122 374 201586
448 260 647857
1046 1404 940567
1310 568 165372
398 1385 700891
25 774 339339
1232 651 945272
652 793 467141
51 1241 437235
619 59 426479
541 909 721432
1373 689 230176
1030 480 872721
1049 1256 711747
101 496 706780
225 507 648460
313 444 265259
1357 1457 325942
327 227 902485
158 1172 179788
1356 159 567221
1424 140 173807
221 854 820355
210 36 882592
50 1379 494621
1482 962 170825
602 686 352957
659 1467 897925
468 1274 658782
864 851 474395
731 1468 973715
396 1050 572571
206 934 491843
1221 226 171539
829 737 131007
583 721 857969
125 571 855358
74 1474 961054
746 1498 754951
208 853 114730
422 171 922307
244 1349 591173
490 1065 137158
525 1423 21606
554 1081 119706
1427 1098 87255
283 1390 468914
823 68 544183
170 902 516805
546 18 843882
665 795 164277
769 318 689860
904 1171 992637
1255 1237 27117
1050 892 232942
944 885 463454
1068 694 243961
984 1214 49894
594 1478 590910
913 1099 772288
1314 1448 978906
190 689 751975
995 1355 519852
222 251 405227
1286 592 132337
1151 1230 696231
1454 18 500432
662 60 998064
1004 138 917510
1410 449 465174
279 96 984553
52 925 384015
746 1341 980086
87 864 820707
1098 210 676856
327 791 474769
1037 168 64941
461 168 712633
721 58 853530
25 168 923717
1042 1277 817349
1147 482 534996
1018 1061 22195
389 1043 963774
983 1013 278279
447 225 852388
283 795 480104
625 383 584960
619 895 305620
1027 957 441356
704 1379 406226
662 1401 873867
464 763 960770
497 93 131327
1297 814 291772
1294 997 885004
881 296 80866
344 186 969252
667 481 825695
685 742 71513
348 7 304379
744 795 217074
1430 663 878539
69 1161 747403
1142 178 520010
294 1260 233237
633 958 776396
1220 1409 705825
765 634 950686
903 787 548137
725 1412 512988
787 187 888574
1490 876 860961
91 448 810249
279 312 856476
693 453 877648
1463 882 241362
518 1280 253302
1337 1181 291754
471 601 838356
633 1072 805825
1271 1494 932482
1061 1054 689034
86 260 543269
1337 256 152887
720 229 88716
1159 966 47517
331 998 499268
195 1123 586683
947 1291 28580
1156 204 994476
1389 847 414628
4 1482 881902
971 489 161911
1060 1052 898429
1215 1340 772636
1181 1058 929576
115 718 133860
46 127 21545
639 453 201049
1292 333 39463
986 1459 802543
1318 868 90215
1449 444 462571
1176 1232 498073
402 494 768239
572 1473 2889
612 337 895922
134 1096 788299
867 1241 596530
1040 1276 863192
1485 189 781570
1307 72 466861
133 322 238280
936 811 839247
561 793 191219
951 1116 282082
1160 1046 557757
1438 417 427176
318 533 470633
1165 552 631745
1376 1386 129951
1484 850 837884
1009 1162 453856
20 881 132746
345 449 92910
1306 145 305548
1362 756 580420
922 1303 472808
150 1332 641013
419 485 920392
286 706 551562
651 648 750596
1106 1312 449758
1069 1174 390626
1252 1443 585373
296 860 826661
49 1217 195274
951 1173 478486
868 101 930902
257 334 68077
369 1048 383227
408 904 887783
691 789 39591
710 550 485842
228 1092 391547
189 1448 5150
253 1215 168105
218 1332 623791
566 971 917565
414 606 518378
709 1451 892949
1179 418 797049
434 1182 263372
454 120 158759
402 1203 686543
298 513 611430
305 304 527270
269 679 147332
1090 550 532524
639 1069 117702
1469 1118 235464
1007 1251 341430
1000 54 13083
1292 974 297607
718 1134 380978
808 1336 551928
1339 158 1132
192 186 375278
3 1428 975783
813 1002 641744
770 760 310232
1213 195 363614
58 1124 83811
676 683 620222
1455 508 975299
30 263 165956
1452 81 217647
1307 598 167958
770 1477 458485
262 12 82939
1215 942 457986
817 1033 74138
535 25 991271
1401 1491 36781
385 473 524932
647 1448 77869
281 386 366989
869 66 676747
50 404 375609
612 1264 53210
1131 10 526541
1005 346 196321
1276 1372 588792
1227 1122 438293
213 838 573360
189 952 887844
465 352 855566
102 341 159113
1051 1236 772022
1013 1194 399061
1007 947 92808
381 207 775758
761 607 613969
177 229 922625
1220 1320 738340
799 746 267853
973 1108 603353
431 1386 992599
1067 1425 109614
50 1493 784390
828 5 830954
1080 1260 331109
46 736 152945
674 1329 592399
1057 113 273619
305 214 287497
3 1191 560491
772 1226 136383
1472 1457 652160
486 476 577171
783 1238 527243
106 1076 438332
1369 1464 41176
237 267 403880
326 245 778765
1039 1497 85205
534 781 74325
6 1322 824329
880 1031 240032
858 125 812322
1433 162 436324
1457 943 846434
750 172 55356
192 1198 672544
234 59 723673
850 934 45477
549 999 90202
1418 1158 819662
786 604 679943
866 1113 537427
1316 54 399010
1336 1040 802429
564 517 126525
1006 811 358274
994 1054 297734
752 1233 1913
325 1158 350097
1248 1072 258549
472 1393 265121
1247 196 959626
17 671 62388
163 910 637853
1079 762 819401
953 8 815310
1139 209 452036
278 466 59289
874 1473 987074
651 283 793357
234 46 1295
1294 1472 806758
520 1091 105780
1071 370 855305
1010 1107 49926
532 1490 238305
261 930 974443
571 1182 836876
1352 1166 691041
467 291 736222
861 1171 500704
521 190 998271
128 1450 629210
407 169 393406
373 1468 528967
326 528 384698
1487 1260 201687
839 552 96214
445 465 622646
1266 393 554646
1446 724 973375
392 469 589747
323 244 370933
53 1428 692977
1136 300 990763
1322 832 977863
540 1433 323870
282 441 701479
181 609 881622
852 336 163024
1191 327 614330
1159 1218 427746
709 609 839467
88 1396 885542
474 265 543871
1353 320 85338
5 1206 396942
209 191 894044
562 533 648528
1033 542 917076
496 607 676397
1223 1410 154632
620 714 806067
1408 704 707626
465 350 200842
1311 187 534839
1013 1049 929410
471 1277 106113
309 630 764831
1177 42 605720
544 1153 247161
457 1100 62304
1144 918 410992
776 477 729470
1273 1414 156688
1063 1015 844761
408 701 732951
1357 1142 13492
1075 494 526999
991 1455 362693
180 99 153675
397 1237 411635
16 536 622708
91 326 817213
826 1417 639701
880 1266 411055
1406 263 10452
1323 443 186781
15 1179 66932
388 760 587715
503 755 460567
908 654 599094
1101 16 501628
1203 562 873809
1309 1137 930598
1480 1320 484905
560 674 499339
1408 1477 687982
676 641 886728
1498 541 601050
415 461 45945
1407 530 290520
1448 1230 210493
765 1250 344377
134 752 98314
538 733 432787
1310 175 112731
1126 63 627928
825 428 188939
1216 300 467541
304 534 687961
1372 921 550211
1060 1356 314368
1385 114 391483
1064 1428 915574
130 1424 182911
1000 459 529170
1271 576 662217
292 500 288876
560 1412 845266
742 1274 697675
634 875 811006
171 974 246463
666 684 35037
522 1394 95601
153 257 338701
1459 116 304982
1478 5 703829
56 1217 279512
68 1200 803895
122 1288 347377
1328 669 90445
608 135 682893
582 915 18824
135 633 741879
592 92 210570
1179 168 485055
1156 569 375850
940 622 332244
410 692 680484
662 483 82273
123 777 179173
1130 406 324567
221 973 335382
1473 330 579929
674 870 802368
65 1318 953247
1252 1296 340804
1231 970 211799
1126 936 363427
671 404 499732
387 1454 262320
1287 473 840356
1309 399 128535
345 1426 256937
1416 463 746375
1354 826 173083
28 273 216658
203 1092 45568
1274 1455 403392
677 231 441092
338 68 220397
641 689 752135
303 1108 779981
1364 214 484652
1500 249 48815
739 932 727997
688 1492 330564
931 208 240354
654 735 703921
474 1323 669206
631 1057 377410
1409 294 527347
590 384 562525
709 687 152413
659 839 75130
551 1060 196859
1310 1455 698014
424 1005 811201
1180 497 108204
781 116 460835
1336 496 604213
22 654 930337
618 921 530262
801 1004 572289
370 1118 873297
174 1240 295964
301 124 694761
94 315 265912
1004 621 828060
1172 1353 948239
387 814 499634
416 210 632194
244 936 512946
1498 200 210383
801 459 121294
1437 890 221831
628 1085 731824
1324 135 776298
1306 474 928940
1005 217 291112
602 1000 896241
651 516 506264
1440 1007 222494
495 1273 886469
435 1007 11807
597 1289 685761
221 506 513086
836 27 420643
899 1418 230830
768 1217 655705
370 718 100022
256 757 929072
1366 856 119540
1234 1163 268432
1265 81 106082
744 912 650501
624 379 89232
100 769 665821
460 1428 812456
178 1267 493919
944 1377 394400
1222 1319 739963
1488 467 711035
1457 487 650857
867 1167 538032
701 568 55018
1277 1155 436610
823 272 85267
1185 1035 582029
860 855 34514
37 953 630173
795 220 504319
703 1200 390380
738 1375 121240
198 1027 125414
291 648 238341
733 34 624434
1266 319 844519
1245 336 886925
1036 1171 901174
516 1469 836121
610 822 288253
784 868 31072
902 1396 750412
954 1033 281995
1255 1375 937210
441 300 810765
1336 1426 589225
1156 583 960317
711 1308 373864
811 1137 660122
71 1359 201374
846 721 324877
1493 788 555029
12 382 470850
1405 623 226251
236 205 223601
543 1027 858293
257 754 615943
781 443 366809
890 68 631576
908 606 240855
1048 645 6286
915 603 415768
1306 1200 928498
1423 526 55480
216 428 383154
1394 805 225308
1306 1234 175020
482 243 744302
685 884 351300
360 1034 184672
694 230 447342
157 200 526797
89 137 539298
1074 93 935803
478 913 449641
470 718 962610
47 649 992635
949 740 312430
894 1210 738373
1433 1041 212571
578 788 698932
931 558 600582
1084 600 598632
603 1388 173682
487 133 272494
1387 596 749845
316 1028 789663
936 179 971452
435 436 950574
1100 711 83761
1350 792 245673
1170 752 659999
520 265 791092
1384 863 363847
522 1051 936237
1388 71 454231
398 355 965544
1159 13 517452
626 982 864148
616 1204 177176
1131 504 163929
366 696 579231
352 477 979699
1142 167 591971
1268 291 677456
821 1390 302537
722 603 68278
712 94 854649
72 610 70389
819 719 228349
484 43 353231
432 327 299794
680 1387 485990
1312 1397 184614
929 340 286967
390 776 938321
1029 632 130991
784 673 566940
639 849 238448
313 110 177798
1488 1403 967766
233 1138 278320
830 1119 237945
455 428 267705
1442 1423 566735
426 1243 104042
393 760 635788
1036 421 234550
1128 1266 674963
962 490 883055
600 576 167530
1153 445 601762
1190 827 152796
342 755 213237
1366 380 852153
815 1205 236108
1147 1484 597749
786 168 524964
1122 504 50458
1137 1317 469237
179 457 188097
1385 859 766015
1232 1064 26148
405 1482 252990
282 488 114115
700 971 466752
918 960 314418
351 1127 900034
40 879 97014
1281 675 628992
1054 1197 701269
906 417 312520
886 1077 560210
1472 598 15358
1317 717 196861
577 1392 866184
1095 1094 13035
408 730 58204
104 401 583356
1094 626 53025
16 918 293498
1120 315 868879
1125 993 927236
1479 190 435182
585 860 661306
1373 1094 415056
836 597 182474
611 841 487310
114 378 47517
1034 1365 326862
738 481 596656
188 271 520380
1110 209 552904
1063 782 118128
366 1460 505251
428 932 832923
435 147 666469
1242 449 254661
689 882 126427
753 199 625022
1386 1319 858351
1426 168 774547
772 1235 236801
1455 524 158865
1267 1149 413486
579 245 453818
1370 872 17908
840 98 391715
581 761 761779
260 1016 89960
572 1068 661929
423 1409 177035
778 409 431906
1025 901 686302
708 1390 827321
592 774 781647
1195 23 925150
424 249 541635
1241 1304 476069
1492 417 977900
267 105 350262
117 1254 244017
1223 771 586280
1296 1252 183379
797 719 294221
220 564 934741
42 1498 164797
776 729 296616
291 459 943098
621 808 879961
676 95 709779
369 843 950541
595 146 642983
62 1176 85522
146 1097 763527
468 501 386275
1353 638 476808
352 228 735173
693 348 344102
884 407 147480
798 654 10994
768 66 89347
1176 282 64068
501 1059 778256
281 794 994617
932 1096 238550
560 1354 416911
45 574 365714
311 1113 156387
1347 315 73547
872 171 380282
812 966 495669
1441 1037 528060
809 463 835967
366 1085 844580
226 232 451897
488 1334 574921
636 930 653403
1170 957 184145
371 121 474342
494 343 85055
1111 826 395791
845 953 10920
786 356 837269
462 1383 387767
1498 911 616681
904 200 495938
771 83 673453
1382 486 201838
1184 135 787174
1339 505 12284
44 83 225648
803 341 280418
469 904 279201
1182 313 393900
661 623 53795
810 1315 527274
638 934 903274
1291 606 28683
635 314 618130
556 192 20865
597 68 520970
1414 1221 469709
956 1172 888819
1189 868 708322
922 429 362337
791 720 877628
228 656 755187
1216 1082 751591
530 18 891241
862 680 988704
643 364 864702
703 26 627613
688 1458 561232
1180 1416 704798
972 60 853518
74 388 750886
462 56 847324
483 385 791470
1170 736 302591
501 734 823824
349 1414 397473
293 491 248946
656 662 602520
579 1453 98060
1174 784 421693
875 1440 604214
149 587 227576
962 595 824879
1314 885 992139
1493 140 753068
1255 227 436991
810 1427 216641
1271 171 41584
1389 1104 871207
561 552 290226
1456 342 907136
1307 1000 733546
700 310 894366
536 775 256934
12 1096 559850
816 1493 8094
334 673 431472
1028 1386 59804
500 188 521660
242 998 863941
1410 893 109284
844 681 633690
485 302 367783
1102 536 476167
256 755 463234
110 1269 109960
778 1460 610736
500 893 3859
77 829 59865
1041 190 266691
366 398 562674
231 457 171464
432 1235 167976
502 31 289539
746 1435 95472
18 1395 313563
1219 658 216292
82 286 490749
808 1371 249680
1435 1361 428613
1428 544 199954
951 435 242721
1022 761 433323
825 787 261770
1186 597 266948
63 644 438495
1434 887 148894
1467 176 364133
693 1252 66363
1010 870 550765
1361 1420 629144
1116 479 590988
1406 1342 845307
1068 193 201099
84 1362 616605
983 977 934244
209 926 791799
545 1244 695568
905 288 734774
142 26 599392
255 890 358698
412 1389 195581
1252 639 130077
1005 650 31320
511 960 299866
485 997 895950
89 870 865523
804 836 514252
996 605 630158
669 532 330326
1148 1307 876508
555 460 270189
528 552 478132
178 613 160998
990 1398 444812
746 90 291993
990 1435 246916
1229 261 53450
482 285 427785
605 995 731815
1266 378 210702
571 475 307336
95 193 639227
855 1059 410632
774 1339 933799
686 249 669719
349 594 213779
1064 1384 90489
751 641 835546
105 23 167402
734 424 576990
1113 809 808776
409 10 8296
557 797 559962
592 339 657537
277 6 466156
1401 342 725660
1238 828 749781
54 751 585566
675 576 993844
507 590 910553
615 270 327518
1250 510 399204
880 1127 712198
1186 571 899444
936 1427 672944
613 563 977957
92 1452 719082
922 480 110280
518 997 1755
1359 1340 461395
69 501 716652
177 122 865233
400 393 545844
475 1087 70477
1394 1028 492556
1294 732 348468
141 80 945626
7 1154 375379
542 531 213767
1064 1148 979536
950 957 449393
1491 1324 304049
53 1467 205930
913 490 843209
679 403 379502
1204 309 802727
36 454 588592
45 1200 949430
843 962 722416
202 273 410021
1404 1143 402844
813 748 581902
576 781 858857
269 1149 91708
840 59 65421
243 242 726864
277 1467 411347
869 1193 826786
548 1122 886781
1021 632 637232
880 42 639768
1423 781 597298
1047 416 911317
824 286 559041
710 553 604084
709 1008 122203
1257 1018 657275
318 789 267381
937 388 148369
995 1499 542224
824 1015 819612
622 1218 352833
850 1442 459904
1222 1147 259002
821 292 927632
542 1163 155676
1465 1064 488985
992 577 127601
517 10 970330
190 819 150223
100 11 777174
815 1107 715084
1009 1127 879484
376 540 920039
308 367 194207
440 444 510990
153 798 693650
1292 1424 214031
58 964 53926
1492 1340 394701
1068 511 225880
241 606 39161
258 391 69428
724 403 255430
1006 304 598633
1104 757 634533
247 186 212380
1152 1460 397825
1390 731 126758
1030 1304 734255
892 1198 669516
125 1384 573618
1468 192 483713
1473 672 958064
1389 229 690970
303 585 558994
1226 1169 502106
259 397 828794
1378 1012 822074
446 9 849961
907 1415 314835
346 923 267347
463 1434 105694
1086 1229 746160
1459 893 866058
723 529 238779
808 839 457013
958 667 312556
1342 535 628272
1352 862 341371
754 870 507687
797 1411 24930
1113 656 296587
117 759 783387
1482 566 866915
252 32 725538
884 1066 890427
1313 676 889287
343 247 420621
169 895 660254
848 229 589579
360 245 384758
1473 31 599952
1263 403 790259
1397 825 632186
1121 853 539193
201 1071 3551
897 479 415451
713 1170 511708
1308 1402 661173
1421 1484 618487
701 1166 431569
600 616 546390
1089 640 978597
74 1436 598899
1189 246 418170
872 1106 965991
266 26 794322
1176 1264 242124
1295 260 735452
678 525 26055
1083 639 604909
249 143 113111
907 702 215311
107 1167 667262
104 437 824863
395 749 406582
612 1341 63480
599 322 52944
967 945 902831
1456 626 640393
562 1063 247224
512 411 977810
94 486 896078
470 288 36444
160 1487 969254
192 961 847598
824 1483 581227
1066 1364 165651
1244 1030 177570
456 1497 578479
1156 601 940888
1190 292 457189
618 954 820627
1104 583 279526
1451 1416 336281
484 891 710229
1396 1409 722055
1318 279 760425
221 373 2357
132 801 932690
1481 879 282183
1364 998 395879
1329 415 77686
1420 1155 844023
989 1011 479371
345 989 543365
430 1084 655952
730 550 921131
560 786 500977
99 81 26836
1176 306 628665
370 480 618581
1329 1471 233257
1023 669 721936
261 410 869947
1080 1212 349137
835 347 503110
1327 311 949687
865 1356 152969
294 506 397075
1466 979 2932
1003 431 730774
177 462 866085
935 1356 256314
1157 1147 957485
824 1162 284813
517 963 371772
1284 1049 836797
221 804 467045
403 1235 857706
386 766 475485
444 460 762083
886 309 761029
950 166 372497
1260 632 247885
400 1285 713276
969 621 698014
1091 633 866088
628 416 247249
355 1149 275987
498 353 314033
1128 48 807982
80 26 210365
450 166 130417
1441 407 602007
775 313 774539
1327 623 762299
1271 107 684823
1276 1331 512070
883 1078 189734
1137 460 307455
1476 369 202429
338 1363 384105
702 419 434675
710 320 774676
93 1062 956774
612 1437 553248
1153 399 332794
676 1063 666451
880 514 690396
167 1352 861713
1483 1408 512911
1057 1240 264929
961 851 358586
570 380 458097
919 1436 141013
658 901 669958
378 845 628300
1181 136 868318
1398 204 205000
239 162 556616
1365 533 703354
386 450 247989
689 590 493504
338 431 496785
390 188 142214
1405 90 626829
1387 608 830113
1301 249 320811
258 1151 894429
1106 746 153135
1434 1446 457146
234 133 711589
141 260 815713
691 1439 830338
441 1488 31056
1177 395 560242
112 315 155855
510 1476 490257
794 633 74239
366 416 65870
219 193 356364
291 1377 241815
417 471 343126
49 101 508551
901 278 99020
426 687 595728
310 1412 582456
552 442 533335
1294 211 306149
415 1310 595934
710 825 583687
666 1216 764604
866 368 145212
1318 1048 864818
949 1461 513205
1184 92 677933
199 732 932441
763 247 852596
177 72 829295
443 621 639058
1016 1385 547902
117 8 264230
926 993 631729
419 451 992938
1136 333 23839
1256 682 438794
394 601 829121
222 635 376724
97 28 309819
617 977 471414
1386 441 484947
170 98 364428
1184 653 184394
658 66 442895
395 1401 605613
1182 1365 874749
741 644 623654
1199 600 500091
1405 203 491166
143 810 864714
1154 1457 439327
862 699 388676
1182 135 560322
1493 1004 939170
889 119 654929
771 660 184728
1285 775 282392
623 1322 47221
713 210 250738
803 1485 244174
747 521 601722
63 1194 475516
772 286 247128
766 701 533813
1023 426 653097
271 785 268249
1377 1212 165596
267 882 69511
273 857 506510
610 920 129469
280 1124 762473
671 337 986181
991 236 372144
735 1349 653753
704 211 657381
961 1255 814315
177 317 899605
1183 509 957891
1017 327 483828
155 770 74123
118 899 490108
934 1068 460557
1419 320 636031
1283 720 361823
1278 1361 274841
751 266 434860
644 294 765573
1359 717 410555
591 241 36393
1231 1315 325619
715 167 884636
32 1341 529954
16 962 257328
736 944 45923
51 1095 244892
228 1128 667438
1439 182 937608
83 1414 601772
302 1384 406334
1245 420 167916
215 432 57972
291 1082 422977
830 91 892620
1237 443 27696
1196 1298 372896
1066 949 287574
1385 345 71191
430 1042 562831
386 333 809267
1174 1152 870546
441 550 468955
533 868 935501
690 569 324584
722 303 699522
1040 1196 34134
845 1338 120015
157 676 712610
1267 469 358268
947 91 917773
1458 449 12228
531 1001 971827
633 1238 758362
623 551 579051
767 1122 502668
595 109 517089
1378 103 448218
237 108 221984
762 1111 153120
931 191 156003
679 1405 680848
1049 318 382140
922 194 646696
517 950 253511
566 985 546546
912 814 715283
292 720 75971
344 440 42259
619 696 56777
688 295 802540
1064 724 575303
1073 301 802542
305 1468 758910
1087 802 782022
387 385 234193
855 48 508984
20 1352 786576
130 949 902218
357 873 678366
1080 834 463833
66 208 704822
71 259 977072
1428 1132 429831
1213 411 192915
1009 1357 493966
385 138 337855
103 880 466515
184 782 198170
33 159 963365
860 638 222368
360 352 878185
1482 1426 395971
1127 424 303841
633 1069 284074
386 1399 404727
244 611 570697
45 1067 794904
501 883 217909
339 97 16668
618 314 859031
916 291 266745
1487 527 950292
14 155 992427
1164 31 68767
1359 600 225306
1417 840 534787
441 757 222228
1428 1452 272116
1444 559 319223
725 680 51628
781 161 937812
1143 667 232878
852 1011 965477
1155 1419 69328
1057 958 960808
379 999 72785
1316 1325 114583
166 1379 959959
405 372 71542
1287 989 198093
175 1325 273497
298 1025 449804
502 407 419540
1324 596 635686
778 1305 962887
702 984 511575
919 109 215407
381 1127 922140
1450 1207 792788
1224 834 818943
205 843 956734
1287 1219 594910
490 157 323659
1240 96 486032
626 854 197855
228 1099 605085
1214 516 511330
1121 909 577935
1454 261 280536
1242 408 53141
1472 779 973737
133 13 997159
224 1433 932830
1 682 722369
761 191 6479
473 734 878862
60 1002 93434
77 1453 682069
1362 488 190711
342 195 714399
434 1277 346826
180 1182 403694
1076 183 585278
1110 1060 377850
1298 223 297030
210 563 700013
1208 1122 506738
224 34 648806
450 1337 761957
440 1230 474491
112 484 306615
254 753 652884
855 378 618384
367 1147 103226
1482 336 646509
222 4 660199
1381 1391 36597
1140 1459 32062
854 144 628921
278 1361 749041
1297 139 276563
714 287 931023
1439 576 906965
816 802 406081
1096 1243 117623
1063 1057 884340
932 704 973240
339 849 3703
1148 1035 837197
1142 53 247888
1303 959 658090
295 431 119690
1478 145 250552
616 1451 326424
1452 1410 517049
352 548 434938
1104 1317 18155
254 210 393677
26 781 558604
1496 989 70339
432 1393 882714
1330 1480 560351
562 778 968623
1139 1117 800964
1454 1162 286314
775 1076 403748
299 1284 861732
871 197 150278
368 1039 558918
549 562 690094
130 1067 870873
1014 32 719649
1497 60 587940
1034 1195 933574
1247 1163 940839
695 400 918264
286 118 759859
869 1057 847958
166 339 629521
992 1452 918091
1413 398 49931
565 1332 859441
301 376 463691
445 513 872478
1403 412 689859
525 990 453161
872 448 940993
1147 34 459094
1383 35 563518
712 756 611578
375 880 600542
720 735 630575
339 40 904280
1275 727 850852
97 651 247704
938 179 370485
1293 1119 71647
1455 19 574070
8 239 487416
1026 810 941902
56 1473 479287
109 930 69035
31 1080 179227
913 587 629897
900 771 628928
1375 374 911563
1266 915 207128
1168 375 998983
515 890 997212
1198 349 585438
331 1431 248262
518 1013 930496
199 738 974994
914 349 702211
1406 560 384992
849 1147 554070
660 197 297463
451 351 561038
1253 502 195747
1354 761 624859
1377 1146 275897
1387 1301 622500
70 1461 478985
1284 1087 711468
775 277 122104
857 1145 850555
720 77 73738
575 1305 520180
1420 1108 882948
1062 1419 865917
394 1288 431198
483 279 633629
1040 941 929238
139 275 990176
773 1477 932705
393 977 293133
208 960 583257
942 262 38651
905 466 301246
1137 117 690665
831 434 667111
1175 1163 668130
131 624 462488
207 164 695152
957 428 608271
1083 19 105291
401 1190 974391
865 209 764621
181 1387 612566
1416 291 453760
20 412 273067
410 808 219436
595 520 836212
1034 713 643639
235 651 636394
613 1082 197463
276 513 757353
1443 882 678502
1120 240 524198
47 658 945093
714 560 196035
83 295 678692
329 1137 457993
404 199 317556
179 944 264126
475 187 93838
208 258 252115
1089 766 769983
460 286 520699
514 1474 418067
438 1380 269035
1378 1263 270784
1078 523 561148
267 1071 429789
1098 1017 136712
407 252 495373
928 1105 269443
1161 1154 59981
482 318 613729
1323 141 901693
1088 580 310106
429 1015 250645
203 1109 895583
27 666 591919
1285 727 921077
1016 804 578242
114 1441 455199
1251 195 747858
232 320 799170
772 1372 285648
887 585 835848
436 904 419724
1378 875 41514
14 283 898926
1275 601 625978
352 1342 757376
630 601 955512
166 253 369339
1247 1281 533038
723 733 268557
980 439 786204
637 689 684757
1093 1143 336036
142 1242 553359
317 659 706135
897 581 398768
1102 58 425146
627 251 263007
727 585 728317
1261 750 368893
1482 1148 982280
697 1498 311731
800 668 496527
332 922 815080
1262 1276 102430
1396 1299 720620
1316 243 776650
833 403 133274
1495 608 67309
122 325 447020
1313 1484 210360
224 1453 813032
817 840 161823
1446 984 524695
988 538 802251
1030 543 112295
260 1206 42143
419 79 586580
1085 431 546986
496 162 986855
1306 364 391358
179 352 546878
586 1406 845938
1033 1336 750209
163 1409 522588
702 643 57042
463 144 270670
572 1357 606250
115 202 27868
377 1252 995926
306 794 874589
295 818 923597
29 77 25956
769 1497 805806
239 1093 187014
1452 46 594749
987 893 82734
1336 54 122240
1101 1257 482931
446 1093 454252
367 1481 561165
1241 278 887048
791 173 646254
264 1406 884861
62 1319 292598
1372 1344 521504
562 1044 38395
690 1168 960435
919 932 747239
1436 140 334730
871 1328 577588
879 767 850716
1030 1359 125882
68 749 584398
815 21 707703
1478 798 552241
1463 1442 408918
314 540 727916
1021 27 564164
172 168 212401
67 1363 390902
894 1470 692576
635 1357 345864
58 326 128825
633 1098 737389
1330 754 832656
912 58 540715
1198 1375 886716
40 1463 327662
1436 6 952980
287 871 175864
1316 513 540929
982 712 81301
1057 430 486958
56 416 473895
1068 1400 122824
565 72 63772
851 761 931627
494 999 14120
1474 76 543526
765 323 488979
147 713 70353
728 1076 948043
441 545 945408
970 508 779617
1100 155 116703
567 705 531420
118 488 485398
780 818 445178
639 238 714290
1150 986 963596
1166 1221 807533
403 909 910112
434 1263 242505
631 1068 886976
1024 686 826717
199 1410 6090
352 759 250335
1098 727 345469
931 456 699338
442 947 909809
360 1149 549320
204 314 952225
734 722 842929
500 92 825493
1195 733 25910
1205 1168 901006
311 467 825164
672 1093 99189
949 1499 15017
1409 1304 562464
589 689 300720
308 969 788440
1207 349 385891
899 327 478380
98 896 146544
11 604 750582
1379 889 142697
817 281 905034
669 868 894654
122 100 846474
496 154 309345
177 1005 500762
796 688 755267
945 609 298921
1345 1203 274456
1413 1423 824256
208 152 527610
5 892 292864
1287 1107 413671
577 907 233448
277 169 811544
529 727 122059
468 1085 71259
1231 972 312865
1045 704 531357
972 30 415979
223 1491 591579
494 290 366375
45 1432 399683
358 609 570547
1072 288 918408
1216 756 278278
1143 2 850215
177 152 627333
933 908 707911
447 1277 448982
60 432 631384
945 1019 945594
216 904 245911
997 816 139575
700 240 861003
278 89 243715
981 1481 161238
1197 1477 773921
615 802 180201
857 489 384079
1490 532 647548
1426 176 225929
1244 103 561129
1118 585 947289
979 357 459234
50 1152 784073
1233 139 535646
1049 519 649130
925 452 810083
1217 398 802169
363 572 824324
681 966 725831
1063 1477 345217
346 1240 706984
997 1375 367285
917 679 130902
713 450 767305
443 186 937117
1104 568 374729
250 932 237965
871 87 83777
691 645 246892
117 613 520908
153 887 795555
891 345 255211
226 38 562661
499 25 700905
260 1252 889462
940 846 26781
414 1275 980318
1045 1248 691461
1003 173 669110
944 1446 38440
370 817 309476
735 1467 526025
548 622 210794
329 989 452126
745 402 350801
1475 1279 423646
1419 448 436128
1458 741 123267
219 372 45510
1046 726 57591
1199 177 519209
70 1460 295091
696 891 143100
188 989 383681
299 326 515601
847 779 797851
334 662 90332
934 842 693720
1452 916 531543
449 856 238834
102 1297 428483
1319 574 241391
686 746 396773
1021 140 713521
188 689 720949
1394 1345 767510
1249 295 918325
1410 1103 882135
1056 277 727520
1024 832 165464
420 1287 189897
56 1292 381660
1440 55 677928
956 1223 60089
1262 1484 822551
1369 233 445875
449 49 256928
245 584 440076
1382 1230 210619
1145 901 928172
66 603 62864
1054 78 937558
1088 466 541409
1292 791 672733
109 1132 593121
792 783 865123
1365 508 148747
956 91 302095
27 963 185520
225 881 596796
621 1197 117847
210 773 892694
1282 1319 513681
390 464 461257
1491 1404 829424
415 880 203370
1109 906 60940
1106 1361 430207
267 975 426258
785 1004 812538
806 874 154012
104 185 780792
1168 1342 294517
969 421 468885
1243 488 627982
1437 350 64513
813 988 689888
541 1166 608347
656 4 924007
1324 1286 50183
1273 649 932489
1269 1047 837737
1278 1260 430335
2 613 884341
333 171 133353
234 510 663761
1174 228 559329
599 558 142635
620 760 517672
1315 1260 261465
667 118 325128
383 841 712682
309 433 725251
465 736 58651
1361 284 309589
155 1402 480135
382 690 917773
1079 1032 926091
358 497 759157
1242 1064 342048
1428 889 378474
214 116 807510
46 741 458825
503 44 72347
805 95 928091
175 1042 292632
359 667 940735
444 1053 319873
1312 90 723818
542 885 585227
734 573 388567
158 102 610056
724 774 535811
682 620 122403
906 806 274265
422 380 748823
471 475 78135
899 1395 134982
902 1258 639329
584 1257 160215
965 38 383675
1124 1348 669218
186 48 997022
48 564 642007
44 1068 420056
614 1496 449439
966 1394 537649
943 504 862530
1490 506 137611
147 470 998595
132 1234 963739
748 34 882040
907 90 901635
1400 965 25087
609 1110 489116
1443 118 682478
1423 13 351950
1447 855 314710
96 610 948632
224 888 66219
459 496 69989
1357 621 613168
758 1089 133671
50 118 985082
595 793 208997
949 793 763823
287 1475 571282
807 487 774066
1133 1151 613010
1466 1344 587413
111 768 494175
567 1491 414135
399 1259 496637
86 1013 929481
900 1001 176622
1107 264 649566
31 213 311579
190 61 667199
780 351 875495
1415 328 345158
1366 1205 932264
223 1029 75844
1177 374 333319
421 58 764321
231 216 896704
1132 3 236754
521 641 41160
1370 700 444434
619 1132 511203
368 1456 148586
1451 1363 834181
1474 105 857777
530 955 211908
1053 1450 765971
776 185 626685
34 161 51322
214 850 850079
213 1221 766127
1162 1490 926456
204 781 296003
81 426 386053
1211 742 762304
537 185 477131
1428 740 798745
965 1275 738461
944 1225 280606
887 199 394055
1175 1110 150068
902 592 459024
108 1052 864538
165 493 194452
641 816 746037
531 341 73627
1237 365 397242
287 914 793403
690 561 657326
520 1144 456816
979 351 664019
1125 660 471169
845 620 435706
287 69 232583
349 283 647615
635 95 540663
688 1240 245160
612 1357 326808
792 1024 882343
597 252 883249
19 1326 164557
612 814 166241
1380 1454 155573
1068 1114 409887
1118 1141 423562
926 1265 143429
1148 565 393657
965 893 867386
697 1238 252662
399 1372 55956
321 758 347545
1368 1243 867311
1085 1445 158613
398 346 651088
53 347 100646
576 573 700009
1326 916 329683
23 1444 124090
1024 1472 343391
206 1171 975875
6 1298 150785
817 873 543147
113 71 572997
1285 742 993165
789 661 526384
1129 592 445245
205 540 401566
1227 4 874050
1103 393 399498
1480 1227 275015
1413 305 492645
1463 581 957259
1239 878 614015
9 1458 802883
899 1090 372664
304 614 631091
894 1428 688024
93 684 952538
72 750 829041
1038 1055 734141
986 1268 537613
999 782 365008
1462 692 49137
439 1424 130133
1246 105 224128
650 828 263725
956 969 613031
719 1183 905655
339 1400 741136
61 217 634434
912 1492 333314
309 187 318042
506 784 78986
780 940 937823
119 1031 922885
1498 366 794158
252 1016 765780
425 928 215091
9 1298 522894
842 13 534435
459 908 332949
515 1150 759862
1359 1476 530302
448 935 838862
1225 906 632367
946 879 591613
257 1317 928432
553 882 516878
257 663 841774
871 982 895961
1181 485 615128
919 310 67723
270 1314 503836
1177 1366 351383
370 449 628566
423 680 684299
1209 545 18528
1301 315 736354
377 247 694171
1054 1389 632793
476 208 758912
265 1087 667444
197 591 895959
1382 918 275485
148 820 629639
2 338 403188
170 59 887747
385 1359 597809
228 957 34889
363 272 315282
1301 1171 695685
569 91 77480
1357 225 774552
841 738 357963
1155 1399 770928
1175 457 803496
812 98 395798
491 152 968315
222 997 103345
1022 624 342201
641 614 826032
977 292 942669
861 737 656654
335 1297 291530
301 1012 398316
169 129 22458
188 1330 941585
189 780 254476
1149 561 29017
1386 758 164206
781 768 315747
998 1193 391817
1261 1158 399560
463 1131 232895
966 1188 591034
629 928 953445
430 860 499120
656 1249 288760
1290 710 600505
1166 741 324224
260 1005 45014
1008 1277 387158
1417 503 886144
362 174 887783
996 107 585654
5 847 348939
638 1304 283380
488 560 169790
1429 738 591980
1487 845 66768
260 784 529678
755 666 44538
470 863 1883
832 985 819622
1318 1486 23348
272 332 197882
56 1032 106607
68 1285 866048
680 91 141346
1086 331 996826
161 1341 732229
1076 1447 987462
412 498 321301
1398 1294 983481
846 521 847570
1130 124 136577
256 956 687981
510 68 77106
170 376 613509
660 195 560674
388 492 215821
109 1303 656875
1086 1024 872461
413 514 949393
190 963 492311
581 1432 718321
718 1475 6900
354 1449 595968
1402 877 428744
73 807 774969
1398 994 301000
1000 889 865285
1266 1423 189202
644 453 264480
96 1041 619528
1160 133 849460
261 431 335898
500 85 384443
1251 1060 553134
594 309 359386
1368 688 820395
62 89 862545
559 488 581637
1433 532 938930
596 1024 266485
1056 422 748611
619 558 769207
540 464 807532
760 1219 416596
362 330 949984
470 1214 141612
685 28 101584
1267 1195 412959
1309 1353 460168
1338 575 493106
949 1179 66163
435 1091 683521
383 730 289152
594 102 979032
62 402 569509
806 488 271076
63 1381 518788
392 1012 558699
897 236 380477
469 1007 124912
603 273 711161
676 721 317957
1090 491 66945
32 24 118642
853 24 492517
900 421 167347
211 701 774655
282 671 560606
704 1047 389926
59 458 227544
604 828 435126
1262 1064 286832
397 1068 6918
93 944 759379
1115 862 679758
900 553 675154
663 515 993780
348 998 633787
1459 288 989857
1047 1363 799255
1033 1152 462828
1097 921 107372
932 817 82312
1072 417 810930
1240 566 607295
1448 811 901855
309 1040 412243
70 311 183773
574 402 70798
230 914 276611
3 144 738090
1089 823 921139
596 376 116913
940 1320 851039
53 1165 728395
387 1107 501826
880 1460 228176
1264 713 73266
1443 239 449352
1431 134 390202
677 547 203605
1317 708 642104
417 233 490061
566 1207 154683
141 759 215761
129 106 636361
593 1441 933081
152 1113 387927
651 811 773726
90 1097 154561
1457 41 874733
1168 353 70101
1469 438 275252
1032 318 249431
145 951 281956
677 636 881061
1054 95 620536
401 1361 117148
1305 147 879290
1500 1174 782640
919 1301 809322
1473 1344 300869
1286 58 314208
215 844 275138
1165 43 387576
432 782 164555
1406 743 708669
120 69 221105
350 804 399992
1478 1298 667786
842 104 501901
1381 1437 203794
1164 221 7914
534 841 71500
1070 800 42553
429 271 792749
489 304 568725
535 1033 408470
653 996 653039
138 1043 692778
451 283 632246
539 228 47130
677 578 221630
706 415 704370
1289 913 38224
1478 144 461567
91 1099 288877
490 640 136600
1128 189 541470
1312 699 300300
762 1098 394680
836 970 404309
1246 969 247879
384 118 191059
1184 614 229465
882 1126 874217
301 154 821423
373 889 582787
931 942 148132
1076 936 251077
207 782 915553
635 338 832122
5 1079 884183
689 345 779791
1446 267 26459
1485 838 166860
1484 1124 982302
887 1277 363926
19 525 739332
84 764 875200
539 125 160931
993 787 638115
807 1263 740004
1291 334 538173
737 264 620338
1055 487 114128
917 500 465403
1189 263 545933
1005 1065 148240
184 1197 686460
683 938 830066
1354 1081 745848
883 402 642846
455 907 415880
222 378 848759
226 644 660586
1268 93 202552
1157 1462 623305
569 897 645347
1479 267 591547
743 372 983427
757 1014 787801
1279 381 633949
622 814 916283
940 1220 236790
1429 794 733007
1062 350 497520
778 112 451421
713 308 51058
1245 480 769359
823 195 165252
1294 945 115324
303 535 597037
566 615 65168
456 173 785512
559 781 727618
1193 261 559646
1299 1366 559667
154 271 990684
233 352 841300
1098 1343 505649
548 455 306105
408 134 611573
791 51 398765
857 808 339394
1076 1407 781972
1304 573 769168
851 338 554970
1432 748 787225
653 359 82023
882 1254 500309
145 109 692457
562 840 88328
1261 127 426323
304 23 778908
864 731 728054
177 1412 974316
299 1046 356884
1361 869 649195
577 808 244976
963 832 204212
741 1294 866031
1438 336 26691
137 1266 659523
1384 433 851347
254 539 976982
720 1241 195628
1163 346 628101
1403 1105 53820
332 369 477533
1014 827 853714
48 614 484611
1482 789 792368
527 256 888223
739 131 60685
494 882 788230
642 350 474108
1005 704 454961
1098 494 400337
1283 1370 946134
1417 853 201765
657 1413 820070
813 339 847248
975 780 607186
1083 517 522677
38 1393 398021
152 966 211824
526 1158 414596
569 426 893125
1477 1007 298293
1188 1083 88774
248 565 89201
449 934 199160
1243 1073 541125
550 332 532377
960 1348 85973
242 965 383129
885 1303 283199
1426 237 515921
443 632 682307
445 763 683886
440 1185 604606
416 1122 799314
1090 1293 302967
1129 428 429293
7 1278 106793
785 1229 863229
707 553 396806
511 681 972029
31 463 805464
412 355 875756
732 1355 734423
1463 1490 259178
462 1185 976836
1092 953 765542
549 790 567605
390 411 36784
996 647 714554
635 1393 849769
872 560 9894
91 108 569024
793 1201 364254
1415 172 507445
251 861 701950
1053 302 879633
1161 649 586877
731 614 348029
1215 314 695191
242 43 192152
1129 1142 89002
366 915 491751
796 83 872662
1091 158 504192
1179 137 678261
107 693 68166
1480 173 264275
492 381 501049
1140 328 936109
995 711 625180
709 1121 812527
1098 989 616741
113 496 378231
381 881 409294
1195 419 317333
1263 950 40005
984 287 705880
1369 1101 532414
1269 1417 372728
66 1329 325669
546 233 791925
1493 504 341056
300 266 533834
39 1079 609405
980 897 638074
647 452 98350
238 994 981642
1125 727 658166
1368 586 302759
164 168 844494
839 1309 598712
715 283 977127
714 104 922724
335 1304 473466
469 436 6486
944 1205 850256
647 914 789062
606 798 543559
496 1345 793524
69 926 463813
1067 1254 531467
1305 754 936336
1051 1329 985047
600 50 334604
365 362 372207
249 1090 977978
486 219 518922
1388 566 858857
1189 368 788289
805 651 800359
600 879 484435
614 1160 831802
590 369 664333
1063 209 960065
440 1427 458366
1338 981 117820
266 851 675147
389 792 110062
612 646 955153
410 891 182656
409 924 526296
57 458 863751
1171 1443 597007
431 1095 254429
1199 45 535788
1422 964 165630
1417 23 684402
1248 161 407587
850 1422 34396
1136 612 373297
1182 205 423863
1041 135 620120
574 1017 584109
943 780 699761
702 311 407865
603 737 260394
96 505 499415
771 1368 568826
635 1007 699857
176 671 955964
580 331 619253
1406 858 206333
1178 632 247970
998 1237 10893
1245 1195 887311
1461 247 900896
161 1393 894875
215 588 509208
29 593 705094
1412 1332 221337
1341 617 442464
1301 841 125690
1054 43 392623
1045 105 654435
1220 421 43996
912 1151 414868
963 353 874250
1137 563 592861
351 519 505962
841 1214 939818
524 166 331229
1452 1383 292931
777 1455 482451
62 55 509252
1075 904 698860
1238 855 802635
443 275 543643
628 1450 916456
1093 1155 525756
711 1062 508983
1151 132 590904
271 809 102236
1437 327 171373
179 202 299661
985 1335 469416
480 1413 870279
617 493 720860
134 52 905786
230 234 925517
136 393 299131
572 35 436660
337 910 165803
1030 512 376118
274 5 546965
109 1493 77420
1103 623 68553
1495 268 837864
183 29 989238
148 1235 939643
140 714 832956
316 926 691062
30 149 944892
614 740 549706
800 1403 696204
1385 1392 832050
1337 205 751739
210 1344 957095
870 664 498737
795 1373 183534
1233 904 968265
44 136 329363
950 234 577747
556 1237 115686
876 135 881691
962 1426 151172
965 687 972508
762 154 655321
757 473 539998
129 1160 823467
1062 891 754403
650 1481 466095
510 178 939073
758 408 177286
1147 154 159136
474 689 347607
567 1160 890854
1169 1053 941080
720 1083 315349
1397 1358 209644
593 901 730106
561 786 235737
447 946 265772
293 1442 540162
1293 147 186709
1402 404 981891
605 436 630004
729 798 852732
291 232 682825
477 1149 503942
1319 516 291794
1360 156 588557
773 221 842509
91 812 950507
1448 1282 460355
1028 887 191137
1327 777 52167
1311 1037 336226
570 988 29686
721 1234 198896
2 921 392859
154 1499 649810
603 829 265507
1418 671 1064
1045 489 85032
1229 1322 414523
399 404 668969
460 422 70253
839 179 186574
900 57 315359
641 170 428044
678 919 321066
448 831 716304
807 1098 474195
1336 1178 370837
862 954 364852
593 880 613229
1078 757 378915
851 691 35569
244 444 700579
156 756 78049
195 351 595404
622 849 609645
4 1490 809256
670 842 103006
951 456 596787
692 973 869322
1137 62 31681
557 712 557971
290 907 647783
678 1174 131382
1320 823 543631
1382 1285 199162
552 677 704712
309 1206 719295
663 1360 529141
1259 1105 801026
87 721 991490
88 232 236205
104 1421 873831
1112 77 336942
1234 858 671530
945 181 119157
812 136 36237
913 1474 975264
266 594 918672
726 564 877599
650 838 189307
1172 1150 912104
994 572 866380
151 719 978946
1335 938 476204
160 460 550837
637 1067 162422
469 131 683510
231 366 407105
901 873 77169
369 677 914399
402 785 664026
1480 832 220275
1223 325 23868
446 1491 378324
602 450 33423
977 510 679676
621 835 596588
902 1344 113242
955 169 565156
1432 1072 76368
735 1223 659444
1452 133 531370
82 649 452206
1343 1480 722142
1331 1280 637826
672 503 338401
314 1372 99043
1092 746 514495
1480 1239 891670
470 128 508443
747 810 725938
1448 387 894097
237 654 531651
500 555 238034
848 911 306323
569 790 971913
793 435 612535
1484 1336 806891
457 1107 567946
412 1129 851948
151 123 468898
471 868 70547
1156 1436 479574
780 568 252033
1180 862 660116
1229 1215 837867
344 602 927180
1149 1415 682614
825 1366 241921
624 445 348997
1143 590 479983
216 168 388948
297 925 465823
1060 553 6923
39 1416 850736
943 585 56426
1044 1366 141778
1357 872 274142
633 148 936084
1323 301 573994
5 215 700012
222 1378 485474
107 508 129088
512 56 440855
936 1130 663084
132 875 959408
1280 925 485213
408 133 937717
1213 887 94497
950 504 69056
712 551 189319
3 1208 835833
478 949 838972
1366 356 138460
160 1054 320671
750 541 971067
326 958 660572
1303 303 579704
152 1068 913187
932 1417 431577
403 1062 908724
11 1210 68709
120 1432 881226
766 1198 146490
815 236 70600
105 697 467062
612 189 309592
360 151 52681
803 765 741789
846 1063 331084
67 600 203766
486 524 306990
1037 464 438903
1334 611 55566
118 1255 651575
1307 346 829096
1186 762 181404
1464 1154 724939
1318 1222 614760
450 636 90719
1060 528 207810
667 1441 890249
840 1151 4063
1374 569 165368
343 509 353055
689 1047 225462
1106 770 140131
66 1291 643598
1086 1220 392342
634 140 236701
1464 403 974321
262 102 321689
716 638 362515
864 22 628911
1400 206 184919
351 676 948481
807 1270 276348
300 937 685609
892 364 953199
770 515 677039
909 921 535400
1282 292 59221
1412 1152 48215
80 1432 904569
1403 947 522283
785 904 109326
836 396 221361
1338 1381 203
146 455 885504
34 380 379878
924 482 568530
1216 1231 446614
624 1047 985179
916 622 124190
350 1091 733093
822 224 19440
96 189 132908
838 1338 872807
543 111 312175
314 196 836755
149 340 464905
1185 311 247316
1064 1403 607528
505 1451 171616
3 794 279833
1070 1052 267898
1227 544 721879
1322 1062 178699
928 726 89086
1129 1213 329037
253 1141 604221
1075 1414 760095
772 41 274010
1075 534 710148
1058 1239 754782
1010 1019 279172
442 893 15595
494 583 320345
759 936 585347
727 1137 564843
1184 503 339247
1043 879 13910
1149 738 82131
1185 1227 536985
1458 804 998632
1472 719 594482
274 1114 179845
310 163 390885
343 330 421696
1221 759 158881
1290 158 89876
1492 701 557159
871 1430 574584
721 1227 150829
110 1248 793649
734 936 410438
1304 247 876734
1428 1158 850202
1144 1201 61341
53 570 459646
698 1044 72567
794 541 976570
299 1281 355525
395 1011 376457
881 915 71942
1162 903 849128
368 133 171135
68 1137 834350
81 98 231397
942 1248 172847
1155 773 753691
1049 1134 103292
1329 346 68644
757 581 456525
1433 450 95225
1141 584 999912
597 1248 888558
113 393 812737
1359 731 146197
622 851 321231
114 821 222031
630 501 476114
1463 1328 829941
249 468 741521
512 446 663523
417 1234 952509
1043 440 345752
481 1353 727372
458 19 272285
1460 739 112685
1189 644 584109
866 613 471505
1151 633 463877
1024 165 368360
1491 737 495222
1418 706 413673
1053 398 9849
718 546 877685
919 137 781272
1473 938 585012
928 1019 77594
596 1258 60221
1328 152 513588
613 325 280705
499 1186 281880
830 1085 101435
485 662 578407
1349 648 643439
107 882 261918
1444 73 110313
135 388 208263
1136 210 31411
583 613 662089
1493 913 676513
1343 95 117609
325 1336 546866
369 965 873859
1347 751 393842
937 989 260005
191 325 123661
996 83 330086
819 59 940924
1026 490 113411
249 1041 562215
766 473 644502
188 1451 975273
167 1226 5676
939 1319 97207
524 1352 231389
375 1046 265272
1352 483 777269
680 350 597790
520 667 616368
1422 466 784141
36 1214 843044
1411 993 731125
144 1054 444367
373 162 363609
1433 160 34413
295 1282 346932
1195 1461 929291
286 1365 724221
455 1285 374461
68 865 270285
135 252 950605
204 77 748559
6 71 927843
882 441 790242
671 1180 262580
88 1309 445532
867 22 456943
1459 401 682106
391 1288 555398
980 1116 276602
576 411 725991
153 543 618122
391 864 221792
575 722 724550
1175 453 198807
1304 100 409250
1061 1263 315657
1091 1141 691010
1473 1464 783717
461 1395 199037
1332 1079 451549
190 340 85113
838 1455 111542
274 1343 739912
514 889 372101
1203 175 459211
1262 1323 860217
1365 726 142360
1040 188 448103
847 1316 573541
821 884 898355
851 619 984470
332 647 43220
355 513 301790
664 818 506386
1417 765 266609
1381 57 969383
217 25 750380
778 236 956379
776 367 634534
1385 608 882927
229 41 332351
1177 557 268447
887 1108 583714
1019 512 564832
624 950 451210
993 1497 380335
1238 1011 576555
1341 43 920199
97 115 773082
572 27 644786
1406 228 570075
467 380 156507
292 1305 59643
882 1033 764564
1401 1269 745265
1414 1384 339937
444 964 774938
1075 1300 825333
893 835 347909
900 1053 915599
637 1498 426874
725 169 150014
1473 1244 571180
755 673 35032
727 773 942378
1382 1042 522930
734 768 1730
433 512 967183
693 1416 485973
259 986 368336
601 376 223791
619 98 705332
218 215 627699
121 100 727366
594 433 624731
1072 887 934518
757 1228 21704
46 295 107858
804 162 375589
859 143 347677
547 538 88360
824 247 632574
591 1228 553899
196 499 438356
946 760 228142
412 108 180383
292 1037 595579
760 1241 420113
397 118 869962
103 1392 676981
210 545 504022
577 1048 112569
979 1195 710757
790 221 447083
205 291 601496
977 1473 475939
109 412 720788
633 1081 615587
228 1034 682723
1477 270 31128
521 96 471444
410 450 358230
1270 1119 411432
518 738 227171
219 1426 25732
453 446 616252
1034 761 746457
995 793 995591
813 594 883508
449 1409 745309
725 1386 651917
1437 196 777613
1309 696 275062
1089 1480 57195
1147 1001 98622
786 706 639649
633 613 30380
1138 239 690168
882 384 182274
1092 888 359547
3 454 665240
1370 100 558532
552 556 636235
354 858 107475
538 142 485651
723 1081 176076
775 1310 808544
547 1461 982181
640 1432 91014
87 1464 562596
516 529 548172
7 1137 263869
1356 337 226883
1094 1016 432334
1465 1466 347642
407 977 74952
1064 402 384247
1495 660 744403
96 677 721320
874 258 263836
1489 691 357935
349 497 248214
480 1319 675512
453 1162 916070
454 1104 575129
18 228 84215
421 379 662326
831 121 990363
12 250 998424
771 510 366580
768 285 110986
128 1295 242297
798 170 295502
753 579 278722
724 120 319729
872 1094 242847
249 468 504304
896 1081 460690
770 961 98410
499 1463 349674
1438 1291 818095
1271 940 888548
648 165 942680
39 1237 273977
1006 3 289414
835 985 234395
154 966 797893
722 921 671989
950 438 896228
16 226 234576
79 1019 907022
164 308 958107
1352 1195 675012
1028 574 46666
1078 756 822017
257 1330 455287
682 545 708813
1258 294 248978
1310 152 248955
1134 955 218491
1430 99 223895
1 263 514640
408 1044 627922
454 730 610883
623 469 540863
983 358 90346
94 1289 892983
452 1376 950361
522 781 309976
582 1263 749938
5 644 437547
1321 1496 331125
670 140 461514
1263 1453 892420
1063 757 5484
1219 1259 544395
1396 102 130219
464 717 423449
411 981 3438
585 1332 255895
450 891 55528
1369 352 687929
1355 1228 390766
1247 765 588891
447 376 495502
1091 908 432603
278 377 246515
616 422 421929
1199 643 859080
447 931 423914
382 705 743934
297 140 171468
1406 360 28883
1423 1395 180564
691 1254 756970
707 250 202423
184 1424 648170
25 1488 846826
520 1186 365329
861 1365 984853
20 1369 381555
785 1138 215066
1494 1447 940717
694 1267 378691
1120 1226 759993
1323 1312 839600
1231 991 448997
1196 1390 341398
101 713 732409
1260 820 455527
833 1129 72792
135 1499 758849
1427 1285 308496
370 271 256178
467 97 685875
1476 939 28243
825 169 843584
237 1172 69336
273 1180 812379
1355 184 638218
1340 17 16677
535 962 567583
639 944 975071
1186 559 223453
977 632 355531
1349 208 388383
1306 1458 590060
1026 788 511876
1332 1375 583006
1065 399 878724
865 1331 63252
935 653 682141
1087 1095 495317
27 324 992291
1153 951 15684
352 1322 49893
906 311 82734
1044 421 840355
1411 1440 326424
447 1416 58072
741 1095 675146
926 508 222227
957 1490 679758
1278 611 822016
523 336 722764
42 1214 224878
105 248 399498
1466 519 486958
1046 779 21020
681 791 661580
662 1070 228176
460 162 349332
317 991 59643
505 108 512945
531 510 756970
1474 858 835847
720 488 484434
42 651 219435
1304 184 799254
596 1240 109614
815 626 130901
1075 1329 686741
1446 915 6067
1169 28 461103
1247 1193 850817
295 1351 708322
724 1169 647547
519 1370 449392
561 1093 13340
290 179 117819
1117 311 642007
515 533 45409
790 1017 492645
783 484 592398
1063 1015 805558
262 1250 387767
876 115 356621
1096 1403 988156
899 1483 521503
1185 747 101832
1016 176 182911
520 1315 289152
1141 1039 317555
766 1487 761957
861 1195 753067
468 176 911446
282 1158 520010
1244 84 731824
465 137 769843
435 1406 153674
131 215 131007
1384 582 3438
96 319 779981
691 885 298293
1104 538 238473
1328 375 623304
1428 1011 8295
821 1172 552995
245 1431 431853
996 1141 252989
1419 1258 625021
372 88 357962
415 1316 462487
739 1073 770928
1264 1343 882591
1148 1036 168611
693 367 864701
580 426 721432
610 1023 578965
302 55 69511
1331 126 153674
164 105 831535
1366 554 450995
735 71 712632
909 137 403808
424 937 929290
992 433 486684
201 875 856475
1078 1150 639700
1309 1160 802822
596 635 558918
998 153 13340
581 850 905664
786 870 392859
1398 1372 713992
922 1202 77115
89 102 196035
721 855 446962
1129 1311 553898
518 815 366374
1135 615 260394
1447 1161 621938
865 1102 247127
1417 1102 647565
364 167 530136
1468 875 104041
1411 1009 512790
1028 224 922884
1357 115 404281
1433 1471 911237
1299 493 387901
285 642 979892
991 410 296299
568 123 611785
830 127 888815
1185 589 959949
1016 1337 725538
1213 814 394054
1200 332 6090
834 1357 941902
260 1094 120796
675 1405 952538
906 1027 517452
156 1125 737094
669 1093 421695
620 1125 937717
664 134 200351
446 311 81955
566 603 581901
806 1436 778765
1238 763 572571
915 1221 140833
1265 435 638074
868 359 311578
1097 1119 298864
269 97 309589
899 1285 117821
415 369 819663
278 997 733838
434 927 387575
456 777 279525
824 383 81247
623 1013 337844
21 145 254476
639 362 383681
1380 1058 490748
100 1411 34888
1058 895 38440
89 163 155343
72 228 476069
1239 1083 977977
265 584 815079
149 586 929238
1264 445 265506
1114 898 788765
1238 728 292378
475 315 818094
1001 1356 106793
1120 790 646254
11 499 210360
890 495 158759
836 848 90721
1178 1090 315657
1349 265 223774
1233 1047 594481
242 1349 988156
1204 361 738195
79 104 510608
1146 1438 881505
343 1125 492310
319 1245 117622
1114 388 376117
579 684 100646
894 1438 492387
883 41 669542
446 1120 107857
54 641 699337
384 895 67723
584 397 678502
583 633 72129
897 1092 383226
706 1287 998632
1084 960 553133
46 1112 173806
755 520 971451
148 792 486957
1402 932 404649
302 524 578478
786 451 951139
1439 1043 28580
1164 893 658782
162 496 561231
491 778 364143
6 1408 135017
186 152 960770
405 1059 725831
601 1439 188938
225 681 864537
302 205 345216
590 1009 78986
850 555 390380
708 737 885542
505 1373 631576
458 627 275015
894 1306 27695
392 832 884562
1295 1350 31056
1472 455 159113
1433 799 436610
582 1389 624730
1170 756 705331
554 663 809682
1424 1064 552903
1277 1120 484409
11 1044 509313
639 801 396665
1354 719 957890
933 150 552241
526 729 958107
267 551 426874
981 390 100646
270 922 242297
1336 945 714875
417 1199 154492
653 1230 365320
672 1325 835847
1401 724 408470
717 1047 71512
270 1231 171372
1033 829 414134
1477 476 953308
906 1195 496428
871 536 901634
214 59 774969
206 693 192915
980 360 373297
671 441 188123
380 951 225463
846 37 131007
488 1256 748611
964 1387 587061
1113 1079 676396
1306 333 645690
1223 1187 940992
1241 402 133273
295 634 890426
32 642 558100
800 917 588608
540 1049 320810
1 1137 965476
452 1112 375278
720 778 545843
602 305 262671
214 906 62864
1344 1273 397472
168 1065 207128
761 524 74325
229 258 36443
302 930 522283
99 520 37347
1240 1396 831987
812 699 375608
336 1009 892949
303 1059 492413
1062 176 638434
4 909 82311
1422 643 708045
321 712 945408
392 457 261769
641 1110 846064
498 1165 423862
550 1196 609936
841 569 48815
400 94 141611
831 59 171104
343 921 836120
135 578 682613
1031 890 884636
1185 754 906353
505 1011 463691
1329 491 69594
1284 623 523360
693 1491 599093
1175 69 829940
219 1152 864818
690 191 997886
332 914 659618
778 410 971827
1112 1165 479371
837 596 105779
1471 621 92909
649 242 879483
31 326 270020
447 179 644502
688 1473 730106
1240 417 990362
169 1065 323869
820 481 958063
827 840 866030
200 792 598043
790 1188 573247
8 1081 571281
497 491 670636
1360 1213 758361
1035 809 71542
1372 1430 478377
765 378 444875
109 342 323919
1421 187 376457
442 682 393656
723 1314 440854
160 1353 786576
862 1113 160930
233 576 235151
896 1408 804259
345 1029 280789
604 1260 818094
821 804 95824
656 1251 215801
975 1220 641114
552 1053 415528
458 1414 892948
1235 598 15580
186 273 397472
749 796 198170
1077 563 648169
488 315 215310
500 1258 225305
717 179 221104
1375 382 59980
147 1059 898429
1328 1007 476777
1183 418 285648
222 342 505251
663 687 49759
729 234 804765
864 83 911190
837 553 664253
89 727 842216
357 1485 346760
509 762 456524
594 579 82022
1189 1013 417933
977 230 432602
628 188 952799
1175 1340 942679
1063 1342 526025
820 1225 692976
1015 291 158612
1033 1102 168104
1123 414 849961
121 578 312520
44 928 427175
226 432 389432
1133 253 646776
1447 440 117819
822 435 11581
644 187 93434
1403 1417 816658
404 831 625977
1496 302 372497
34 857 961297
489 656 865761
425 447 358229
631 287 19097
716 1312 74871
851 1051 191058
837 38 445431
829 1249 445832
994 683 384758
1392 988 727793
1063 1411 284812
480 1196 740512
1140 500 810082
1319 1115 835967
1300 927 300496
1465 680 175019
1166 1271 236801
412 1048 558409
223 728 372952
670 1213 210570
443 1233 965544
1449 271 949686
827 1131 230058
1140 379 735173
781 118 749937
633 1417 69335
1213 792 919845
581 457 802428
861 1239 69328
648 384 825694
1425 343 638034
630 1243 727520
590 384 45923
850 1267 834181
521 844 469310
667 1369 727618
253 390 9289
1401 1375 293481
1485 124 783386
1347 953 420642
810 333 390625
1109 576 671603
278 1490 395477
785 855 956295
1027 1232 834195
109 1448 426478
335 1134 850256
130 1361 535787
371 365 89002
843 73 291793
833 336 478385
1462 973 862401
39 954 823681
854 171 647452
710 707 235737
721 128 776395
118 689 432786
1346 493 846635
1321 164 733396
323 1054 632573
442 808 149219
369 470 67362
606 1179 918325
511 507 2249
473 633 512354
175 499 667443
1074 1000 703353
923 1091 440624
1341 647 314952
988 978 85054
871 203 447019
1327 368 611573
1190 709 865522
481 798 967445
19 827 140756
954 822 651670
445 401 788288
1288 602 746374
913 1411 553899
1358 219 109959
946 268 269443
616 861 90202
801 1041 346326
1197 829 90202
622 1228 75129
20 1028 40005
1396 155 89434
929 558 882039
902 61 558085
1446 1336 138626
1173 1397 349674
870 21 308495
88 478 773081
835 104 327728
1068 108 669110
736 1383 234525
1336 1349 513588
606 159 824627
561 1313 264620
15 141 99043
572 1003 835444
126 140 322817
1312 615 448217
527 1191 532571
623 1250 359361
1500 443 345751
1311 1372 588890
774 50 589225
1467 939 759862
562 1443 380335
1456 1332 394055
3 744 663353
1031 602 982181
1500 783 84431
644 574 861732
1481 133 974442
803 702 89960
682 506 350097
471 1354 382140
972 43 415784
674 119 339339
298 392 72784
394 29 364400
1077 1271 749844
312 1280 347909
1043 171 705094
400 118 341370
1388 149 322281
49 181 533812
552 1178 866914
1280 1047 676513
81 73 705880
1313 1007 693650
968 575 55956
822 604 792788
249 28 591918
86 48 560209
214 841 864810
534 485 965991
1036 1065 474195
820 1200 252114
1347 491 761957
959 764 455286
646 87 137392
868 1380 894097
889 156 839942
1254 402 202422
450 147 960316
1126 1009 289055
678 368 261877
1155 1074 745900
941 1068 812322
267 769 324224
1415 1125 560665
1008 244 246892
73 1012 382140
563 1113 613968
248 728 183773
59 401 427785
326 1247 489115
739 497 887812
1259 361 787174
1224 323 521659
723 828 33422
766 114 804019
422 547 6000
475 480 453818
1385 529 564163
1464 1458 377463
238 617 306104
267 578 158759
681 88 364170
140 352 347641
723 1340 326862
254 948 822090
605 1004 428698
1182 602 116912
408 955 97482
197 57 593732
817 365 639227
326 938 962055
248 1159 373426
58 1104 532693
1192 301 794758
1333 1001 29909
1182 721 450394
619 54 114127
32 1485 607161
822 729 603907
124 116 132568
49 927 674364
1096 827 937823
559 501 940717
770 707 144181
1338 42 564843
207 185 108466
457 1353 512069
1146 760 977091
458 20 819239
564 15 607295
686 1165 537953
800 625 766015
445 229 70158
1431 1467 164206
219 1234 803494
659 645 39591
1333 1011 222493
161 467 263868
143 621 165440
696 500 9972
601 1086 949889
759 1457 127503
1452 1252 807532
864 1180 298669
105 1350 268362
1485 802 125506
409 478 70477
1347 136 607157
803 1007 711746
1280 655 270189
409 690 587714
245 907 345752
378 79 904569
355 856 375609
1161 1414 378915
350 554 21605
644 946 683066
30 165 491166
20 316 662325
1192 1054 60685
1385 17 55018
1491 851 179573
709 1361 698014
1420 247 457992
383 1126 675339
1050 688 831536
1246 1094 180439
649 374 645690
919 773 655320
1026 115 410992
209 536 568725
552 1071 454231
1216 1184 573359
637 479 392364
965 396 82131
79 198 850202
1113 159 69336
1087 1119 495316
213 1146 825163
1232 1181 451548
539 1497 49894
246 1208 599009
850 1175 368335
577 32 448422
210 468 567221
1312 553 499278
560 513 719082
1295 191 397241
641 1139 562830
1441 65 74325
73 1143 500129
706 1365 61341
696 1018 793356
634 181 555150
21 126 500267
454 538 721572
1333 888 394798
18 1096 643598
387 680 682892
1217 1500 410438
248 83 501826
297 570 916547
807 1363 558415
1111 803 811903
146 1306 75971
1429 1095 940767
796 421 952550
927 1500 68076
263 342 511707
417 617 878891
557 521 852731
546 103 542369
292 996 725991
1147 986 841618
1155 904 414134
1254 52 470633
437 1061 761640
283 794 716651
1173 1235 496571
941 450 874818
1009 712 98410
890 1280 181731
30 1346 447082
663 558 723879
364 504 500826
1334 1395 902217
930 506 837737
1386 256 51058
257 1488 760727
447 1150 759157
926 880 820706
445 802 917773
22 846 722788
932 289 824328
627 1441 741219
1149 532 455198
346 228 26836
807 289 381477
861 812 527346
912 1065 884861
849 1044 544558
1211 442 829940
1269 567 503395
966 1154 442362
1219 972 148368
493 30 313632
1312 129 519176
329 957 138746
1304 1265 164797
665 377 11652
936 754 634318
507 288 952509
175 932 823862
804 1171 316996
1319 990 87012
325 686 876508
821 1409 737775
864 768 837737
277 997 971414
215 1126 720730
207 1468 572289
144 623 974443
697 1218 759378
382 6 865359
891 1238 937558
391 73 949429
503 937 189535
1300 616 381251
565 524 325618
433 766 202429
350 1082 292631
1118 512 215650
1160 1437 937811
1276 1045 618383
904 90 802635
1459 978 669957
398 1136 544182
147 1352 393406
422 1184 165441
396 555 254865
574 1077 13899
171 239 851947
499 398 614329
427 1370 584710
1295 663 773233
1176 908 916455
746 1188 566450
1424 1140 358230
495 814 10893
849 247 140732
1306 888 45477
1465 1247 682722
1210 1280 196860
1315 270 90992
167 853 10920
489 524 216658
1023 451 936084
58 1278 364868
1026 273 867311
272 827 64067
1418 1134 524377
221 435 664333
64 1193 75844
858 1396 283199
896 345 339339
1156 1293 454158
537 1085 778908
386 814 920542
28 1161 491165
960 715 384757
958 441 327662
967 549 499732
1415 799 884339
53 1454 329363
188 1188 428477
1473 1238 707625
1167 511 193384
1337 190 868143
786 1016 295501
1143 745 909988
988 542 889075
70 482 299794
340 1432 690970
621 164 394400
1021 764 845938
1449 427 691803
850 65 420320
449 1247 409294
164 377 65420
239 147 153135
493 744 416910
80 215 363426
1428 1039 237944
4 666 982181
1121 1113 103345
475 1393 817655
608 969 506738
399 1032 946892
1255 932 244173
473 1292 302236
1300 1337 153438
1326 210 576990
1020 551 855305
1329 1431 878538
888 427 692146
542 1062 501628
1126 1482 850715
178 599 779790
905 712 507686
617 480 399560
1282 317 500309
792 1388 41175
796 943 38223
1438 620 843134
1270 851 499338
1161 1214 558188
1045 1430 315731
311 953 802429
1153 704 258541
757 1485 388566
73 426 29246
540 1290 692575
1084 1231 216292
1311 468 685608
9 1232 476113
124 607 107464
1077 102 66931
1303 1477 721267
590 1444 6000
1110 294 600582
861 472 599952
899 1060 563927
510 1197 624858
997 378 540662
860 1480 543147
410 1282 920015
528 511 846897
520 1264 545843
1149 1437 769982
1185 570 916015
1124 591 384551
320 1065 414522
459 1489 629896
839 800 165955
867 240 125033
351 936 234394
475 699 357934
77 49 68076
1363 1127 246915
1478 479 278319
166 565 764683
496 290 940566
573 568 944892
1451 1067 1064
1276 133 706780
1481 1083 114127
1232 1209 141346
1163 1157 715006
860 41 632367
945 416 351522
1260 966 931626
357 372 540862
1318 1309 545196
983 549 337265
85 1402 358267
1442 963 998227
630 617 785708
194 1283 996185
1478 1037 156687
957 1208 182656
385 307 835967
1025 106 292931
1168 924 878724
277 676 61780
502 1002 665240
219 1471 22407
797 1447 529969
289 351 503097
811 743 546986
1204 76 602497
380 1425 53024
451 144 381554
896 1334 376724
1467 123 222368
899 495 660422
466 1413 122239
1074 467 885503
475 318 741385
288 643 941585
425 1002 770222
1250 1045 372727
1499 56 960808
1490 1334 917510
258 652 909354
341 1300 877185
797 523 177286
573 641 227543
650 124 179152
86 846 365337
1207 1013 14093
1115 1012 995885
783 450 797893
1020 168 711467
1390 276 861003
605 1190 748279
1423 1363 537427
416 435 62388
1217 1444 923501
821 354 387575
499 1334 518788
1433 1330 560490
463 748 786546
982 766 383129
1171 1255 345752
867 224 764682
1288 306 35032
450 1375 682892
542 1118 513588
651 445 72281
182 1333 199162
1366 771 225461
715 97 495937
182 53 407864
1137 108 747024
1264 766 765971
1 1068 853529
114 1193 531420
1373 916 189897
639 584 319222
1414 606 198774
39 416 994963
401 115 199424
28 698 207663
755 1004 396941
652 448 604213
313 212 864720
778 543 82379
639 1115 709779
168 336 480166
934 211 764992
1423 807 478355
712 74 584890
1004 266 10892
115 1083 499279
843 574 480134
1287 1395 628271
494 367 772957
767 747 619812
551 1175 389925
770 88 831536
963 1316 558604
1459 1409 3623
498 887 499120
1279 1136 369608
41 1297 372144
532 1323 760344
1348 347 993645
1435 58 642982
902 487 550764
264 1374 250750
1497 86 971966
1438 192 599392
672 323 45923
1441 482 15016
1442 1286 372143
1113 1056 846408
993 1387 571868
1402 489 858180
604 1221 210492
619 1306 739111
399 1017 997886
841 1273 940769
1178 1290 168
150 1284 452035
1405 146 973374
1334 406 872477
822 84 926979
438 1310 802726
414 312 505276
486 573 119540
1401 925 275061
791 151 117847
139 162 79158
450 1207 744301
582 881 595933
623 559 950541
1148 1188 887783
874 623 366579
878 286 27696
242 454 40311
1248 1203 481369
301 379 942377
690 1203 843208
1346 657 373864
54 429 561148
1492 119 69335
603 170 478742
920 570 584422
352 490 686950
278 523 797893
1202 392 378365
764 1044 296401
205 824 164970
857 13 535646
783 1166 341358
1403 1339 237683
1495 27 117019
300 829 529170
696 103 881061
874 50 861091
144 674 858783
1425 318 358586
132 594 230567
1485 1188 406582
375 522 272932
967 951 274455
1097 1489 265120
315 584 435290
555 298 91013
1470 1456 529140
1058 1004 877685
1458 1307 292597
604 727 207809
1175 737 353054
737 381 21703
773 1404 759156
1109 119 60684
737 741 379277
534 1060 278482
1399 982 956680
1038 589 127533
1208 534 49930
1351 597 332794
974 816 837197
1455 522 401530
173 1491 527707
761 324 793773
974 927 855305
1100 1210 147381
724 1055 300089
741 302 894096
172 1052 392622
1387 208 995743
275 1064 471169
504 643 372143
986 263 152944
240 68 182132
1314 1021 576463
619 1069 82023
816 172 428743
95 1280 628299
542 653 176802
1299 1352 929290
1153 1427 527274
1415 1367 217445
557 254 125413
1145 740 295502
170 360 710772
256 625 977256
1354 1418 493965
345 398 990162
866 1453 766108
141 864 31315
1442 978 536625
296 1426 482195
478 710 529169
1172 1401 408918
880 246 819400
796 851 238607
726 1378 457985
1497 1272 116630
1406 606 613030
1303 508 132568
121 857 392858
875 59 532697
921 1400 5676
276 79 383129
532 536 842766
1095 887 543870
263 1486 248122
1014 479 855146
1289 1400 29843
793 662 162422
944 280 101584
1032 339 922625
604 1498 77593
537 467 706135
1002 47 444531
1255 264 473894
1233 298 746375
1375 1141 981364
189 51 351323
1488 1103 679944
538 139 470728
132 758 301245
144 654 605123
793 1068 566940
278 816 865522
126 1208 844410
1269 384 183059
493 556 223344
439 1121 406311
873 134 90306
633 397 692457
901 1295 730120
539 534 83361
899 574 563926
528 36 375758
992 1432 178786
45 170 530262
725 304 513588
179 902 250645
553 1399 773081
402 348 850079
1407 424 644827
216 1159 753596
296 223 283943
41 444 665016
847 471 160998
268 1212 449603
175 900 13437
860 24 585227
186 357 254623
1323 157 689110
330 877 695057
66 189 428613
1108 408 153466
42 860 560674
822 755 616251
153 248 738850
1184 148 252990
1099 284 773082
859 438 573157
614 1244 731124
455 88 618548
590 638 592399
539 1133 327517
794 510 515914
706 458 100646
763 360 385246
480 1073 727894
1334 656 688023
961 223 449803
428 1415 984553
130 735 985973
26 1155 221104
925 1250 72966
208 67 838356
122 511 230994
332 405 690664
1007 477 391547
1010 1393 450038
1067 264 41176
842 682 447382
63 1441 227535
468 694 605719
471 272 210794
1367 466 567046
483 1073 624731
1176 1036 928497
1032 834 929071
1003 592 802882
305 1361 860175
905 1437 458485
83 1091 119156
1044 1036 892299
1454 595 166240
1163 833 817349
253 1411 432334
669 67 318301
851 949 253510
781 1398 448192
1236 615 945272
251 279 355530
922 572 805464
827 32 313632
294 41 69389
1453 482 169
1324 492 764787
696 45 399690
916 1214 597790
51 267 344377
1190 777 418172
822 15 825816
904 1127 307335
1299 22 711468
1390 1489 859860
569 169 393676
1247 1182 297462
952 921 504318
217 631 11711
813 848 782824
10 1391 168425
735 338 126757
643 592 967797
924 174 328715
1094 1081 690970
196 118 809920
1135 247 279172
440 397 531419
65 1014 314032
306 273 451210
94 1204 427746
242 786 362814
100 985 863191
1202 744 522604
1120 676 873297
321 864 604282
664 920 165365
1029 789 102430
1299 922 227535
1121 344 465822
1477 5 512028
1110 1080 92323
215 512 817440
992 1018 594909
164 1039 502533
217 756 483712
1142 1298 495937
1086 188 584398
1420 1235 278522
594 112 275986
326 434 908707
230 66 852732
17 1115 807510
679 971 814665
1120 1239 397824
809 1201 668969
696 798 34514
644 353 628300
1003 856 365714
1341 839 591613
787 595 372101
1153 1395 921055
510 322 971944
510 695 653485
1404 1407 151479
1140 879 232941
280 616 901005
499 1074 15524
323 922 383154
248 1250 894044
1049 1192 270019
627 379 244976
696 1443 436960
145 512 583686
152 517 427745
1404 358 65167
593 214 591919
1450 1186 560307
330 212 34395
42 1223 669718
1230 691 319222
427 890 625798
749 1221 719649
808 1045 34134
975 582 704667
1325 218 558458
230 466 943567
1147 462 504021
73 403 204072
198 862 675511
830 722 908723
968 75 19597
207 575 429830
1498 30 924462
738 774 553133
137 1274 870872
91 1090 487309
943 173 958107
1036 222 585565
71 1191 438495
486 1475 527610
465 486 631384
1474 211 587973
1119 326 78134
229 1171 847598
685 1249 436660
120 569 202422
468 1437 476632
9 1463 445244
684 741 820355
422 987 74137
973 1205 689034
308 108 195747
75 879 428483
1488 467 41691
979 110 553247
376 1095 337854
557 809 364132
1034 1053 73737
854 672 585277
1312 1132 74239
85 849 952537
1 382 808776
1280 20 38440
4 1053 789662
758 672 439326
1141 493 559646
88 435 757375
1457 455 266608
276 253 312520
1196 533 933798
413 360 552034
1430 1229 31013
613 1030 551701
98 1181 762391
1444 1234 102236
10 1243 929290
1175 1267 188938
1280 727 888773
1397 902 741077
1494 1373 492310
429 1112 75129
360 1272 642006
8 160 386053
339 969 323694
636 640 373425
143 1380 517671
253 1425 565156
1399 336 655421
533 382 198806
578 1265 555398
266 422 83481
1360 489 99120
647 790 442164
28 971 936557
332 1235 597792
603 1018 959959
1237 1362 541409
96 41 690969
11 1213 603115
1119 112 183294
838 917 105221
521 1385 106081
862 928 396466
494 184 648527
510 456 327216
1397 230 212400
389 43 894428
818 49 179173
246 1216 874217
1088 389 459211
60 310 89876
676 240 741840
923 635 280115
897 1173 132336
1185 494 320345
394 1291 607156
398 239 107371
11 636 126524
71 1300 148586
581 471 25956
787 1276 394700
295 1010 404309
1122 1163 777173
743 14 48684
656 855 434860
629 270 881614
1398 1283 704714
104 276 461394
1201 292 616741
1035 339 506509
274 1154 87255
1117 869 470631
731 31 460355
1473 246 596702
1001 1396 520058
56 70 563926
772 26 561038
119 914 368369
943 406 400391
851 546 147332
641 686 383154
1078 1291 174609
1029 502 682824
130 221 715283
589 1028 673920
648 804 889286
632 1067 881225
767 1497 334668
486 603 540863
1395 107 584733
233 588 451242
1302 90 375849
1061 1015 38650
925 515 28682
985 1377 986180
271 1011 598631
710 1086 170824
158 304 601938
1489 1148 484611
677 992 918264
768 1254 276347
1298 59 698014
181 1065 393841
1069 1294 348029
176 700 38780
56 1086 932704
574 962 247160
1097 724 55356
159 1409 18120
956 1119 236800
302 1299 346326
401 174 911029
1262 456 705302
683 664 514495
1214 1295 429292
173 661 575303
760 1460 168122
615 910 752397
808 367 812379
1261 924 816644
452 145 383459
244 470 182474
1148 558 413553
268 1045 952622
157 97 171464
602 741 69034
977 337 260491
564 1397 453160
314 1018 949984
278 104 89896
1396 1195 460895
1246 426 513587
101 807 78913
563 770 205549
996 198 594077
1058 443 93940
683 1376 273033
1213 875 958386
197 367 17956
172 1466 45476
712 1369 945973
1195 458 594909
70 1199 952518
317 519 850215
476 958 639700
1374 564 835082
1458 1183 297606
851 1457 435289
466 757 442809
733 577 758214
1339 1103 378323
443 341 64513
1291 1435 335288
20 1023 264229
1347 740 375278
145 1432 101435
614 908 119540
221 901 455286
59 1058 217688
775 1114 778908
1033 1264 693649
453 172 125881
1044 510 854649
796 972 49894
1031 993 378474
1000 142 640602
1473 1129 583687
88 1481 973010
572 391 279525
394 1463 208262
803 409 315988
640 1423 964399
75 411 492555
618 413 178104
772 510 518921
791 1312 620222
89 1031 485474
826 1381 802635
1359 1399 404729
122 584 125223
119 1091 250551
402 213 549443
1231 1078 201838
1213 1316 632082
419 968 997918
851 1340 152945
869 1437 401296
811 1334 922139
1235 118 497519
1409 496 935500
1007 762 858857
321 655 310232
1431 1475 165251
1043 1484 210382
1099 1431 568606
713 1240 646508
70 653 665750
387 47 469655
1125 730 399498
682 1386 701950
670 1323 56425
447 581 151435
813 822 826054
1098 1179 844760
255 285 919739
964 536 618487
684 500 759858
249 402 822551
770 668 686459
1424 186 152944
1389 899 527243
546 1263 736458
477 865 892983
401 382 233448
1403 1196 890012
499 807 124089
169 1377 848974
357 938 596485
1046 539 616252
94 1221 437547
1189 1372 209706
1423 314 914034
1492 259 829423
48 830 515921
581 351 493960
964 105 41691
381 583 527242
1412 1455 554971
572 1448 847692
1466 695 411431
554 1087 888222
331 696 412959
86 894 1132
114 408 377409
247 419 832426
426 569 531419
1122 765 130804
160 1270 152748
218 1352 189893
1036 1282 278721
705 326 170284
1092 75 360239
748 738 740068
760 501 649194
1225 1329 170824
1366 39 260173
627 845 488752
431 414 475484
254 863 6900
910 900 611578
99 520 774422
1236 106 759583
1304 204 468884
647 236 930496
1435 1089 475667
1271 1057 755266
1082 687 896186
1495 95 908524
1446 121 589747
179 11 314305
398 1069 100021
1329 700 203764
864 189 754403
1005 866 165629
716 268 998423
867 1424 627332
354 634 461514
178 1404 288759
338 1302 923716
960 729 49931
375 1485 117088
1285 1038 941080
363 643 531157
8 1388 895961
41 68 60089
957 907 760681
601 137 747857
1034 69 398021
343 894 759157
942 1066 57194
662 830 142027
589 189 118806
1400 759 187257
327 633 284934
983 278 109562
816 905 242505
1251 1093 979535
501 1108 687982
1140 1243 376820
493 1179 25956
39 946 459903
1281 96 38651
65 14 784141
541 919 836404
1024 1111 343391
137 1265 559328
672 56 649130
1314 316 331249
209 1479 319729
336 1301 460355
334 789 663523
1063 551 56425
1333 117 152818
1031 828 194709
246 1311 210702
190 1315 947419
1383 690 938321
1216 504 216657
1176 1350 67005
784 898 531369
205 653 851948
103 1373 587439
223 153 144641
874 1354 192691
1035 65 347642
1489 284 798744
222 430 546965
787 1097 618130
1227 835 839467
652 69 604909
873 600 451421
585 363 807982
723 1500 88360
1345 318 467345
1276 794 111176
572 938 929171
696 1120 803507
733 590 207738
81 863 636235
378 441 962897
264 1392 746454
812 1421 544395
553 1331 526024
890 1239 138626
1017 1472 412322
1044 197 807981
78 66 273976
333 288 788440
57 895 926091
901 1204 348544
415 1194 756300
739 657 870895
1297 527 859861
1253 239 478623
1386 1278 275686
1185 1300 527610
561 714 594180
1427 389 984552
293 1381 695150
1167 877 514494
58 72 872720
105 866 273067
758 1011 677309
1325 1302 575451
1334 144 385891
111 985 628911
1 1116 267317
1089 1206 654626
1366 757 473466
1077 767 213782
161 110 124089
1122 1395 471444
1158 11 431568
1017 1313 69835
734 52 582787
767 277 928497
676 961 811903
459 140 824323
1371 1308 359362
1042 404 566451
313 883 478379
77 6 372895
393 427 112295
1049 1395 482706
387 422 110279
112 1270 746974
1102 215 154585
159 717 59643
1371 1453 729470
1242 1242 280706
356 459 394680
80 1153 679215
1392 1088 396635
629 70 53797
250 604 146257
973 963 838947
837 1339 457145
733 467 263725
1178 109 9893
1497 1132 569765
1236 508 940734
659 1325 813676
267 504 165441
962 1442 630574
1178 1160 721879
944 213 774552
1266 476 991490
344 639 92323
1052 1482 938321
588 56 431789
1298 1303 949890
514 1436 36088
767 888 873875
1315 1345 450038
173 712 872720
93 686 604282
951 614 270692
1364 1150 150184
1179 459 345157
1410 724 309810
217 459 941917
441 1323 307037
1448 580 410631
432 723 280704
452 942 449352
884 1004 280536
617 639 647547
1109 1498 829424
482 900 554161
1131 1000 708705
459 390 956774
770 370 874216
1171 863 161865
728 735 997211
1348 52 329146
1097 897 399060
295 1373 783386
1133 1152 994412
836 617 541409
1436 605 782955
721 591 700012
56 702 187604
538 791 534631
836 1046 267092
1163 1480 315747
290 1185 982114
637 194 397756
525 1394 781779
555 414 342118
1353 1320 177651
811 1137 999886
1009 1007 544395
1039 128 69084
1407 134 973234
1121 1465 255711
908 299 159135
1058 544 244017
552 1437 410420
781 861 770049
951 1124 627928
1339 532 273598
670 925 74744
587 370 426267
487 522 826716
1331 649 337783
201 949 955152
1250 101 979557
396 974 799314
12 473 249680
1217 379 817354
385 451 127740
151 412 639767
1096 758 530302
1310 64 73089
1424 490 596753
567 940 34513
717 62 227171
1052 1078 357051
816 818 751974
1107 801 912104
1039 1270 85266
1457 1375 262392
105 1099 323659
268 513 296089
413 1470 597037
221 477 894097
556 814 600542
642 693 725990
788 1316 754435
1383 713 811746
733 8 553247
535 1476 967405
202 994 802726
260 753 306216
964 799 680847
645 603 695024
994 1098 151172
635 457 403752
33 1230 583546
773 738 830703
63 1287 495501
235 553 820087
699 475 639700
872 1379 934517
562 1471 741262
427 267 683510
1017 865 371772
347 1416 854130
571 425 358273
218 940 66932
1426 1164 764831
706 617 490257
266 1405 447019
390 1487 598712
6 856 387157
1065 1141 173757
233 793 7913
701 1467 240032
765 649 70546
730 766 69510
1412 67 953247
307 323 436610
1164 134 500430
671 1371 736221
769 350 81247
105 1413 436128
646 808 270393
600 123 825761
1373 126 421695
863 620 152796
1251 380 441355
706 1125 331228
22 438 400851
661 1294 150277
557 15 669109
63 1229 22496
885 928 589679
630 810 990895
321 598 620222
1250 790 873436
821 440 629896
861 962 475640
53 999 608522
1401 1068 987462
372 708 927322
406 130 779945
1417 682 820971
515 717 522676
1375 365 452206
1231 426 569023
1096 530 271075
514 821 760424
199 100 791799
28 232 553358
707 890 117609
828 1077 830953
234 736 969252
1062 380 931014
250 604 524377
117 711 850201
748 1173 598631
446 751 772021
149 183 377297
1462 411 12423
795 976 910553
1281 1473 399009
1032 421 300720
265 1490 340803
848 1218 581809
1380 37 713993
624 1206 693288
1301 669 47517
596 832 250906
412 270 744301
1462 515 672944
910 535 698014
879 633 539192
211 1120 488989
1086 253 383640
46 346 467174
1284 432 512910
1462 1077 244083
834 1168 840978
1151 386 47516
921 1321 490328
822 1328 651575
1477 561 125380
567 1135 372143
1173 661 83861
1054 1098 173682
1225 753 593607
1088 1185 660121
357 1199 555029
266 1151 849128
1169 1356 529404
1254 919 511203
1383 1292 819622
594 1116 509207
354 393 725937
575 761 96214
1398 1016 570075
1312 1045 916966
506 425 267381
706 1444 493378
428 616 260393
932 1204 288759
366 1090 168668
535 1438 977202
612 771 891812
911 499 864538
1008 491 809794
319 659 459233
597 809 393542
1015 1069 658722
1251 1374 695567
647 828 945093
885 897 614014
1103 800 415451
522 1377 263724
628 956 132446
718 703 232301
222 1267 238448
1124 989 56829
983 1357 852387
978 219 618581
420 479 20864
1188 1474 428043
623 147 850215
1356 1203 25956
1049 940 387575
1078 834 439309
300 1132 479982
460 409 951890
613 801 652364
391 1397 201098
912 479 936084
901 1013 712198
588 330 683065
1461 834 291771
1248 324 991271
729 1161 795555
966 63 67565
885 360 503109
356 772 247248
1140 498 873350
553 1270 211213
813 1273 310105
554 748 615127
1186 396 583713
1119 1425 210275
1222 947 682750
675 307 98314
483 631 207128
50 998 241849
1262 331 576990
943 539 176622
974 327 545196
960 110 198003
1285 1392 714290
429 578 479502
1422 557 284400
824 692 346826
534 94 716901
280 828 874216
1094 1481 383889
194 873 15594
158 112 879632
1024 519 836796
1263 1242 205930
652 956 529678
101 136 646632
1408 51 785511
725 1381 136599
1052 608 895130
953 1365 759156
817 893 712106
590 937 280535
1046 520 726354
531 1079 942377
766 113 812321
639 574 320593
1079 1288 436324
1495 1060 558604
574 484 66921
567 297 372496
30 922 85031
1055 281 817654
727 311 285647
115 531 180382
47 1203 247885
149 198 21939
1327 637 605297
726 749 500607
896 88 750209
470 446 58825
71 163 408470
457 1159 583257
20 199 99527
1151 339 956774
442 1170 995840
1227 1249 458825
18 361 363615
1170 286 70253
881 1241 930980
827 769 374461
483 841 246915
612 1067 674814
862 556 412206
285 290 287426
887 39 927179
1185 565 850852
994 1159 49894
655 597 688023
683 780 806687
283 1247 32236
961 38 540161
70 389 34134
605 278 488642
632 618 558085
227 1248 435182
1452 1411 607186
855 135 177175
721 548 854677
1417 326 32236
189 313 305619
14 964 386053
384 343 28682
538 133 585654
820 990 17052
929 1130 775882
185 416 745406
614 680 463690
1353 1330 836797
1321 1320 596787
948 923 375872
672 813 645304
999 1210 253179
778 93 141537
91 1449 476068
852 649 308490
1293 955 158759
1403 507 68767
487 1213 335206
1156 1399 829940
1192 390 560209
1274 69 503835
866 311 453161
1272 830 345717
1276 1284 835444
276 1092 403999
1419 5 983481
555 229 295964
1066 56 734140
681 1384 745004
1478 1413 264928
1328 1310 788440
1214 82 496805
1242 1097 661172
897 1391 31128
233 964 281955
46 1114 205929
782 1120 371192
382 1145 582456
227 33 720469
1162 268 882342
153 1160 934613
840 327 384078
1072 1046 469497
148 413 203
857 221 263371
810 833 836235
1377 526 729470
937 1283 805834
1371 537 510163
120 36 653254
814 265 321231
313 561 944301
651 113 51321
221 815 141047
1365 1472 142674
271 1165 428483
466 622 89052
1324 886 254080
723 208 757779
609 1190 459471
1345 518 563518
633 837 11653
364 1411 249431
855 983 171003
949 44 558699
874 1003 551562
1302 1056 546965
361 1204 381171
281 896 177034
1096 1194 42142
1114 414 915925
456 785 396665
1495 1154 987461
1231 348 874819
55 847 859860
29 360 378473
893 888 290682
856 609 843583
807 1064 326862
1046 953 522893
1286 1393 475485
610 37 498737
683 864 271939
851 704 275062
980 927 835593
644 1069 110062
1271 604 27986
1496 227 518814
904 944 45849
449 1107 809616
823 323 336220
311 60 247161
1342 1169 404308
1183 780 265259
601 913 181138
69 866 136516
460 863 255895
37 1191 725831
1372 1373 600504
1467 619 449850
1493 1055 871207
271 1223 867386
511 72 616367
1100 1242 766618
1233 1359 307780
429 436 315317
658 420 571179
115 697 670462
1183 1447 296003
1068 1378 457013
1480 467 795010
38 1422 553134
730 805 28243
352 1477 975264
791 469 927631
1000 1295 725990
759 88 105221
468 587 453760
848 1397 884179
360 149 460470
598 140 701269
665 929 995591
106 641 736222
43 1383 974316
945 763 632823
1012 1391 622645
532 975 998270
556 1252 910320
282 1141 802635
34 876 980499
633 559 709702
1413 181 400943
151 262 863192
1271 1219 970730
1134 113 969382
549 834 220769
465 293 208290
886 156 239129
58 1013 786576
1178 1177 148131
788 252 613030
1236 1053 892420
218 311 298697
898 1387 312174
1116 1100 129951
810 284 854462
429 1320 752135
212 1484 404726
1337 231 131448
1004 633 813580
879 759 262580
464 314 822116
83 506 956379
1273 1199 849127
51 1040 531419
1103 1081 576990
1149 1323 174178
1303 946 323659
71 647 225462
1284 287 825737
237 1497 839247
44 1076 430929
1352 229 655320
426 537 565292
1111 899 734255
379 257 427322
295 1361 196059
477 1153 567220
475 1054 877647
523 669 961528
955 578 254476
690 183 332350
1485 1140 408947
475 992 506738
774 482 881060
842 234 31127
630 741 965795
475 938 581147
222 208 390380
725 277 733607
68 459 423559
1147 1378 27117
1359 655 915598
528 1482 905654
239 842 501268
534 865 259560
65 1256 219448
1325 68 796666
1121 290 21227
416 1496 71258
1444 1173 70476
891 73 718682
1095 1488 922140
330 42 335509
290 771 261262
879 140 516878
1073 438 956623
1489 1101 589036
300 1161 65168
164 362 704797
658 541 280418
761 1037 246891
372 590 953149
1181 990 578407
136 223 317555
206 129 90332
111 1079 115323
1200 1432 832532
1361 976 869322
49 1112 267347
1279 629 400165
925 1212 912103
1385 675 53819
1204 415 866611
650 561 620222
826 925 800050
240 1173 195628
275 157 648528
959 26 65341
363 1218 336281
937 867 406081
700 393 968504
1435 1053 546695
1165 686 912712
788 104 58532
1471 1465 825389
713 1233 876303
496 1400 526025
896 830 256928
978 1427 802540
70 404 359361
1401 979 866380
567 1098 164556
547 574 195248
35 874 529678
1255 473 78049
1098 308 860238
1136 1282 390746
70 756 338700
1176 896 834349
1266 300 242546
1374 871 145120
219 1167 528060
1212 525 800988
1309 890 53820
422 1204 591474
515 414 191219
1151 806 769358
656 859 499634
218 1305 371127
315 662 108689
1093 1070 210702
729 1308 138113
1422 1189 346326
533 534 890150
290 845 843485
918 662 391816
1077 339 458485
1323 298 689888
1122 1308 560953
307 1032 264230
437 1500 917321
1075 1106 444366
739 874 559040
62 118 836113
1299 645 888819
1083 71 792465
516 225 765780
1342 632 348467
1364 1247 183891
915 1303 756433
417 330 586876
99 324 303305
1306 433 300719
889 1181 342200
1305 18 655952
109 223 943097
990 840 303681
1103 1184 774675
1300 934 285648
13 1360 641794
668 296 841774
545 719 997886
963 1239 616149
461 875 440075
540 583 457188
1194 1394 894654
178 957 822551
1067 1357 735452
670 1019 397824
1245 227 6285
1476 1168 180383
683 731 102236
608 630 336801
1413 1010 793648
113 1171 91801
1392 1428 971323
54 505 513204
90 1422 273875
1363 798 160215
1388 661 392364
483 955 106083
1463 1232 829940
455 650 560647
81 351 242296
603 111 267897
280 1380 537648
725 799 831736
85 982 874652
638 1160 882135
1473 1208 474341
567 643 523660
1297 1393 548136
333 1345 647615
1172 726 518564
1228 1121 952538
395 1281 17956
234 909 24929
603 134 797788
1088 197 516877
36 1428 88359
252 1130 715282
788 648 272116
1103 463 723286
1210 651 451549
392 1473 442726
849 701 848563
944 1297 99189
716 247 460167
314 1243 323869
474 493 411668
827 261 292379
905 1452 264274
1002 1115 528948
110 941 746451
553 819 846393
137 325 624859
355 839 420620
319 695 137339
20 765 69427
761 912 438793
1500 1439 314710
484 777 937920
1151 1424 927058
457 115 286432
801 1452 297367
1006 702 302967
494 306 114582
18 891 98410
495 743 812736
999 749 697674
239 885 878861
336 923 859458
1054 1320 152944
1239 1457 188123
1308 600 674395
348 168 957891
1222 1371 204999
317 1347 637383
62 195 618486
1445 847 968265
722 768 894044
665 1453 69327
202 588 598899
584 749 666451
173 1016 855488
501 1142 112730
1263 992 600504
43 1492 401809
1002 846 803180
1224 738 709778
860 336 631686
1133 1260 431568
1016 241 186573
1273 600 161237
1174 938 182548
523 1015 655413
677 1356 513545
1372 706 281955
879 97 395030
1436 486 324055
64 288 221436
852 1219 33489
1175 1323 502850
86 1256 176628
146 1106 71647
1077 741 97249
858 504 613229
802 904 656347
969 968 348573
1332 1183 646695
1492 1385 202422
54 1078 990684
1159 138 646490
1065 1488 476167
343 543 297329
484 1190 70100
854 1368 907289
963 541 141161
244 1491 398765
32 46 509208
1361 285 225463
928 399 35032
1345 1337 967639
649 1468 535788
535 780 485668
1488 857 53906
592 1431 503599
888 506 350665
20 1046 118449
352 445 631091
1129 198 51322
432 133 51627
138 852 384551
345 863 731823
869 208 438050
1467 1259 156687
329 411 230830
618 39 963773
926 244 512988
228 995 71942
1114 1147 214475
1419 1036 794329
1455 23 922885
705 1382 510557
848 124 465402
1263 831 173697
955 310 770927
60 6 851705
910 370 609405
779 1036 399010
728 1249 449352
744 522 40596
767 723 472104
321 1440 586682
554 4 929613
1302 1265 639016
665 1138 959407
1200 1176 676512
667 844 836754
1096 880 212400
428 1412 980302
886 717 686951
21 173 415420
774 134 614760
1404 543 17342
761 1495 614405
188 124 965991
1012 1305 264274
1293 50 378351
928 528 760763
211 692 250798
1242 951 480135
592 216 865917
1125 865 442894
188 1473 83860
1492 144 356382
139 625 220396
561 324 381659
1413 1228 627612
150 1148 911316
413 1097 853283
43 1326 874249
705 1139 162981
483 222 953246
68 379 740053
1120 613 66952
453 1057 192914
950 716 161766
903 1267 181403
1033 738 456525
174 1044 197881
716 1482 851347
1265 640 421692
530 1466 567220
485 1193 990684
1044 245 611430
70 695 605720
490 876 756998
887 104 628101
947 1099 198824
20 782 472680
747 1138 107148
88 736 620337
1295 942 459141
279 424 526321
627 472 675102
892 620 841299
512 586 946134
939 1037 837884
199 466 135936
1390 936 247951
1194 593 112389
349 1133 895950
729 902 941902
578 1025 480103
965 1009 193471
1195 385 136064
1377 570 54579
635 67 519208
1055 406 155854
931 69 832960
1008 1215 375285
747 983 559962
1223 1169 203031
241 14 546865
410 241 372144
341 207 910553
755 1008 982302
951 66 365259
88 352 652589
487 1199 878723
61 842 353054
858 168 107474
677 1370 471168
855 625 4136
1473 1197 811201
820 72 851635
288 736 452582
54 829 169790
576 1378 720066
138 1257 691010
70 767 623305
942 856 751884
939 862 164276
1018 1048 350097
1126 747 691040
448 702 258516
885 413 468411
1313 785 244892
89 329 23347
1029 571 850202
585 212 586280
1027 580 274841
186 1084 866183
210 127 34395
535 1064 8296
41 946 191049
123 940 70600
1458 67 5149
986 639 872807
27 91 863192
415 552 68456
203 1148 180426
807 878 793649
1375 396 713520
68 670 47889
1484 1173 91975
634 579 384442
833 855 205929
336 371 247884
1176 106 509942
856 299 624701
1479 1019 896325
602 1159 383129
1365 1079 701043
635 872 861002
650 1074 155855
848 481 853517
1488 110 92909
548 131 665821
252 234 689593
858 1036 684401
663 925 662701
647 995 887782
900 395 265272
765 990 600582
11 1136 835832
1388 991 524748
1442 268 911316
126 1064 82734
1239 990 549706
999 328 326254
1040 1099 101434
755 797 396806
1263 346 218712
14 272 30916
634 833 69079
1429 1245 193471
247 229 120384
1110 849 96879
444 380 562596
880 1084 109941
1018 778 224469
967 1457 807510
1316 123 733545
796 1432 115622
1040 597 882040
1225 573 520179
1002 1201 118452
234 708 468898
1143 708 969253
359 1274 100260
317 1221 312174
1345 278 928432
1488 486 496785
1300 1198 74239
1301 562 921076
505 432 180383
579 1459 375849
1103 1385 922985
1392 847 550836
464 411 959408
338 1319 385891
1469 944 723879
1470 1075 783386
407 582 302800
267 1479 396574
698 381 674962
1060 5 69055
587 892 119113
327 258 616252
46 254 466751
1138 873 201810
851 585 894654
676 1314 45476
373 468 830066
13 1377 142498
1299 1185 674454
475 1349 966971
793 601 732228
125 339 116912
242 1205 630937
1325 527 202428
49 276 278319
256 212 558918
1373 370 407697
1423 338 562525
271 1470 965991
710 1156 272285
243 1382 665239
443 1372 287603
463 353 543099
654 966 573850
482 593 57042
1177 1261 800359
1334 668 874748
187 1477 688518
1258 715 240904
1215 821 526217
907 163 167132
1375 316 865284
484 963 179844
1366 96 950291
1125 478 819509
802 227 354280
1001 399 227170
1091 437 397755
721 965 931978
181 1067 166468
805 881 518798
357 736 90214
554 893 315657
994 113 655601
306 142 436610
244 1138 744266
843 1118 531650
1320 846 242199
161 1441 986854
1128 380 333633
1077 578 1912
1207 731 812737
1225 503 809255
917 1302 766014
892 498 11411
936 1405 390902
1278 256 63480
17 506 561045
704 80 558603
1281 577 159294
500 663 875400
1218 943 871164
558 216 352832
1103 1222 883282
709 385 334888
1443 1063 566196
404 362 670556
371 1056 557158
690 69 682584
41 364 459891
218 979 658090
23 880 554775
1187 505 573618
1328 40 844022
1211 682 882592
224 1129 952225
1024 614 887599
1426 818 361822
978 1136 449393
978 802 731459
1100 202 398021
447 923 585346
481 1469 832955
281 333 920198
103 1274 314417
833 1358 159135
1376 91 631903
847 899 839331
901 193 637853
8 1439 850852
918 1086 109613
1157 882 953334
803 854 956774
274 1396 711468
437 280 901692
131 192 569765
1333 819 769983
1165 428 637232
1119 139 171467
964 6 613228
1085 783 754054
739 1478 652931
1433 918 291111
108 1295 241921
263 1259 851396
1273 1031 363925
1120 417 41525
277 483 627922
773 343 202256
783 1069 743986
522 39 497234
91 147 164007
1426 170 899605
611 4 407080
6 501 429830
19 1174 255987
178 894 962887
295 526 463832
587 1004 820626
345 1225 370683
312 477 133353
368 322 62303
1299 691 275527
435 722 704369
87 850 949889
908 1275 266947
401 603 409250
759 1372 663523
1293 818 498736
1387 1344 509252
137 587 693649
1284 636 273619
846 865 486871
1050 206 185010
454 1346 443370
1002 1401 767850
1350 1013 248261
1172 1495 693024
113 264 451880
988 459 720948
765 295 390901
321 1315 716127
1465 1314 485842
119 46 741878
980 194 631729
302 1440 689887
215 659 171101
945 1390 132774
481 402 647086
204 723 874749
1158 308 619252
223 24 981089
615 68 198807
1039 1347 963365
110 979 141015
447 1003 860960
1149 943 332948
628 1384 821237
56 610 928432
1138 1 585277
1315 1404 436792
693 966 339937
1398 710 85522
153 1281 414135
84 511 231736
11 303 711589
1202 618 774654
820 1354 618383
32 1203 494620
156 581 435747
618 222 49930
878 1088 994616
640 1231 381554
331 138 601049
522 195 98313
599 1091 124090
711 195 148894
1497 617 362336
981 1088 325128
697 108 891670
1064 1494 632573
69 439 824628
617 580 690020
708 1475 569023
542 899 618548
1046 1027 562746
1048 801 739107
938 591 995453
590 897 673226
707 768 416595
47 783 916070
515 955 928498
162 1285 475419
1027 1181 460497
404 204 767590
125 350 225434
145 106 765541
358 757 347377
118 1427 679943
121 1352 981901
810 1474 1912
717 53 758092
1052 803 217052
1483 1170 118935
494 1100 227293
602 942 379502
775 1424 284813
1237 1282 348467
1164 76 690665
676 157 314834
866 1350 994962
660 484 561038
646 462 596752
39 431 204698
291 329 303840
1344 65 158880
14 479 468954
266 595 236789
1142 362 469855
1455 1111 62330
161 506 114583
532 1427 499633
89 263 400593
281 665 746456
516 386 822423
1405 823 319728
362 284 541634
392 210 275061
1087 1340 6090
865 397 476941
680 358 286832
887 416 161175
1212 111 824581
23 343 531466
902 1040 407874
89 1368 863192
1134 268 516804
34 1006 266280
1324 405 3438
545 144 113110
501 1017 799313
380 1107 197881
596 389 702210
718 1094 352629
177 607 265506
778 1113 927179
992 104 764564
1100 1307 926593
1176 813 499634
1136 106 118934
1341 338 940716
310 313 88451
791 205 80865
293 104 584886
27 1002 937549
304 654 951823
735 363 893735
1233 195 495879
883 799 257302
1178 66 98059
454 1294 116737
41 425 569765
1345 148 853492
756 1477 117820
378 1404 819400
438 1203 563662
1000 157 883375
265 1193 270682
715 178 172521
1398 511 819612
1400 660 445178
750 645 832655
347 1229 152858
106 1311 411347
645 131 958107
469 562 877628
1071 1366 716304
207 374 408918
972 183 966652
289 683 529141
890 855 812379
514 1301 233448
938 1013 746405
1249 173 522893
1003 112 130180
686 652 839600
1316 396 579703
551 409 641012
1129 396 953714
388 413 899444
461 697 436990
1257 1344 688023
132 1454 781780
395 934 949829
227 216 4062
1361 1444 247888
681 744 864713
1373 179 141722
1489 1339 940734
1050 415 590988
106 1310 521660
603 1123 469416
955 479 956747
353 816 807510
391 819 862529
452 1334 594881
1147 1114 850817
815 1361 889179
914 591 852596
1452 1166 628665
317 839 89002
149 572 412958
671 602 195475
1034 731 135165
1083 1318 594748
983 110 101161
753 268 435295
432 1067 280776
983 93 543365
1287 944 425074
586 1340 672944
224 1186 882592
842 913 232711
44 1299 425994
788 158 818340
297 83 500398
1311 922 577588
1163 982 652878
52 320 89347
1413 944 36393
1309 774 171616
529 296 210569
587 393 103345
371 1194 932440
241 47 499119
1423 269 740900
1220 1428 497527
834 1250 746160
1228 151 461513
1436 967 198093
636 643 793356
348 565 454231
420 764 460690
541 1407 805464
491 163 802367
1369 632 420055
71 1344 44935
344 1088 527347
975 675 119156
108 1397 790242
605 331 363427
1136 640 559996
143 568 802368
981 1230 506640
990 1134 633690
983 987 239444
978 399 423914
1018 1309 413669
283 1067 608716
255 835 589579
1135 1256 58650
1494 558 194244
718 1198 485882
973 987 429721
654 1398 537060
1408 347 704369
1450 988 550558
610 1159 416595
622 109 184613
774 1312 545932
582 1483 856475
92 597 215311
1039 205 315281
64 578 842929
913 1186 108898
260 119 979468
486 768 677405
1349 675 401289
84 1260 395878
541 787 201764
504 929 741520
1477 984 247170
559 891 982818
119 135 236017
1030 1288 524062
675 904 182656
187 1067 306614
1333 408 898073
1298 557 186758
424 664 213727
114 684 259676
1461 110 399689
956 664 865232
1097 154 940992
164 689 119690
334 361 662089
751 1495 138113
309 1368 928266
759 1204 581227
1428 1192 356382
1225 690 211774
181 805 191058
432 691 994616
919 295 866184
747 925 463690
378 679 496818
1464 409 165802
576 1013 558532
1372 260 171134
791 320 202423
959 976 290429
210 1324 24870
1210 85 686950
1441 401 769206
113 768 373297
1133 550 32061
```

```expected hidden
NO
NO
YES
YES
NO
YES
NO
YES
YES
YES
NO
YES
NO
NO
YES
NO
NO
NO
YES
YES
YES
YES
NO
YES
NO
NO
YES
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
YES
YES
YES
YES
NO
YES
NO
NO
NO
NO
NO
YES
YES
YES
YES
YES
YES
NO
NO
NO
NO
YES
NO
YES
NO
YES
YES
NO
YES
NO
YES
YES
YES
NO
YES
YES
NO
NO
NO
YES
YES
YES
NO
YES
NO
YES
NO
YES
YES
NO
YES
NO
YES
NO
NO
NO
YES
NO
NO
YES
NO
YES
YES
NO
YES
YES
YES
YES
NO
YES
NO
YES
YES
YES
YES
YES
NO
YES
NO
YES
YES
YES
YES
YES
NO
NO
YES
YES
NO
NO
YES
NO
YES
YES
NO
YES
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
NO
YES
YES
YES
YES
NO
NO
NO
YES
NO
NO
NO
NO
NO
YES
NO
YES
YES
NO
NO
YES
YES
NO
NO
NO
NO
YES
NO
YES
NO
YES
NO
YES
YES
NO
NO
YES
NO
NO
YES
YES
NO
YES
YES
NO
NO
YES
YES
NO
YES
NO
NO
YES
YES
YES
NO
NO
YES
NO
NO
YES
YES
YES
YES
YES
NO
NO
YES
YES
NO
YES
YES
YES
NO
YES
NO
YES
YES
YES
NO
NO
YES
YES
YES
YES
YES
NO
YES
NO
NO
NO
YES
YES
YES
YES
YES
NO
YES
YES
NO
NO
YES
YES
YES
NO
NO
NO
NO
NO
NO
YES
NO
YES
YES
YES
NO
YES
NO
YES
YES
NO
YES
YES
YES
NO
NO
NO
YES
YES
YES
YES
NO
NO
NO
YES
YES
YES
YES
YES
YES
YES
NO
NO
YES
NO
YES
YES
YES
YES
YES
YES
NO
YES
YES
YES
YES
NO
YES
YES
NO
NO
NO
NO
YES
NO
NO
YES
YES
YES
NO
NO
YES
YES
YES
NO
YES
NO
YES
NO
NO
NO
NO
YES
YES
NO
YES
NO
YES
YES
NO
YES
NO
YES
NO
YES
YES
YES
YES
YES
YES
NO
NO
YES
NO
YES
YES
YES
NO
NO
NO
YES
NO
NO
YES
YES
YES
NO
NO
NO
NO
YES
NO
YES
NO
YES
YES
YES
NO
NO
NO
YES
NO
NO
YES
YES
NO
YES
YES
NO
YES
YES
NO
YES
YES
YES
NO
YES
YES
YES
NO
NO
YES
YES
YES
YES
YES
YES
YES
YES
YES
YES
NO
NO
YES
YES
YES
YES
NO
YES
YES
YES
YES
YES
NO
NO
YES
NO
NO
YES
NO
YES
YES
NO
YES
YES
YES
YES
NO
YES
YES
YES
YES
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
NO
YES
NO
YES
YES
NO
NO
YES
NO
YES
NO
YES
YES
YES
YES
YES
NO
YES
YES
YES
NO
YES
YES
NO
NO
YES
YES
NO
NO
NO
YES
NO
YES
YES
NO
YES
YES
YES
YES
YES
NO
YES
YES
YES
YES
YES
YES
NO
YES
NO
NO
YES
YES
NO
YES
NO
YES
NO
NO
NO
YES
NO
NO
YES
NO
YES
NO
YES
NO
NO
NO
YES
NO
YES
YES
NO
NO
NO
NO
YES
YES
NO
NO
NO
NO
YES
YES
YES
YES
YES
NO
NO
YES
NO
YES
NO
NO
NO
YES
YES
NO
YES
NO
YES
YES
YES
YES
YES
YES
NO
NO
YES
NO
NO
NO
NO
NO
YES
NO
YES
YES
NO
NO
NO
YES
YES
NO
YES
NO
YES
YES
YES
NO
YES
YES
NO
NO
NO
NO
YES
NO
YES
YES
NO
YES
NO
YES
YES
YES
YES
NO
NO
YES
NO
YES
YES
NO
NO
YES
YES
NO
YES
YES
YES
NO
YES
NO
YES
NO
YES
YES
YES
YES
NO
YES
YES
YES
YES
YES
YES
YES
NO
YES
YES
NO
YES
YES
YES
YES
YES
YES
NO
YES
NO
YES
YES
NO
NO
NO
YES
YES
YES
YES
YES
NO
YES
NO
YES
YES
YES
NO
YES
YES
NO
NO
NO
YES
YES
YES
YES
YES
NO
NO
YES
NO
NO
NO
YES
YES
YES
NO
NO
YES
YES
YES
YES
YES
YES
YES
YES
YES
YES
YES
NO
NO
NO
NO
YES
NO
YES
YES
YES
NO
YES
YES
NO
NO
NO
YES
YES
YES
YES
YES
YES
YES
NO
NO
NO
YES
NO
NO
NO
NO
YES
YES
YES
NO
YES
YES
NO
YES
YES
YES
YES
YES
YES
NO
YES
NO
YES
NO
YES
YES
NO
YES
YES
YES
YES
NO
YES
NO
YES
YES
NO
NO
NO
NO
YES
NO
NO
YES
NO
YES
NO
YES
YES
NO
NO
YES
NO
YES
YES
YES
YES
YES
YES
NO
NO
NO
NO
YES
YES
YES
NO
YES
NO
YES
NO
YES
NO
YES
YES
NO
NO
YES
NO
YES
YES
YES
YES
YES
YES
YES
YES
YES
YES
YES
YES
NO
YES
NO
NO
NO
YES
NO
NO
NO
YES
YES
YES
NO
YES
NO
NO
YES
YES
NO
YES
YES
YES
YES
NO
YES
YES
YES
NO
NO
YES
NO
YES
NO
YES
NO
YES
NO
NO
YES
NO
NO
YES
NO
NO
NO
NO
YES
YES
YES
NO
YES
YES
YES
YES
NO
NO
NO
NO
NO
YES
YES
NO
YES
YES
YES
NO
YES
YES
YES
YES
YES
NO
NO
YES
NO
YES
YES
NO
NO
NO
NO
YES
YES
YES
YES
YES
NO
YES
NO
YES
NO
NO
NO
YES
NO
NO
YES
YES
YES
YES
YES
NO
YES
YES
YES
YES
YES
YES
YES
YES
NO
YES
NO
YES
YES
YES
YES
YES
NO
YES
YES
NO
NO
NO
YES
YES
YES
NO
YES
YES
YES
NO
NO
YES
YES
YES
YES
NO
NO
NO
NO
NO
YES
YES
YES
YES
YES
NO
NO
YES
YES
YES
NO
YES
NO
YES
YES
YES
YES
NO
YES
NO
YES
NO
NO
NO
YES
YES
YES
YES
NO
NO
YES
NO
NO
NO
YES
NO
NO
YES
NO
NO
YES
NO
YES
NO
YES
YES
YES
NO
NO
NO
YES
YES
YES
YES
NO
NO
YES
YES
NO
YES
YES
YES
NO
NO
YES
NO
YES
YES
NO
YES
YES
NO
NO
NO
YES
YES
YES
YES
YES
NO
NO
YES
YES
YES
YES
NO
YES
NO
YES
NO
NO
YES
NO
NO
YES
YES
NO
YES
NO
NO
NO
YES
NO
YES
NO
NO
YES
YES
YES
YES
YES
NO
YES
YES
YES
YES
NO
NO
YES
NO
YES
YES
NO
YES
NO
NO
YES
NO
NO
YES
YES
YES
YES
YES
YES
NO
NO
NO
YES
NO
YES
YES
YES
NO
YES
YES
YES
NO
YES
YES
YES
YES
YES
NO
YES
NO
NO
YES
YES
YES
YES
YES
NO
NO
YES
NO
YES
NO
YES
NO
YES
NO
YES
NO
YES
YES
YES
YES
YES
YES
YES
NO
YES
NO
YES
YES
NO
YES
YES
YES
NO
YES
NO
NO
NO
YES
YES
YES
YES
NO
YES
NO
YES
YES
YES
NO
YES
NO
YES
NO
NO
YES
NO
YES
YES
NO
YES
NO
NO
YES
YES
YES
NO
YES
YES
NO
NO
NO
YES
YES
NO
YES
YES
NO
YES
YES
YES
NO
YES
YES
YES
YES
YES
NO
YES
NO
YES
YES
YES
YES
YES
YES
NO
NO
NO
YES
NO
NO
YES
NO
NO
NO
YES
YES
NO
NO
NO
NO
YES
YES
YES
YES
NO
YES
NO
YES
YES
NO
YES
YES
NO
NO
YES
YES
YES
YES
YES
YES
NO
YES
YES
YES
NO
YES
YES
NO
YES
YES
YES
NO
YES
NO
NO
NO
YES
YES
YES
NO
YES
NO
YES
YES
NO
YES
YES
YES
YES
NO
NO
YES
YES
NO
YES
YES
NO
YES
NO
YES
YES
NO
NO
YES
YES
NO
YES
YES
YES
YES
NO
YES
NO
NO
NO
YES
YES
YES
YES
YES
NO
NO
NO
NO
YES
YES
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
YES
YES
NO
NO
NO
NO
YES
YES
YES
NO
NO
NO
YES
NO
YES
YES
NO
NO
YES
YES
YES
YES
YES
NO
NO
NO
NO
NO
YES
YES
YES
YES
YES
NO
YES
YES
NO
NO
NO
NO
YES
YES
NO
YES
YES
YES
NO
YES
YES
NO
NO
YES
NO
NO
NO
YES
NO
YES
YES
NO
NO
YES
NO
YES
YES
YES
YES
NO
YES
YES
NO
NO
NO
YES
YES
NO
YES
YES
NO
NO
YES
NO
NO
YES
NO
NO
YES
YES
YES
YES
YES
YES
NO
YES
YES
YES
YES
NO
YES
NO
YES
NO
NO
YES
NO
YES
YES
NO
YES
NO
YES
YES
YES
YES
NO
NO
NO
YES
NO
NO
YES
YES
YES
YES
YES
NO
NO
YES
NO
YES
YES
NO
NO
YES
YES
YES
YES
NO
NO
NO
YES
YES
YES
NO
NO
YES
NO
NO
YES
YES
YES
YES
YES
YES
YES
NO
YES
YES
YES
NO
YES
NO
YES
YES
YES
YES
NO
YES
YES
YES
NO
NO
YES
YES
YES
NO
YES
YES
NO
YES
YES
YES
NO
NO
NO
NO
NO
NO
YES
YES
NO
NO
YES
NO
NO
YES
YES
NO
NO
YES
YES
YES
YES
YES
YES
NO
NO
NO
YES
NO
YES
YES
YES
YES
NO
NO
NO
YES
YES
YES
NO
YES
YES
YES
YES
NO
NO
NO
NO
YES
NO
NO
YES
YES
YES
NO
YES
NO
NO
YES
YES
YES
YES
NO
NO
YES
YES
NO
NO
NO
NO
YES
YES
NO
NO
NO
YES
YES
NO
NO
NO
YES
YES
YES
YES
YES
YES
YES
NO
YES
NO
YES
YES
NO
YES
YES
YES
NO
YES
NO
YES
YES
NO
YES
YES
YES
YES
YES
YES
YES
YES
NO
YES
YES
YES
NO
YES
NO
YES
NO
YES
YES
NO
YES
YES
NO
NO
YES
NO
NO
YES
YES
YES
YES
NO
YES
YES
YES
NO
YES
NO
YES
NO
NO
YES
YES
YES
YES
NO
NO
NO
YES
NO
NO
NO
YES
YES
YES
NO
YES
YES
YES
YES
NO
YES
NO
YES
NO
YES
YES
YES
YES
NO
NO
YES
YES
YES
YES
NO
YES
YES
NO
YES
YES
YES
YES
YES
YES
NO
YES
NO
YES
YES
YES
YES
YES
YES
NO
YES
NO
YES
YES
NO
YES
NO
NO
YES
YES
NO
YES
NO
NO
NO
YES
YES
YES
YES
NO
NO
YES
NO
YES
YES
YES
NO
YES
NO
YES
YES
NO
YES
NO
NO
NO
YES
YES
NO
NO
NO
NO
NO
YES
YES
YES
YES
YES
YES
YES
YES
NO
YES
YES
NO
YES
NO
YES
YES
YES
YES
YES
YES
YES
YES
YES
YES
NO
YES
YES
YES
YES
YES
NO
NO
NO
NO
NO
YES
NO
YES
YES
NO
YES
YES
YES
YES
NO
YES
NO
NO
NO
YES
NO
YES
YES
YES
YES
YES
NO
YES
YES
YES
YES
YES
NO
YES
YES
NO
YES
YES
YES
NO
YES
YES
YES
YES
YES
NO
YES
NO
NO
NO
NO
YES
NO
YES
YES
YES
NO
YES
YES
NO
YES
YES
NO
NO
YES
NO
NO
YES
NO
YES
YES
NO
NO
NO
NO
YES
YES
YES
YES
YES
YES
YES
YES
YES
NO
YES
YES
YES
YES
NO
NO
NO
YES
YES
YES
YES
NO
YES
YES
YES
YES
YES
NO
NO
NO
NO
NO
NO
YES
NO
NO
YES
YES
NO
YES
NO
YES
YES
YES
NO
YES
YES
YES
NO
YES
YES
NO
YES
YES
YES
NO
NO
NO
YES
NO
YES
NO
NO
NO
YES
NO
YES
NO
YES
YES
NO
NO
YES
YES
YES
NO
YES
YES
YES
YES
YES
YES
NO
YES
YES
YES
NO
YES
YES
YES
YES
NO
NO
NO
NO
NO
YES
NO
NO
NO
NO
YES
YES
YES
NO
YES
YES
NO
YES
YES
YES
NO
NO
YES
NO
NO
YES
YES
NO
YES
YES
NO
YES
YES
NO
YES
NO
YES
YES
NO
YES
NO
YES
NO
NO
NO
NO
YES
NO
YES
YES
YES
YES
YES
NO
YES
NO
NO
YES
NO
NO
NO
YES
YES
NO
YES
YES
YES
YES
NO
YES
YES
YES
YES
NO
YES
YES
YES
NO
YES
NO
NO
NO
NO
YES
YES
YES
YES
NO
NO
YES
YES
YES
NO
YES
NO
YES
NO
NO
NO
YES
NO
NO
YES
YES
YES
NO
NO
NO
YES
YES
NO
NO
NO
NO
YES
NO
YES
YES
YES
YES
NO
YES
NO
YES
YES
YES
NO
NO
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
YES
YES
YES
YES
YES
YES
NO
YES
YES
YES
NO
YES
YES
YES
NO
YES
YES
YES
NO
NO
YES
NO
YES
YES
YES
YES
NO
YES
YES
YES
YES
YES
YES
YES
YES
YES
YES
NO
NO
NO
YES
NO
YES
YES
NO
NO
NO
YES
YES
NO
NO
YES
NO
YES
YES
YES
YES
YES
NO
YES
NO
YES
YES
YES
YES
NO
YES
NO
NO
YES
YES
YES
NO
NO
YES
YES
YES
NO
YES
YES
YES
YES
YES
NO
YES
YES
YES
NO
NO
YES
NO
NO
NO
YES
YES
NO
NO
YES
YES
YES
NO
YES
NO
NO
YES
YES
YES
NO
NO
YES
NO
NO
NO
YES
NO
YES
YES
YES
NO
YES
NO
NO
NO
YES
YES
YES
NO
YES
YES
YES
YES
NO
YES
YES
NO
NO
YES
NO
YES
YES
NO
YES
NO
NO
NO
YES
NO
YES
NO
YES
YES
NO
NO
NO
NO
NO
YES
YES
NO
YES
YES
YES
NO
YES
NO
YES
YES
YES
YES
YES
YES
NO
YES
YES
NO
NO
NO
YES
YES
YES
YES
NO
YES
YES
YES
YES
YES
YES
YES
YES
YES
YES
NO
NO
NO
NO
YES
NO
YES
YES
NO
NO
YES
NO
YES
YES
NO
NO
NO
YES
YES
YES
NO
YES
YES
YES
YES
YES
NO
NO
YES
NO
NO
YES
NO
YES
NO
NO
YES
NO
NO
YES
YES
NO
YES
YES
NO
YES
YES
YES
NO
NO
YES
NO
YES
YES
YES
NO
YES
NO
NO
NO
YES
YES
YES
NO
NO
YES
YES
NO
NO
YES
YES
YES
NO
YES
YES
YES
NO
YES
YES
YES
YES
YES
NO
NO
NO
NO
YES
YES
NO
YES
YES
NO
NO
YES
NO
NO
NO
YES
YES
NO
NO
NO
YES
YES
YES
YES
NO
YES
NO
NO
YES
NO
NO
YES
YES
YES
NO
YES
YES
NO
YES
NO
NO
NO
YES
NO
NO
NO
YES
YES
NO
NO
YES
YES
NO
YES
NO
YES
YES
YES
NO
NO
NO
NO
YES
YES
NO
YES
YES
YES
NO
YES
YES
YES
YES
NO
NO
YES
NO
YES
YES
NO
YES
YES
NO
NO
YES
NO
YES
YES
YES
YES
YES
NO
YES
YES
NO
NO
NO
NO
YES
NO
YES
YES
YES
YES
YES
NO
NO
YES
NO
YES
NO
YES
NO
YES
YES
YES
YES
YES
NO
NO
NO
YES
YES
YES
NO
NO
NO
YES
NO
YES
NO
NO
NO
NO
YES
YES
YES
YES
YES
YES
NO
NO
YES
NO
YES
YES
YES
NO
YES
YES
YES
YES
NO
YES
YES
NO
YES
NO
NO
YES
NO
NO
YES
NO
NO
NO
NO
NO
YES
YES
NO
NO
YES
YES
NO
NO
NO
NO
NO
YES
YES
YES
YES
YES
YES
NO
YES
NO
YES
YES
YES
YES
YES
NO
YES
YES
YES
YES
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
NO
YES
NO
NO
NO
YES
NO
YES
YES
NO
NO
YES
NO
NO
YES
YES
NO
YES
NO
NO
YES
NO
YES
YES
YES
YES
YES
NO
YES
NO
NO
YES
YES
NO
YES
NO
YES
NO
YES
YES
YES
NO
YES
NO
NO
NO
YES
YES
YES
NO
NO
YES
YES
YES
NO
YES
YES
YES
NO
YES
NO
YES
NO
YES
YES
NO
NO
NO
YES
NO
YES
NO
YES
YES
NO
YES
YES
NO
YES
NO
NO
YES
YES
NO
NO
NO
NO
YES
NO
NO
YES
YES
YES
YES
NO
YES
YES
YES
YES
YES
YES
YES
NO
YES
YES
YES
YES
NO
NO
NO
YES
YES
YES
YES
NO
NO
YES
YES
YES
YES
NO
YES
YES
YES
YES
YES
NO
YES
NO
YES
YES
YES
YES
NO
YES
YES
NO
YES
NO
YES
YES
NO
YES
NO
YES
NO
YES
YES
YES
YES
NO
NO
NO
YES
YES
NO
YES
YES
YES
YES
YES
NO
YES
NO
YES
YES
NO
YES
NO
YES
YES
YES
NO
YES
NO
YES
NO
NO
YES
YES
YES
YES
NO
YES
NO
YES
NO
YES
YES
YES
YES
YES
NO
NO
NO
NO
NO
YES
YES
NO
NO
YES
YES
YES
NO
NO
NO
NO
NO
YES
NO
YES
YES
NO
YES
YES
YES
YES
YES
YES
NO
YES
YES
NO
YES
NO
YES
YES
YES
YES
NO
YES
NO
NO
NO
YES
YES
YES
YES
NO
YES
YES
YES
NO
NO
NO
NO
NO
YES
NO
NO
YES
YES
YES
YES
YES
YES
NO
NO
YES
NO
NO
YES
YES
NO
YES
NO
NO
NO
NO
YES
NO
YES
YES
NO
YES
YES
YES
NO
NO
YES
NO
NO
YES
YES
YES
YES
YES
NO
NO
NO
YES
YES
NO
YES
YES
YES
NO
NO
YES
YES
YES
NO
NO
YES
YES
YES
NO
YES
NO
YES
NO
YES
YES
NO
YES
YES
YES
YES
YES
YES
YES
YES
YES
NO
NO
YES
NO
YES
YES
YES
NO
YES
YES
YES
YES
YES
YES
YES
YES
NO
NO
NO
NO
YES
NO
NO
NO
YES
YES
YES
YES
NO
NO
YES
YES
YES
YES
NO
NO
NO
NO
NO
YES
NO
YES
YES
YES
YES
NO
YES
YES
YES
YES
YES
YES
NO
NO
NO
YES
NO
YES
YES
YES
YES
YES
NO
YES
YES
YES
NO
NO
YES
YES
YES
YES
NO
YES
NO
YES
YES
NO
NO
YES
NO
YES
YES
YES
NO
NO
YES
NO
YES
NO
YES
NO
NO
NO
NO
NO
NO
NO
YES
YES
NO
NO
NO
YES
YES
NO
NO
NO
YES
YES
NO
YES
NO
YES
NO
NO
NO
NO
NO
YES
YES
NO
```
:::
