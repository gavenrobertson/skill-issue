---
title: "Trees & Advanced Data Structures: Challenges"
summary: Large-input problems where only the right data structure is fast enough, with inputs produced by a seeded generator, from inversion counting with a Fenwick tree to first-fit allocation, lazy range updates, LCA path sums and a binary trie for XOR.
---

These **hard** problems are about scale. Each one has a simple quadratic solution that is correct and hopeless:
the hidden tests go up to hundreds of thousands of elements, where `O(n²)` means hours. You need the structure that makes each
operation `O(log n)`.

### Generated input

A million numbers would make a 10 MB test file, so these problems use the standard contest trick: the input is
a few parameters and a **seed**, and the actual data comes from this generator, which every starter already
contains. Do not change it, and call `next()` in exactly the order the statement says.

```cpp
#include <cstdint>

struct Gen {   // 64-bit linear congruential generator; next() returns 31 random bits
    std::uint64_t x;
    std::uint32_t next() {
        x = x * 6364136223846793005ULL + 1442695040888963407ULL;   // unsigned overflow wraps: well defined
        return static_cast<std::uint32_t>(x >> 33);
    }
};
// usage: Gen g{seed}; std::uint32_t v = g.next() % M;
```

Each example in the statements lists the numbers the generator produces, so you can check that you are calling
it correctly before you work on the real algorithm.

## Warm-up: predict the output

:::quiz
What does this Fenwick tree look like after the two updates?

```cpp
std::vector<int> t(9, 0);   // Fenwick tree for n = 8, 1-based
auto add = [&](int i, int v) { for (; i <= 8; i += i & -i) t[i] += v; };
add(3, 5);
add(6, 2);
for (int i = 1; i <= 8; ++i) std::cout << t[i] << ' ';
```

- [x] `0 0 5 5 0 2 0 7`
- [ ] `0 0 5 0 0 2 0 0`
- [ ] `0 0 5 5 5 7 7 7`
- [ ] `5 5 5 5 5 7 7 7`

`add(3)` visits `3 → 4 → 8` (`3 + 1 = 4`, `4 + 4 = 8`) and `add(6)` visits `6 → 8`. The tree stores block sums, not
prefix sums: only those entries change, and `t[8]`, which covers the whole array, gets both.
:::

:::quiz
Someone builds a sparse table for range **sums** using the overlapping-blocks query from the lesson. What does
`query(0, 2)` return for the array `{1, 1, 1, 1, 1}`?

```cpp
int k = std::bit_width(static_cast<unsigned>(r - l + 1)) - 1;
return st[k][l] + st[k][r - (1 << k) + 1];
```

- [ ] `3`
- [x] `4`
- [ ] `2`
- [ ] `6`

The length is 3, so `k = 1` and the two blocks are `[0, 2)` and `[1, 3)`. Each sums to 2, and element 1 is
counted twice: `4`. Overlap is only harmless for idempotent operations like `min`, `max` and `gcd`.
:::

## Problems

:::exercise Counting inversions {hard}
An **inversion** of an array is a pair of positions `i < j` with `aᵢ > aⱼ`. It measures how far the array is from
sorted (it is the number of swaps bubble sort makes). Count the inversions of a generated array.

**Input:** one line `n M seed` (`1 ≤ n ≤ 5·10⁵`, `1 ≤ M ≤ 2³¹`, `0 ≤ seed < 2⁶³`). The array is
`aᵢ = g.next() % M` for `i = 1..n`, in order, with `Gen g{seed}`.
**Output:** the number of inversions.

**Example:** `6 10 1` generates `4 3 6 0 4 5`. The inversions are `(4,3)`, `(4,0)`, `(3,0)`, `(6,0)`, `(6,4)` and
`(6,5)`, so the answer is `6`. Equal values are not inversions.

```cpp starter
#include <cstdint>
#include <iostream>
#include <vector>

struct Gen {
    std::uint64_t x;
    std::uint32_t next() {
        x = x * 6364136223846793005ULL + 1442695040888963407ULL;
        return static_cast<std::uint32_t>(x >> 33);
    }
};

int main() {
    int n;
    std::uint64_t M, seed;
    std::cin >> n >> M >> seed;
    Gen g{seed};
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <vector>

struct Gen {
    std::uint64_t x;
    std::uint32_t next() {
        x = x * 6364136223846793005ULL + 1442695040888963407ULL;
        return static_cast<std::uint32_t>(x >> 33);
    }
};

int main() {
    int n;
    std::uint64_t M, seed;
    std::cin >> n >> M >> seed;
    Gen g{seed};
    std::vector<std::uint32_t> a(n);
    for (auto& v : a) v = static_cast<std::uint32_t>(g.next() % M);

    // coordinate compression: ranks 1..k
    std::vector<std::uint32_t> sorted(a);
    std::sort(sorted.begin(), sorted.end());
    sorted.erase(std::unique(sorted.begin(), sorted.end()), sorted.end());
    const int k = static_cast<int>(sorted.size());
    std::vector<int> fen(k + 1, 0);

    long long inversions = 0;
    for (int i = 0; i < n; ++i) {
        int r = static_cast<int>(std::lower_bound(sorted.begin(), sorted.end(), a[i]) - sorted.begin()) + 1;
        int notGreater = 0;   // earlier elements <= a[i]
        for (int j = r; j > 0; j -= j & -j) notGreater += fen[j];
        inversions += i - notGreater;
        for (int j = r; j <= k; j += j & -j) ++fen[j];
    }
    std::cout << inversions << '\n';
}
```

```hint
Scan left to right. When you reach `aᵢ`, the inversions it closes are the earlier elements **greater** than it:
`i − (number of earlier elements ≤ aᵢ)`. A Fenwick tree indexed by value counts those in `O(log)`.
```

```hint
Values go up to `2³¹`, too many for a Fenwick tree indexed by value. Compress: sort the distinct values and use
each value's rank (`lower_bound`) as its index.
```

```hint
The answer can reach `n(n − 1)/2 ≈ 1.25·10¹¹`: `long long`. (Merge sort that counts the "jumps" is the other classic
`O(n log n)` solution.)
```

```stdin
6 10 1
```

```expected
6
```

```stdin
1 5 42
```

```expected hidden
0
```

```stdin
1000 1 7
```

```expected hidden
0
```

```stdin
200000 2147483648 123456789
```

```expected hidden
10007671445
```

```stdin
500000 1000 987654321
```

```expected hidden
62517029608
```

```stdin
500000 2147483648 5
```

```expected hidden
62518500795
```
:::

:::exercise First-fit hotels {hard}
There are `n` hotels in a row; hotel `i` has `hᵢ` free rooms. Then `m` tour groups arrive one by one, and group
`j` needs `rⱼ` rooms **in a single hotel**. Each group takes the **first** hotel (smallest index) that still has at
least `rⱼ` free rooms; that hotel loses `rⱼ` free rooms. If no hotel has enough, the group is turned away.

Print the number of groups that got rooms and the sum of the hotel indices they were assigned to.

**Input:** one line `n m H R seed` (`1 ≤ n, m ≤ 5·10⁵`, `1 ≤ H, R ≤ 10⁹`). With `Gen g{seed}`, first
`hᵢ = g.next() % H + 1` for `i = 1..n`, then `rⱼ = g.next() % R + 1` for `j = 1..m`.
**Output:** two integers separated by a space.

**Example:** `5 6 5 6 7` generates hotels `4 2 4 4 1` and groups `6 5 1 2 5 2`. Groups needing 6 and 5 rooms are
turned away (no hotel has 5). The group of 1 and the group of 2 take hotel 1 (leaving 1 room), the second 5 is
turned away, and the last group of 2 takes hotel 2. Answer: `3` groups, index sum `1 + 1 + 2 = 4`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <vector>

struct Gen {
    std::uint64_t x;
    std::uint32_t next() {
        x = x * 6364136223846793005ULL + 1442695040888963407ULL;
        return static_cast<std::uint32_t>(x >> 33);
    }
};

int main() {
    int n, m;
    std::uint64_t H, R, seed;
    std::cin >> n >> m >> H >> R >> seed;
    Gen g{seed};
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <vector>

struct Gen {
    std::uint64_t x;
    std::uint32_t next() {
        x = x * 6364136223846793005ULL + 1442695040888963407ULL;
        return static_cast<std::uint32_t>(x >> 33);
    }
};

int size_ = 1;
std::vector<long long> mx;   // segment tree of maxima over the free rooms, leaves at [size_, 2 * size_)

int main() {
    int n, m;
    std::uint64_t H, R, seed;
    std::cin >> n >> m >> H >> R >> seed;
    Gen g{seed};
    while (size_ < n) size_ *= 2;
    mx.assign(2 * size_, 0);   // padding leaves have 0 rooms: never chosen, since every group needs >= 1
    for (int i = 0; i < n; ++i) mx[size_ + i] = static_cast<long long>(g.next() % H + 1);
    for (int v = size_ - 1; v > 0; --v) mx[v] = std::max(mx[2 * v], mx[2 * v + 1]);

    long long accepted = 0, indexSum = 0;
    for (int j = 0; j < m; ++j) {
        long long need = static_cast<long long>(g.next() % R + 1);
        if (mx[1] < need) continue;   // no hotel is big enough
        int v = 1;
        while (v < size_) v = mx[2 * v] >= need ? 2 * v : 2 * v + 1;   // leftmost leaf with enough rooms
        mx[v] -= need;
        int hotel = v - size_ + 1;
        for (v /= 2; v > 0; v /= 2) mx[v] = std::max(mx[2 * v], mx[2 * v + 1]);
        ++accepted;
        indexSum += hotel;
    }
    std::cout << accepted << ' ' << indexSum << '\n';
}
```

```hint
Scanning the hotels for every group is `O(n · m)`. You need "the leftmost index with value `≥ r`" and "decrease
one value", both in `O(log n)`.
```

```hint
A segment tree of **maxima** answers it by descending: at each node, go left if the left child's maximum is
`≥ r`, otherwise go right. If the root's maximum is `< r`, turn the group away.
```

```stdin
5 6 5 6 7
```

```expected
3 4
```

```stdin
1 3 1 1 0
```

```expected hidden
1 1
```

```stdin
3 5 1000000000 1 11
```

```expected hidden
5 5
```

```stdin
500000 500000 10 12 2024
```

```expected hidden
416498 85549947035
```

```stdin
500000 500000 1000000000 1000000000 99
```

```expected hidden
495834 115018913596
```
:::

:::exercise Seat reservations {hard}
A train runs through `n` consecutive track segments and has `C` seats. Reservation requests `(l, r, k)` arrive one
by one: `k` passengers want to ride over segments `l..r` (inclusive). A request is **accepted** if, on every
segment `l..r`, the number of seats already sold plus `k` is at most `C`; then those seats are sold. Otherwise it is
rejected, and nothing changes.

Print the number of accepted requests and the total number of seat-segments sold (`Σ k · (r − l + 1)` over the
accepted requests).

**Input:** one line `n q C K seed` (`1 ≤ n, q ≤ 3·10⁵`, `1 ≤ C, K ≤ 10⁹`). With `Gen g{seed}`, each request
draws `a = g.next() % n + 1`, then `b = g.next() % n + 1`, then `k = g.next() % K + 1`, and is
`(min(a, b), max(a, b), k)`.
**Output:** two integers separated by a space.

**Example:** `6 5 4 3 3` generates `(2,6,3)`, `(1,5,3)`, `(2,6,3)`, `(2,4,1)`, `(3,4,2)`. The first is accepted; the
next two would need 6 seats on segment 2; `(2,4,1)` fits exactly (3 + 1 = 4); `(3,4,2)` does not. Answer:
`2 18` (`3 · 5 + 1 · 3`).

```cpp starter
#include <cstdint>
#include <iostream>
#include <vector>

struct Gen {
    std::uint64_t x;
    std::uint32_t next() {
        x = x * 6364136223846793005ULL + 1442695040888963407ULL;
        return static_cast<std::uint32_t>(x >> 33);
    }
};

int main() {
    int n, q;
    std::uint64_t C, K, seed;
    std::cin >> n >> q >> C >> K >> seed;
    Gen g{seed};
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <vector>

struct Gen {
    std::uint64_t x;
    std::uint32_t next() {
        x = x * 6364136223846793005ULL + 1442695040888963407ULL;
        return static_cast<std::uint32_t>(x >> 33);
    }
};

// Lazy segment tree: range add, range max.
std::vector<long long> mx, tag;

void apply(int v, long long add) {
    mx[v] += add;
    tag[v] += add;
}
void push(int v) {
    if (tag[v]) {
        apply(2 * v, tag[v]);
        apply(2 * v + 1, tag[v]);
        tag[v] = 0;
    }
}
long long queryMax(int v, int lo, int hi, int l, int r) {   // [l, r) within node range [lo, hi)
    if (r <= lo || hi <= l) return 0;                        // loads are >= 0, so 0 is a safe identity
    if (l <= lo && hi <= r) return mx[v];
    push(v);
    int mid = (lo + hi) / 2;
    return std::max(queryMax(2 * v, lo, mid, l, r), queryMax(2 * v + 1, mid, hi, l, r));
}
void rangeAdd(int v, int lo, int hi, int l, int r, long long add) {
    if (r <= lo || hi <= l) return;
    if (l <= lo && hi <= r) {
        apply(v, add);
        return;
    }
    push(v);
    int mid = (lo + hi) / 2;
    rangeAdd(2 * v, lo, mid, l, r, add);
    rangeAdd(2 * v + 1, mid, hi, l, r, add);
    mx[v] = std::max(mx[2 * v], mx[2 * v + 1]);
}

int main() {
    int n, q;
    std::uint64_t C, K, seed;
    std::cin >> n >> q >> C >> K >> seed;
    Gen g{seed};
    mx.assign(4 * n, 0);
    tag.assign(4 * n, 0);
    long long accepted = 0, sold = 0;
    for (int i = 0; i < q; ++i) {
        int a = static_cast<int>(g.next() % n) + 1;
        int b = static_cast<int>(g.next() % n) + 1;
        long long k = static_cast<long long>(g.next() % K + 1);
        int l = std::min(a, b), r = std::max(a, b);
        if (queryMax(1, 0, n, l - 1, r) + k <= static_cast<long long>(C)) {
            rangeAdd(1, 0, n, l - 1, r, k);
            ++accepted;
            sold += k * (r - l + 1);
        }
    }
    std::cout << accepted << ' ' << sold << '\n';
}
```

```hint
Each request needs "maximum over a range" and, if accepted, "add `k` to a range". That is a lazy segment tree
with range add and range max.
```

```hint
Draw `a`, `b` and `k` in exactly that order for each request, and only then sort `a` and `b`.
```

```hint
Every sold seat-segment is one seat on one segment, so `sold ≤ C · n ≤ 3·10¹⁴`: it needs `long long`, and so do
the loads if you add `k` before comparing with `C`.
```

```stdin
6 5 4 3 3
```

```expected
2 18
```

```stdin
1 4 5 5 0
```

```expected hidden
2 5
```

```stdin
10 10 1000000000 1000000000 77
```

```expected hidden
2 8817538839
```

```stdin
300000 300000 1000 30 31337
```

```expected hidden
1560 292912514
```

```stdin
300000 300000 1000000000 100000000 8
```

```expected hidden
884 291215433844956
```
:::

:::exercise Meeting points {hard}
A tree has vertices `1..n` and root `1`. For `i = 2..n`, vertex `i` has a parent `pᵢ < i` and the edge to it has
weight `wᵢ`. Answer `q` queries "distance between `u` and `v`" and print the **sum** and the **maximum** of the
answers.

**Input:** one line `n q D W seed` (`1 ≤ n, q ≤ 2·10⁵`, `1 ≤ D ≤ n`, `1 ≤ W ≤ 10⁴`). With `Gen g{seed}`: for
`i = 2..n` in order, `pᵢ = i − 1 − (g.next() % min(i − 1, D))` and then `wᵢ = g.next() % W + 1`. After the whole
tree, each query draws `u = g.next() % n + 1` and then `v = g.next() % n + 1`.
**Output:** two integers separated by a space.

Small `D` makes the tree a long path (with `D = 1` it is exactly the path `1 - 2 - … - n`), so walking up parent
by parent is far too slow.

**Example:** `7 4 2 10 5` generates parents/weights `(2: 1, 4)`, `(3: 2, 6)`, `(4: 2, 2)`, `(5: 3, 10)`,
`(6: 5, 5)`, `(7: 5, 5)` and queries `(2,1)`, `(6,4)`, `(2,7)`, `(6,2)` with distances `4`, `23`, `21`, `21`:
answer `69 23`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <vector>

struct Gen {
    std::uint64_t x;
    std::uint32_t next() {
        x = x * 6364136223846793005ULL + 1442695040888963407ULL;
        return static_cast<std::uint32_t>(x >> 33);
    }
};

int main() {
    int n, q;
    std::uint64_t D, W, seed;
    std::cin >> n >> q >> D >> W >> seed;
    Gen g{seed};
}
```

```cpp solution
#include <algorithm>
#include <bit>
#include <cstdint>
#include <iostream>
#include <utility>
#include <vector>

struct Gen {
    std::uint64_t x;
    std::uint32_t next() {
        x = x * 6364136223846793005ULL + 1442695040888963407ULL;
        return static_cast<std::uint32_t>(x >> 33);
    }
};

int main() {
    int n, q;
    std::uint64_t D, W, seed;
    std::cin >> n >> q >> D >> W >> seed;
    Gen g{seed};
    const int LOG = std::bit_width(static_cast<unsigned>(n)) + 1;
    std::vector<std::vector<int>> up(LOG, std::vector<int>(n + 1, 1));
    std::vector<int> depth(n + 1, 0);
    std::vector<long long> dist(n + 1, 0);
    for (int i = 2; i <= n; ++i) {
        std::uint64_t span = std::min<std::uint64_t>(static_cast<std::uint64_t>(i - 1), D);
        int p = i - 1 - static_cast<int>(g.next() % span);
        long long w = static_cast<long long>(g.next() % W + 1);
        up[0][i] = p;
        depth[i] = depth[p] + 1;   // p < i, so p is already done
        dist[i] = dist[p] + w;
    }
    for (int k = 1; k < LOG; ++k)
        for (int v = 1; v <= n; ++v) up[k][v] = up[k - 1][up[k - 1][v]];
    auto lca = [&](int u, int v) {
        if (depth[u] < depth[v]) std::swap(u, v);
        int diff = depth[u] - depth[v];
        for (int k = 0; diff; ++k, diff >>= 1)
            if (diff & 1) u = up[k][u];
        if (u == v) return u;
        for (int k = LOG - 1; k >= 0; --k)
            if (up[k][u] != up[k][v]) u = up[k][u], v = up[k][v];
        return up[0][u];
    };
    long long total = 0, best = 0;
    for (int i = 0; i < q; ++i) {
        int u = static_cast<int>(g.next() % n) + 1;
        int v = static_cast<int>(g.next() % n) + 1;
        long long d = dist[u] + dist[v] - 2 * dist[lca(u, v)];
        total += d;
        best = std::max(best, d);
    }
    std::cout << total << ' ' << best << '\n';
}
```

```hint
Parents always have smaller numbers, so depths and root distances can be filled in a single loop while you
generate the tree.
```

```hint
With binary lifting, each query is `O(log n)`: `dist(u, v) = dist[u] + dist[v] − 2 · dist[lca(u, v)]`.
A single distance can exceed `2³¹` (`2·10⁵ · 10⁴`), and the sum certainly does.
```

```stdin
7 4 2 10 5
```

```expected
69 23
```

```stdin
1 3 1 1 0
```

```expected hidden
0 0
```

```stdin
2 5 1 10000 3
```

```expected hidden
17892 5964
```

```stdin
200000 200000 1 10000 42
```

```expected hidden
66837652950963 999482428
```

```stdin
200000 200000 3 10000 4242
```

```expected hidden
33358332339916 498948006
```

```stdin
200000 200000 200000 10000 7
```

```expected hidden
21372314681 236364
```
:::

:::exercise Maximum XOR subarray {hard}
Find the maximum xor of a **non-empty contiguous** subarray `aₗ xor aₗ₊₁ xor … xor aᵣ` of a generated array.

**Input:** one line `n B seed` (`1 ≤ n ≤ 5·10⁵`, `1 ≤ B ≤ 20`). With `Gen g{seed}`, `aᵢ = g.next() % 2^B` for
`i = 1..n`.
**Output:** one integer.

**Example:** `6 4 2` generates `12 10 8 8 7 11`. The best subarray is `8 7` with `8 xor 7 = 15`, the largest
possible 4-bit value.

```cpp starter
#include <cstdint>
#include <iostream>
#include <vector>

struct Gen {
    std::uint64_t x;
    std::uint32_t next() {
        x = x * 6364136223846793005ULL + 1442695040888963407ULL;
        return static_cast<std::uint32_t>(x >> 33);
    }
};

int main() {
    int n, B;
    std::uint64_t seed;
    std::cin >> n >> B >> seed;
    Gen g{seed};
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <cstdint>
#include <iostream>
#include <vector>

struct Gen {
    std::uint64_t x;
    std::uint32_t next() {
        x = x * 6364136223846793005ULL + 1442695040888963407ULL;
        return static_cast<std::uint32_t>(x >> 33);
    }
};

int main() {
    int n, B;
    std::uint64_t seed;
    std::cin >> n >> B >> seed;
    Gen g{seed};
    // Binary trie over B-bit prefix xors. At most 2^(B+1) nodes.
    std::vector<std::array<int, 2>> trie(1, {0, 0});
    trie.reserve(std::min<std::size_t>(static_cast<std::size_t>(n + 1) * B + 1, std::size_t{1} << (B + 1)));
    auto insert = [&](std::uint32_t x) {
        int v = 0;
        for (int b = B - 1; b >= 0; --b) {
            int bit = (x >> b) & 1;
            if (!trie[v][bit]) {
                trie[v][bit] = static_cast<int>(trie.size());
                trie.push_back({0, 0});
            }
            v = trie[v][bit];
        }
    };
    auto bestXor = [&](std::uint32_t x) {   // max of x ^ y over inserted y
        int v = 0;
        std::uint32_t res = 0;
        for (int b = B - 1; b >= 0; --b) {
            int want = ((x >> b) & 1) ^ 1;   // the opposite bit makes this bit of the xor 1
            if (trie[v][want]) {
                res |= 1u << b;
                v = trie[v][want];
            } else {
                v = trie[v][want ^ 1];
            }
        }
        return res;
    };
    std::uint32_t prefix = 0, best = 0;
    insert(0);   // the empty prefix
    for (int i = 0; i < n; ++i) {
        prefix ^= g.next() % (1u << B);
        best = std::max(best, bestXor(prefix));   // subarray (j, i] = prefix_i ^ prefix_j
        insert(prefix);
    }
    std::cout << best << '\n';
}
```

```hint
With prefix xors `P₀ = 0, Pᵢ = a₁ xor … xor aᵢ`, the subarray `aⱼ₊₁ … aᵢ` has xor `Pᵢ xor Pⱼ`. So the question is:
for each `i`, which earlier prefix `Pⱼ` maximises `Pᵢ xor Pⱼ`?
```

```hint
Put the earlier prefixes in a **binary trie**, most significant bit first. To maximise the xor with `Pᵢ`, walk
down choosing the child with the opposite bit whenever it exists: a 1 in a higher bit beats everything below.
```

```hint
Insert `P₀ = 0` before the loop, otherwise subarrays starting at the first element are missed. Note that the
subarray is non-empty: query `Pᵢ` **before** inserting it.
```

```stdin
6 4 2
```

```expected
15
```

```stdin
1 20 9
```

```expected hidden
231563
```

```stdin
1 1 4
```

```expected hidden
0
```

```stdin
3 1 0
```

```expected hidden
1
```

```stdin
500000 20 2718
```

```expected hidden
1048575
```

```stdin
500000 19 31415
```

```expected hidden
524287
```
:::
