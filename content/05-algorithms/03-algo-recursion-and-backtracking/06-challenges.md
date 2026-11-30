---
title: "Recursion & Backtracking: Challenges"
summary: Exponential searches tamed. Meet in the middle on 40 numbers, N-Queens on a damaged board with bitmasks, linear recurrences at n = 10^18, the k-th anagram by counting instead of generating, and Karatsuba on 100 000 coefficients.
---

These problems are where exponential search meets its limits. In each one the brute force is easy to
write and hopeless to run: `2⁴⁰` subsets, `14!` permutations, `10¹⁸` recurrence steps, `10¹⁸`
anagrams, `10¹⁰` coefficient products. The techniques of this module (meet in the middle, bitmask
pruning, fast exponentiation, counting instead of enumerating, divide and conquer) bring each down to a
fraction of a second.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
int f(int n) { return n <= 1 ? 1 : f(n - 1) + f(n - 2) + 1; }
// ...
std::cout << f(5);
```

- [ ] `8`
- [x] `15`
- [ ] `13`
- [ ] `9`

`f(n)` counts the nodes of the naive Fibonacci recursion tree: `f(2) = 1 + 1 + 1 = 3`, `f(3) = 3 + 1 + 1
= 5`, `f(4) = 5 + 3 + 1 = 9`, `f(5) = 9 + 5 + 1 = 15`.
:::

:::quiz
What does this print?

```cpp
unsigned m = 0b1011;
int c = 0;
for (unsigned s = m; ; s = (s - 1) & m) {
    ++c;
    if (s == 0) break;
}
std::cout << c;
```

- [ ] `11`
- [ ] `3`
- [x] `8`
- [ ] `12`

The loop visits every submask of `m`, including `m` itself and `0`. `m` has 3 set bits, so it has
`2³ = 8` submasks: `1011, 1010, 1001, 1000, 0011, 0010, 0001, 0000`.
:::

## Problems

:::exercise Subset sums in a range {hard}
Count the subsets (including the empty subset) of `n` integers whose sum lies in `[L, R]`.

**Input:** `n L R` (`1 ≤ n ≤ 40`, `|L|, |R| ≤ 10¹⁵`, `L ≤ R`), then `n` integers (`|aᵢ| ≤ 10¹²`).
**Output:** the number of subsets with `L ≤ sum ≤ R`.

**Example.** For `1 2 3` and `[3, 4]`: the subsets `{3}`, `{1,2}`, `{1,3}` qualify, so the answer is `3`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    long long L, R;
    std::cin >> n >> L >> R;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <vector>

// All subset sums of v, in sorted order, without a sort: adding element x merges
// the sorted list with a copy of itself shifted by x.
std::vector<long long> sorted_sums(const std::vector<long long>& v) {
    std::vector<long long> s{0}, shifted, merged;
    for (long long x : v) {
        shifted.resize(s.size());
        for (std::size_t i = 0; i < s.size(); ++i) shifted[i] = s[i] + x;
        merged.resize(2 * s.size());
        std::merge(s.begin(), s.end(), shifted.begin(), shifted.end(), merged.begin());
        s.swap(merged);
    }
    return s;
}

// Number of pairs (x in A, y in B) with x + y <= T; A and B sorted. Two pointers.
long long pairs_at_most(const std::vector<long long>& A, const std::vector<long long>& B, long long T) {
    long long count = 0;
    std::size_t j = B.size();
    for (long long x : A) {                       // x increases, so the cut in B only moves left
        while (j > 0 && x + B[j - 1] > T) --j;
        count += static_cast<long long>(j);
    }
    return count;
}

int main() {
    int n;
    long long L, R;
    std::cin >> n >> L >> R;
    std::vector<long long> a(n);
    for (auto& x : a) std::cin >> x;
    std::vector<long long> left = sorted_sums({a.begin(), a.begin() + n / 2});
    std::vector<long long> right = sorted_sums({a.begin() + n / 2, a.end()});
    std::cout << pairs_at_most(left, right, R) - pairs_at_most(left, right, L - 1) << '\n';
}
```

```hint
`2⁴⁰` is too many, `2²⁰` is fine. Split the numbers into two halves and list all subset sums of each.
```

```hint
A subset is a pair (left part, right part). For a left sum `x`, the good right sums `y` satisfy
`L − x ≤ y ≤ R − x`: with the right list sorted, that's `upper_bound(R − x) − lower_bound(L − x)`.
```

```hint
Faster: count pairs with `x + y ≤ R`, subtract pairs with `x + y ≤ L − 1`. With **both** lists sorted,
each count is a two-pointer scan. And you can produce each list already sorted: adding an element `x`
to a sorted list of sums means merging it with a copy shifted by `x` (`std::merge`), `O(2^(n/2))` in
total instead of a sort.
```

```hint
The answer can be `2⁴⁰ ≈ 10¹²`: `long long`. Sums reach `4·10¹³`, and `L − x` stays far from overflow.
```

```stdin
3 3 4
1 2 3
```

```expected
3
```

```stdin
1 0 0
5
```

```expected
1
```

```stdin
4 -1000000000000000 1000000000000000
-1000000000000 1000000000000 7 -7
```

```expected hidden
16
```

```stdin
40 -1000000000000 1000000000000
302397140989 -714194711734 41975902461 278292735142 331721306073 997216348709 34389053353 212294694468 -578086761165 580529259638 187430740084 210478384757 -126075717456 892530386986 -492546966459 -666560812417 -143054461904 -966751576423 707985706840 -651832636079 -907266933398 714985885855 808314426062 -407872069280 307700499862 -145822003144 733938983049 -59741040802 599424189011 270455229297 -703923909496 -193066412067 -922272025572 87210707707 -432132365092 481615455432 711270284746 879592142241 -75289133681 831834660112
```

```expected hidden
337826143399
```

```stdin
40 0 0
-2 -1 -3 2 0 0 -2 -3 -3 -3 0 1 -1 3 3 -3 -2 1 1 -1 -1 3 -2 3 -3 -1 -2 -3 3 2 3 -1 3 -1 -2 -2 -1 -1 2 3
```

```expected hidden
46484528520
```

```stdin
39 5 5
275 -477 519 -266 628 414 930 723 515 335 888 85 -941 721 -47 589 931 -490 329 -894 845 -679 -769 -239 -40 778 -496 -221 113 -792 175 -490 -974 497 -557 -165 -428 -628 876
```

```expected hidden
106493850
```


:::

:::exercise Queens on a damaged board {hard}
Some squares of an `n × n` chessboard are damaged (`#`) and cannot hold a queen; the others are free
(`.`). Count the ways to place `n` queens on free squares so that no two attack each other. Damaged
squares do **not** block attacks: a queen still attacks along its row, column and diagonals through
them.

**Input:** `n` (`1 ≤ n ≤ 14`), then `n` lines of `n` characters.
**Output:** the number of placements.

**Example.** On an empty 4×4 board there are 2 placements; damaging square `(0, 1)` destroys one of
them.

The largest boards have hundreds of thousands of solutions and many millions of partial placements:
use bitmasks for the columns, the diagonals and the damaged squares of each row.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

int n;
unsigned full;
std::vector<unsigned> blocked;       // per row: bit c set if square (r, c) is damaged

long long count(int r, unsigned cols, unsigned d1, unsigned d2) {
    if (r == n) return 1;
    long long total = 0;
    unsigned free = ~(cols | d1 | d2 | blocked[r]) & full;
    while (free) {
        unsigned bit = free & (~free + 1);           // lowest set bit
        free ^= bit;
        total += count(r + 1, cols | bit, ((d1 | bit) << 1) & full, (d2 | bit) >> 1);
    }
    return total;
}

int main() {
    std::cin >> n;
    full = (1u << n) - 1;
    blocked.assign(n, 0);
    for (int r = 0; r < n; ++r) {
        std::string row;
        std::cin >> row;
        for (int c = 0; c < n; ++c)
            if (row[c] == '#') blocked[r] |= 1u << c;
    }
    std::cout << count(0, 0, 0, 0) << '\n';
}
```

```hint
One queen per row. Keep three masks: used columns, squares attacked along one diagonal direction, and
along the other. Moving to the next row shifts the diagonal masks by one bit (one left, one right).
```

```hint
The squares available in row `r` are `~(cols | d1 | d2 | blocked[r]) & full`. Iterate over them with
`bit = free & −free` (lowest set bit), `free ^= bit`.
```

```stdin
4
....
....
....
....
```

```expected
2
```

```stdin
4
.#..
....
....
....
```

```expected
1
```

```stdin
1
#
```

```expected hidden
0
```

```stdin
3
...
...
...
```

```expected hidden
0
```

```stdin
14
..............
..............
..............
..............
..............
..............
..............
..............
..............
..............
..............
..............
..............
..............
```

```expected hidden
365596
```

```stdin
14
.#............
.....#........
......#.......
..............
....#.........
..............
..............
..............
..............
#..#......#...
......#......#
............#.
..............
..#..........#
```

```expected hidden
154852
```

```stdin
13
.............
.............
.............
.........#...
.............
.........#...
.............
.............
..#..........
.............
.............
.............
.............
```

```expected hidden
58228
```


:::

:::exercise Linear recurrence at 10^18 {hard}
A sequence is defined by its first `k` terms `a₀, …, a_{k−1}` and the rule

```
a(n) = c₁·a(n−1) + c₂·a(n−2) + … + c_k·a(n−k)      for n ≥ k
```

Print `a(N) mod 1 000 000 007`.

**Input:** `k N` (`1 ≤ k ≤ 10`, `0 ≤ N ≤ 10¹⁸`), then the `k` coefficients `c₁ … c_k`, then the `k`
initial terms `a₀ … a_{k−1}` (all integers in `[0, 10⁹]`).
**Output:** `a(N) mod 1 000 000 007`.

**Example.** `k = 2`, `c = (1, 1)`, `a = (0, 1)` is Fibonacci: `a(10) = 55`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int k;
    long long N;
    std::cin >> k >> N;
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <vector>

constexpr std::uint64_t MOD = 1'000'000'007;
using Mat = std::vector<std::vector<std::uint64_t>>;

Mat mul(const Mat& A, const Mat& B) {
    std::size_t k = A.size();
    Mat C(k, std::vector<std::uint64_t>(k, 0));
    for (std::size_t i = 0; i < k; ++i)
        for (std::size_t t = 0; t < k; ++t) {
            if (A[i][t] == 0) continue;
            for (std::size_t j = 0; j < k; ++j) C[i][j] = (C[i][j] + A[i][t] * B[t][j]) % MOD;
        }
    return C;
}

int main() {
    int k;
    std::uint64_t N;
    std::cin >> k >> N;
    std::vector<std::uint64_t> c(k), a(k);
    for (auto& x : c) { std::cin >> x; x %= MOD; }
    for (auto& x : a) { std::cin >> x; x %= MOD; }
    if (N < static_cast<std::uint64_t>(k)) { std::cout << a[N] << '\n'; return 0; }
    // State vector (a(n+k-1), ..., a(n)); the companion matrix advances it by one step.
    Mat T(k, std::vector<std::uint64_t>(k, 0));
    for (int j = 0; j < k; ++j) T[0][j] = c[j];
    for (int i = 1; i < k; ++i) T[i][i - 1] = 1;
    Mat P(k, std::vector<std::uint64_t>(k, 0));
    for (int i = 0; i < k; ++i) P[i][i] = 1;
    std::uint64_t e = N - (k - 1);                         // steps from state (a(k-1)..a(0))
    while (e > 0) {
        if (e & 1) P = mul(P, T);
        T = mul(T, T);
        e >>= 1;
    }
    // a(N) is the first entry of P * (a(k-1), ..., a(0)).
    std::uint64_t result = 0;
    for (int j = 0; j < k; ++j) result = (result + P[0][j] * a[k - 1 - j]) % MOD;
    std::cout << result << '\n';
}
```

```hint
Write the last `k` terms as a vector `v(n) = (a(n+k−1), …, a(n))`. Then `v(n+1) = T · v(n)` for the
**companion matrix** `T`: its first row is `c₁ … c_k`, and below it an identity shifted down by one
(each entry moves one place down the vector).
```

```hint
`v(N−k+1) = T^(N−k+1) · v(0)` and `a(N)` is its first entry. Compute the matrix power by repeated
squaring: `O(k³ log N)`, about `60 · 2 · 1000` multiplications for `k = 10`.
```

```hint
If `N < k`, the answer is simply the given term. Reduce the inputs modulo `10⁹ + 7` first (they may be
exactly `10⁹`, fine, but keep the habit), and keep every product below `2⁶⁴`.
```

```stdin
2 10
1 1
0 1
```

```expected
55
```

```stdin
3 2
5 5 5
7 8 9
```

```expected
9
```

```stdin
1 1000000000000000000
2
1
```

```expected hidden
719476260
```

```stdin
3 5
1 1 1
0 0 1
```

```expected hidden
4
```

```stdin
10 1000000000000000000
1 2 3 4 5 6 7 8 9 10
1000000000 999999999 3 0 0 0 1 2 1000000000 5
```

```expected hidden
305582877
```

```stdin
4 999999999999999989
0 0 0 1000000000
1 2 3 4
```

```expected hidden
999764709
```


:::

:::exercise The k-th anagram {hard}
List all **distinct** rearrangements of a word in lexicographic order. Which one is at position `k`
(1-based)?

**Input:** a word `s` of lowercase letters (`1 ≤ |s| ≤ 20`) and an integer `k`, where `k` is at least 1
and at most the number of distinct rearrangements.
**Output:** the `k`-th rearrangement.

**Example.** The rearrangements of `aabc` are `aabc aacb abac abca acab acba baac baca bcaa caab caba
cbaa`; the 5th is `acab`.

Generating them one by one (with `std::next_permutation`) takes `k` steps, and `k` can be about
`2·10¹⁸`. Count instead: how many rearrangements start with each possible first letter?

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string s;
    unsigned long long k;
    std::cin >> s >> k;
}
```

```cpp solution
#include <array>
#include <iostream>
#include <string>

using u64 = unsigned long long;

// Number of distinct arrangements of a multiset with these letter counts: m! / prod(count!).
// Computed as a product of binomials so that intermediate values never exceed the result much.
u64 arrangements(const std::array<int, 26>& cnt) {
    u64 result = 1;
    int placed = 0;
    for (int c = 0; c < 26; ++c)
        for (int i = 1; i <= cnt[c]; ++i) {
            ++placed;
            result = result * placed / i;        // multiply by C(placed, i) incrementally: exact
        }
    return result;
}

int main() {
    std::string s;
    u64 k;
    std::cin >> s >> k;
    std::array<int, 26> cnt{};
    for (char ch : s) ++cnt[ch - 'a'];
    std::string out;
    for (std::size_t pos = 0; pos < s.size(); ++pos) {
        for (int c = 0; c < 26; ++c) {
            if (cnt[c] == 0) continue;
            --cnt[c];
            u64 block = arrangements(cnt);       // words that continue with letter c here
            if (k <= block) {                    // the answer is in this block
                out += static_cast<char>('a' + c);
                break;
            }
            k -= block;                          // skip the whole block
            ++cnt[c];
        }
    }
    std::cout << out << '\n';
}
```

```hint
Decide the letters left to right. If you put letter `c` first, the number of words in that block is
the number of arrangements of the remaining letters: `m! / (n_a! · n_b! · …)`. If `k` is larger than the
block, skip the block (`k −= block`) and try the next letter; otherwise fix `c` and continue.
```

```hint
Computing `m!` for `m = 19` fits in 64 bits, but dividing a product of factorials is fiddly. A safe
way: build the multinomial as a running product `result = result · placed / i`, where `placed` counts
letters added so far and `i` counts copies of the current letter. Each step multiplies by a binomial
ratio, and the division is always exact.
```

```hint
Is the intermediate `result · placed` safe? It equals the new multinomial times `i`, which is
`placed! / ((i − 1)! · …)`, at most `placed! ≤ 20! ≈ 2.4·10¹⁸`. So `unsigned long long` never
overflows.
```

```stdin
aabc 5
```

```expected
acab
```

```stdin
z 1
```

```expected
z
```

```stdin
aabc 12
```

```expected hidden
cbaa
```

```stdin
aaaaaaaaaaaaaaaaaaaa 1
```

```expected hidden
aaaaaaaaaaaaaaaaaaaa
```

```stdin
abcdefghijklmnopqrst 2432902008176640000
```

```expected hidden
tsrqponmlkjihgfedcba
```

```stdin
abcdefghijklmnopqrst 1234567890123456789
```

```expected hidden
kcqsrfdmnjbigpohteal
```

```stdin
aabbccddeeffgghhiijj 1000000000000
```

```expected hidden
aabhgeihbicefdcdjgjf
```


:::

:::exercise Polynomial product {hard}
Two polynomials `A(x) = a₀ + a₁x + … + a_{n−1}x^{n−1}` and `B(x)` with `n` coefficients each are
generated with the course generator: first `a₀, …, a_{n−1}`, then `b₀, …, b_{n−1}`, each as
`next() % 1000`. Let `C(x) = A(x)·B(x)`, with coefficients `c₀ … c_{2n−2}`. Print the requested
coefficients.

```cpp
std::uint64_t state = seed;
auto next = [&state]() -> std::uint64_t {
    state = state * 6364136223846793005ULL + 1442695040888963407ULL;
    return state >> 33;
};
```

**Input:** `n seed` (`1 ≤ n ≤ 10⁵`, `0 ≤ seed < 2⁶⁴`), then `q` (`1 ≤ q ≤ 10`) and `q` indices
`p` (`0 ≤ p ≤ 2n − 2`).
**Output:** `c_p` for each index, one per line (exact values; they fit in 64 bits).

**Example.** `n = 2, seed = 1`: `next() % 1000` gives `a = (774, 153)`, `b = (196, 870)`.
`c₀ = 774·196 = 151704`, `c₁ = 774·870 + 153·196 = 703368`, `c₂ = 153·870 = 133110`.

The schoolbook product is `n² = 10¹⁰` multiplications. Use Karatsuba.

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t n, seed;
    std::cin >> n >> seed;
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <vector>

using ll = long long;

// c[0 .. 2n-2] += a[0..n-1] * b[0..n-1]; scratch must have room for the recursion's temporaries.
void karatsuba(const ll* a, const ll* b, ll* c, std::size_t n, ll* scratch) {
    if (n <= 32) {
        for (std::size_t k = 0; k + 1 < 2 * n; ++k) {     // schoolbook, one output at a time
            std::size_t lo = k < n ? 0 : k - n + 1, hi = k < n ? k : n - 1;
            ll s = 0;
            for (std::size_t i = lo; i <= hi; ++i) s += a[i] * b[k - i];
            c[k] += s;
        }
        return;
    }
    std::size_t m = n / 2, h = n - m;                 // low part m, high part h >= m
    ll* sa = scratch;                                 // h
    ll* sb = sa + h;                                  // h
    ll* z1 = sb + h;                                  // 2h - 1
    ll* rest = z1 + 2 * h - 1;
    for (std::size_t i = 0; i < h; ++i) {
        sa[i] = a[m + i] + (i < m ? a[i] : 0);
        sb[i] = b[m + i] + (i < m ? b[i] : 0);
    }
    for (std::size_t i = 0; i < 2 * h - 1; ++i) z1[i] = 0;
    karatsuba(sa, sb, z1, h, rest);                   // (a0 + a1)(b0 + b1)
    // z0 = a0 * b0 goes to c[0 ..], z2 = a1 * b1 to c[2m ..]; subtract both from z1.
    ll* z0 = rest;
    ll* z2 = rest + 2 * m - 1;
    ll* deeper = z2 + 2 * h - 1;
    for (std::size_t i = 0; i < 2 * m - 1; ++i) z0[i] = 0;
    for (std::size_t i = 0; i < 2 * h - 1; ++i) z2[i] = 0;
    karatsuba(a, b, z0, m, deeper);
    karatsuba(a + m, b + m, z2, h, deeper);
    for (std::size_t i = 0; i < 2 * m - 1; ++i) { c[i] += z0[i]; z1[i] -= z0[i]; }
    for (std::size_t i = 0; i < 2 * h - 1; ++i) { c[2 * m + i] += z2[i]; z1[i] -= z2[i]; }
    for (std::size_t i = 0; i < 2 * h - 1; ++i) c[m + i] += z1[i];
}

int main() {
    std::uint64_t n, seed;
    std::cin >> n >> seed;
    std::uint64_t state = seed;
    auto next = [&state]() -> std::uint64_t {
        state = state * 6364136223846793005ULL + 1442695040888963407ULL;
        return state >> 33;
    };
    std::vector<ll> a(n), b(n), c(2 * n - 1, 0);
    for (auto& x : a) x = static_cast<ll>(next() % 1000);
    for (auto& x : b) x = static_cast<ll>(next() % 1000);
    std::vector<ll> scratch(16 * n + 256);           // geometric: each level needs about 6h + small
    karatsuba(a.data(), b.data(), c.data(), n, scratch.data());
    int q;
    std::cin >> q;
    while (q--) {
        std::size_t p;
        std::cin >> p;
        std::cout << c[p] << '\n';
    }
}
```

```hint
Karatsuba: with `A = A₀ + xᵐA₁` and `B = B₀ + xᵐB₁`, compute `z₀ = A₀B₀`, `z₂ = A₁B₁` and
`z₁ = (A₀ + A₁)(B₀ + B₁) − z₀ − z₂`; then `C = z₀ + xᵐz₁ + x²ᵐz₂`. Three recursive products of half
size: `Θ(n^1.585)`.
```

```hint
Below about 32 coefficients, switch to the schoolbook loop; it's faster there. For odd sizes, let the
high half be one longer than the low half, and pad the low half with a zero when adding.
```

```hint
Speed matters at this size: avoid allocating new vectors in every call. Pass raw pointers into one big
scratch buffer (each level needs a few arrays of the current half size, and the sizes halve, so a
buffer of about `16n` elements is plenty). All values stay far below `2⁶³` with coefficients under 1000.
```

```stdin
2 1
3
0 1 2
```

```expected
151704
703368
133110
```

```stdin
1 5
1
0
```

```expected
766816
```

```stdin
1000 7
4
0 999 1998 500
```

```expected hidden
33360
265973403
24012
133320950
```

```stdin
100000 2024
5
0 99999 199998 100000 150000
```

```expected hidden
1434
24936100149
804950
24919991780
12433103652
```

```stdin
99999 18446744073709551615
4
0 99998 199996 12345
```

```expected hidden
226432
24945408331
98406
3096178494
```


:::
