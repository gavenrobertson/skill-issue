---
title: Subsets, Permutations and Combinations
summary: The three fundamental generation trees. Subsets by include/exclude or by bitmask, permutations with a used[] array in lexicographic order, combinations with pruning, and the sort-and-skip rule that removes duplicates when the input has repeated values.
---

Almost every brute force is "try all subsets", "try all orders" or "try all `k`-element choices". Each
has a canonical recursive generator, and the same skeleton (choose, recurse, undo) carries over to
every backtracking search in the next lesson.

## Subsets

**Include/exclude.** For each element in turn, branch on "leave it out" and "take it". The recursion
tree is a full binary tree of depth `n` with `2ⁿ` leaves, one per subset.

```cpp run
#include <iostream>
#include <vector>

std::vector<int> a{1, 2, 3};
std::vector<int> chosen;

void subsets(std::size_t i) {
    if (i == a.size()) {                        // a leaf: one complete subset
        std::cout << '{';
        for (std::size_t k = 0; k < chosen.size(); ++k) std::cout << (k ? "," : "") << chosen[k];
        std::cout << "} ";
        return;
    }
    subsets(i + 1);                             // exclude a[i]
    chosen.push_back(a[i]);                     // include a[i]...
    subsets(i + 1);
    chosen.pop_back();                          // ...and undo, so the caller sees chosen unchanged
}

int main() {
    subsets(0);
    std::cout << '\n';
}
```

```output
{} {3} {2} {2,3} {1} {1,3} {1,2} {1,2,3}
```

**Bitmasks.** Subsets of `n ≤ 30` elements correspond to the integers `0 … 2ⁿ − 1`: bit `i` of `mask`
says whether element `i` is in. No recursion needed:

```cpp
for (int mask = 0; mask < (1 << n); ++mask) {
    long long sum = 0;
    for (int i = 0; i < n; ++i)
        if (mask >> i & 1) sum += a[i];
    // ... use the subset ...
}
```

Both are `Θ(2ⁿ · n)` if you look at every element of every subset. With `n ≤ 20` that's about
`2·10⁷`; with `n = 30`, `3·10¹⁰`, too slow (that's where meet in the middle comes in).

**Prefix order.** A third order is often requested: "every subset as a sorted sequence, in
lexicographic order" (`{}`, `{1}`, `{1,2}`, `{1,2,3}`, `{1,3}`, `{2}`, …). Generate it by printing the
current set **at every node**, then trying each next element in increasing order:

```cpp
void prefix_order(std::size_t start) {
    print(chosen);                              // every node is a subset
    for (std::size_t i = start; i < a.size(); ++i) {
        chosen.push_back(a[i]);
        prefix_order(i + 1);                    // only larger indices after a[i]
        chosen.pop_back();
    }
}
```

## Permutations

To build an ordering, fill positions left to right; for each position try every element **not yet
used**. A `used[]` array tracks what's taken. Trying candidates in increasing order produces the
permutations in **lexicographic order** (for sorted input).

```cpp run
#include <iostream>
#include <string>
#include <vector>

std::string s = "abc", cur;
std::vector<bool> used(s.size(), false);

void permute() {
    if (cur.size() == s.size()) {
        std::cout << cur << ' ';
        return;
    }
    for (std::size_t i = 0; i < s.size(); ++i) {
        if (used[i]) continue;
        used[i] = true;
        cur.push_back(s[i]);
        permute();
        cur.pop_back();
        used[i] = false;
    }
}

int main() {
    permute();
    std::cout << '\n';
}
```

```output
abc acb bac bca cab cba
```

There are `n!` leaves and each costs `O(n)` to output: `Θ(n · n!)`. `10! = 3.6·10⁶` is fine, `12!`
is already `4.8·10⁸`. The library equivalent is a loop over `std::next_permutation`, which turns a
sequence into the next one in lexicographic order and returns `false` after the last; start from the
**sorted** sequence to get all of them.

## Combinations

Choose `k` of `n` elements, order irrelevant: like prefix-order subsets, but stop at size `k`. And
**prune**: if fewer elements remain than you still need, that branch can't produce anything.

```cpp
void combos(int start, int k) {               // choose k more elements from indices start..n-1
    if (k == 0) { print(chosen); return; }
    for (int i = start; i <= n - k; ++i) {     // i <= n - k: enough elements left after i
        chosen.push_back(a[i]);
        combos(i + 1, k - 1);
        chosen.pop_back();
    }
}
```

Without the `i <= n − k` bound, the code is still correct but explores dead branches; with it, every
leaf is an answer and the cost is `Θ(C(n, k) · k)`.

## Duplicates in the input

With input `1 1 2`, the generators above print `{1}` twice and `{1,2}` twice (the two 1s are different
**positions**, equal **values**). The fix is the same in all three generators: **sort**, then at each
level of the tree, never try the same **value** twice as the next choice.

```cpp
// Subsets / combinations: skip a value equal to the previous candidate AT THIS LEVEL.
for (std::size_t i = start; i < a.size(); ++i) {
    if (i > start && a[i] == a[i - 1]) continue;
    ...
}

// Permutations: among equal values, always use the leftmost unused copy first.
// Equivalent rule: skip a[i] if it equals a[i-1] and a[i-1] is NOT currently used.
for (std::size_t i = 0; i < a.size(); ++i) {
    if (used[i] || (i > 0 && a[i] == a[i - 1] && !used[i - 1])) continue;
    ...
}
```

Why does it work for subsets? Two branches at the same level that pick the same value lead to
identical sets of continuations, so the second branch only repeats the first. The condition `i > start`
(not `i > 0`) still allows the **same value at deeper levels**, which is how `{1, 1}` gets generated.

> **Pitfall:** Deduplicating by putting every result into a `std::set` works but can be exponentially
> wasteful: for `n` equal values there are `2ⁿ` raw subsets but only `n + 1` distinct ones.

:::quiz
How many lines does the include/exclude generator print for `a = {1, 1, 1}`, and how many **distinct**
subsets are there?

- [ ] 8 and 8
- [x] 8 and 4
- [ ] 4 and 4
- [ ] 3 and 3

Include/exclude always produces `2³ = 8` leaves. By value, the subsets are `{}`, `{1}`, `{1,1}`,
`{1,1,1}`: four. Sort-and-skip would generate exactly those four.
:::

:::quiz
In the permutation generator with the duplicate rule, why is `!used[i − 1]` (and not `used[i − 1]`)
the condition for skipping?

- [ ] It's a typo; both are wrong.
- [x] It forces equal values to be placed in their original left-to-right order, so each arrangement of values is built exactly once.
- [ ] It makes the output lexicographic.
- [ ] It avoids using an element twice.

If the earlier copy `a[i−1]` is still unused, placing `a[i]` now would create the same value sequence
as placing `a[i−1]` (which this loop already tried at this position). Requiring copies to be used in
order picks one canonical representative of each value sequence. (Using `used[i − 1]` instead also
works, by forcing reverse order, but prunes much later.)
:::

## Exercises

:::exercise Subsets in lexicographic order {easy}
Given `n` distinct integers, print every subset as a sorted sequence, in lexicographic order (the empty
subset first, printed as an empty line).

**Input:** `n` (`1 ≤ n ≤ 12`), then `n` distinct integers.
**Output:** one subset per line, elements separated by spaces.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <vector>

std::vector<int> a, chosen;

void gen(std::size_t start) {
    for (std::size_t k = 0; k < chosen.size(); ++k) std::cout << (k ? " " : "") << chosen[k];
    std::cout << '\n';
    for (std::size_t i = start; i < a.size(); ++i) {
        chosen.push_back(a[i]);
        gen(i + 1);
        chosen.pop_back();
    }
}

int main() {
    int n;
    std::cin >> n;
    a.resize(n);
    for (int& x : a) std::cin >> x;
    std::sort(a.begin(), a.end());
    gen(0);
}
```

```hint
Sort first. Then use the "prefix order" generator: print the current set at **every** call, and extend
it only with elements after the last one taken.
```

```stdin
3
3 1 2
```

```expected

1
1 2
1 2 3
1 3
2
2 3
3
```

```stdin
1
-5
```

```expected

-5
```

```stdin
4
10 -1 7 0
```

```expected hidden

-1
-1 0
-1 0 7
-1 0 7 10
-1 0 10
-1 7
-1 7 10
-1 10
0
0 7
0 7 10
0 10
7
7 10
10
```
:::

:::exercise Unique permutations {medium}
Print every **distinct** permutation of a string (which may contain repeated letters), in lexicographic
order, then the count. Use backtracking with the duplicate rule, not `std::next_permutation`.

**Input:** a string `s` of lowercase letters (`1 ≤ |s| ≤ 9`).
**Output:** the permutations, one per line, then `count: C`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string s;
    std::cin >> s;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

std::string s, cur;
std::vector<bool> used;
long long count = 0;

void gen() {
    if (cur.size() == s.size()) {
        std::cout << cur << '\n';
        ++count;
        return;
    }
    for (std::size_t i = 0; i < s.size(); ++i) {
        if (used[i] || (i > 0 && s[i] == s[i - 1] && !used[i - 1])) continue;
        used[i] = true;
        cur.push_back(s[i]);
        gen();
        cur.pop_back();
        used[i] = false;
    }
}

int main() {
    std::cin >> s;
    std::sort(s.begin(), s.end());
    used.assign(s.size(), false);
    gen();
    std::cout << "count: " << count << '\n';
}
```

```hint
Sort the letters, so equal ones are adjacent and candidates are tried in increasing order.
```

```hint
Skip `s[i]` if it is used, or if it equals `s[i−1]` while `s[i−1]` is **not** used: that forces copies
of a letter to be placed in their original order, so each distinct arrangement is built once.
```

```stdin
aba
```

```expected
aab
aba
baa
count: 3
```

```stdin
z
```

```expected
z
count: 1
```

```stdin
aaaa
```

```expected hidden
aaaa
count: 1
```

```stdin
abbc
```

```expected hidden
abbc
abcb
acbb
babc
bacb
bbac
bbca
bcab
bcba
cabb
cbab
cbba
count: 12
```

```stdin
aabbcdd
```

```expected hidden
aabbcdd
aabbdcd
aabbddc
aabcbdd
aabcdbd
aabcddb
aabdbcd
aabdbdc
aabdcbd
aabdcdb
aabddbc
aabddcb
aacbbdd
aacbdbd
aacbddb
aacdbbd
aacdbdb
aacddbb
aadbbcd
aadbbdc
aadbcbd
aadbcdb
aadbdbc
aadbdcb
aadcbbd
aadcbdb
aadcdbb
aaddbbc
aaddbcb
aaddcbb
ababcdd
ababdcd
ababddc
abacbdd
abacdbd
abacddb
abadbcd
abadbdc
abadcbd
abadcdb
abaddbc
abaddcb
abbacdd
abbadcd
abbaddc
abbcadd
abbcdad
abbcdda
abbdacd
abbdadc
abbdcad
abbdcda
abbddac
abbddca
abcabdd
abcadbd
abcaddb
abcbadd
abcbdad
abcbdda
abcdabd
abcdadb
abcdbad
abcdbda
abcddab
abcddba
abdabcd
abdabdc
abdacbd
abdacdb
abdadbc
abdadcb
abdbacd
abdbadc
abdbcad
abdbcda
abdbdac
abdbdca
abdcabd
abdcadb
abdcbad
abdcbda
abdcdab
abdcdba
abddabc
abddacb
abddbac
abddbca
abddcab
abddcba
acabbdd
acabdbd
acabddb
acadbbd
acadbdb
acaddbb
acbabdd
acbadbd
acbaddb
acbbadd
acbbdad
acbbdda
acbdabd
acbdadb
acbdbad
acbdbda
acbddab
acbddba
acdabbd
acdabdb
acdadbb
acdbabd
acdbadb
acdbbad
acdbbda
acdbdab
acdbdba
acddabb
acddbab
acddbba
adabbcd
adabbdc
adabcbd
adabcdb
adabdbc
adabdcb
adacbbd
adacbdb
adacdbb
adadbbc
adadbcb
adadcbb
adbabcd
adbabdc
adbacbd
adbacdb
adbadbc
adbadcb
adbbacd
adbbadc
adbbcad
adbbcda
adbbdac
adbbdca
adbcabd
adbcadb
adbcbad
adbcbda
adbcdab
adbcdba
adbdabc
adbdacb
adbdbac
adbdbca
adbdcab
adbdcba
adcabbd
adcabdb
adcadbb
adcbabd
adcbadb
adcbbad
adcbbda
adcbdab
adcbdba
adcdabb
adcdbab
adcdbba
addabbc
addabcb
addacbb
addbabc
addbacb
addbbac
addbbca
addbcab
addbcba
addcabb
addcbab
addcbba
baabcdd
baabdcd
baabddc
baacbdd
baacdbd
baacddb
baadbcd
baadbdc
baadcbd
baadcdb
baaddbc
baaddcb
babacdd
babadcd
babaddc
babcadd
babcdad
babcdda
babdacd
babdadc
babdcad
babdcda
babddac
babddca
bacabdd
bacadbd
bacaddb
bacbadd
bacbdad
bacbdda
bacdabd
bacdadb
bacdbad
bacdbda
bacddab
bacddba
badabcd
badabdc
badacbd
badacdb
badadbc
badadcb
badbacd
badbadc
badbcad
badbcda
badbdac
badbdca
badcabd
badcadb
badcbad
badcbda
badcdab
badcdba
baddabc
baddacb
baddbac
baddbca
baddcab
baddcba
bbaacdd
bbaadcd
bbaaddc
bbacadd
bbacdad
bbacdda
bbadacd
bbadadc
bbadcad
bbadcda
bbaddac
bbaddca
bbcaadd
bbcadad
bbcadda
bbcdaad
bbcdada
bbcddaa
bbdaacd
bbdaadc
bbdacad
bbdacda
bbdadac
bbdadca
bbdcaad
bbdcada
bbdcdaa
bbddaac
bbddaca
bbddcaa
bcaabdd
bcaadbd
bcaaddb
bcabadd
bcabdad
bcabdda
bcadabd
bcadadb
bcadbad
bcadbda
bcaddab
bcaddba
bcbaadd
bcbadad
bcbadda
bcbdaad
bcbdada
bcbddaa
bcdaabd
bcdaadb
bcdabad
bcdabda
bcdadab
bcdadba
bcdbaad
bcdbada
bcdbdaa
bcddaab
bcddaba
bcddbaa
bdaabcd
bdaabdc
bdaacbd
bdaacdb
bdaadbc
bdaadcb
bdabacd
bdabadc
bdabcad
bdabcda
bdabdac
bdabdca
bdacabd
bdacadb
bdacbad
bdacbda
bdacdab
bdacdba
bdadabc
bdadacb
bdadbac
bdadbca
bdadcab
bdadcba
bdbaacd
bdbaadc
bdbacad
bdbacda
bdbadac
bdbadca
bdbcaad
bdbcada
bdbcdaa
bdbdaac
bdbdaca
bdbdcaa
bdcaabd
bdcaadb
bdcabad
bdcabda
bdcadab
bdcadba
bdcbaad
bdcbada
bdcbdaa
bdcdaab
bdcdaba
bdcdbaa
bddaabc
bddaacb
bddabac
bddabca
bddacab
bddacba
bddbaac
bddbaca
bddbcaa
bddcaab
bddcaba
bddcbaa
caabbdd
caabdbd
caabddb
caadbbd
caadbdb
caaddbb
cababdd
cabadbd
cabaddb
cabbadd
cabbdad
cabbdda
cabdabd
cabdadb
cabdbad
cabdbda
cabddab
cabddba
cadabbd
cadabdb
cadadbb
cadbabd
cadbadb
cadbbad
cadbbda
cadbdab
cadbdba
caddabb
caddbab
caddbba
cbaabdd
cbaadbd
cbaaddb
cbabadd
cbabdad
cbabdda
cbadabd
cbadadb
cbadbad
cbadbda
cbaddab
cbaddba
cbbaadd
cbbadad
cbbadda
cbbdaad
cbbdada
cbbddaa
cbdaabd
cbdaadb
cbdabad
cbdabda
cbdadab
cbdadba
cbdbaad
cbdbada
cbdbdaa
cbddaab
cbddaba
cbddbaa
cdaabbd
cdaabdb
cdaadbb
cdababd
cdabadb
cdabbad
cdabbda
cdabdab
cdabdba
cdadabb
cdadbab
cdadbba
cdbaabd
cdbaadb
cdbabad
cdbabda
cdbadab
cdbadba
cdbbaad
cdbbada
cdbbdaa
cdbdaab
cdbdaba
cdbdbaa
cddaabb
cddabab
cddabba
cddbaab
cddbaba
cddbbaa
daabbcd
daabbdc
daabcbd
daabcdb
daabdbc
daabdcb
daacbbd
daacbdb
daacdbb
daadbbc
daadbcb
daadcbb
dababcd
dababdc
dabacbd
dabacdb
dabadbc
dabadcb
dabbacd
dabbadc
dabbcad
dabbcda
dabbdac
dabbdca
dabcabd
dabcadb
dabcbad
dabcbda
dabcdab
dabcdba
dabdabc
dabdacb
dabdbac
dabdbca
dabdcab
dabdcba
dacabbd
dacabdb
dacadbb
dacbabd
dacbadb
dacbbad
dacbbda
dacbdab
dacbdba
dacdabb
dacdbab
dacdbba
dadabbc
dadabcb
dadacbb
dadbabc
dadbacb
dadbbac
dadbbca
dadbcab
dadbcba
dadcabb
dadcbab
dadcbba
dbaabcd
dbaabdc
dbaacbd
dbaacdb
dbaadbc
dbaadcb
dbabacd
dbabadc
dbabcad
dbabcda
dbabdac
dbabdca
dbacabd
dbacadb
dbacbad
dbacbda
dbacdab
dbacdba
dbadabc
dbadacb
dbadbac
dbadbca
dbadcab
dbadcba
dbbaacd
dbbaadc
dbbacad
dbbacda
dbbadac
dbbadca
dbbcaad
dbbcada
dbbcdaa
dbbdaac
dbbdaca
dbbdcaa
dbcaabd
dbcaadb
dbcabad
dbcabda
dbcadab
dbcadba
dbcbaad
dbcbada
dbcbdaa
dbcdaab
dbcdaba
dbcdbaa
dbdaabc
dbdaacb
dbdabac
dbdabca
dbdacab
dbdacba
dbdbaac
dbdbaca
dbdbcaa
dbdcaab
dbdcaba
dbdcbaa
dcaabbd
dcaabdb
dcaadbb
dcababd
dcabadb
dcabbad
dcabbda
dcabdab
dcabdba
dcadabb
dcadbab
dcadbba
dcbaabd
dcbaadb
dcbabad
dcbabda
dcbadab
dcbadba
dcbbaad
dcbbada
dcbbdaa
dcbdaab
dcbdaba
dcbdbaa
dcdaabb
dcdabab
dcdabba
dcdbaab
dcdbaba
dcdbbaa
ddaabbc
ddaabcb
ddaacbb
ddababc
ddabacb
ddabbac
ddabbca
ddabcab
ddabcba
ddacabb
ddacbab
ddacbba
ddbaabc
ddbaacb
ddbabac
ddbabca
ddbacab
ddbacba
ddbbaac
ddbbaca
ddbbcaa
ddbcaab
ddbcaba
ddbcbaa
ddcaabb
ddcabab
ddcabba
ddcbaab
ddcbaba
ddcbbaa
count: 630
```

```checks
mustnot next_permutation|prev_permutation :: Generate the permutations with backtracking.
```
:::

:::exercise Combinations {medium}
Print all `k`-element subsets of `{1, 2, …, n}` in lexicographic order, one per line, then the count.
Prune branches that can't reach `k` elements.

**Input:** `n k` (`1 ≤ k ≤ n ≤ 20`, and `C(n, k) ≤ 2·10⁴`).
**Output:** the combinations (numbers separated by spaces), then `count: C`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n, k;
    std::cin >> n >> k;
}
```

```cpp solution
#include <iostream>
#include <vector>

int n, k;
std::vector<int> chosen;
long long count = 0;

void gen(int next) {
    if (static_cast<int>(chosen.size()) == k) {
        for (int i = 0; i < k; ++i) std::cout << (i ? " " : "") << chosen[i];
        std::cout << '\n';
        ++count;
        return;
    }
    int need = k - static_cast<int>(chosen.size());
    for (int v = next; v <= n - need + 1; ++v) {   // leave room for the remaining choices
        chosen.push_back(v);
        gen(v + 1);
        chosen.pop_back();
    }
}

int main() {
    std::cin >> n >> k;
    gen(1);
    std::cout << "count: " << count << '\n';
}
```

```hint
Choose the elements in increasing order: after taking `v`, the next one starts at `v + 1`.
```

```hint
If `need` more elements are required, the next element can be at most `n − need + 1`; larger values
leave too few numbers for the rest.
```

```stdin
4 2
```

```expected
1 2
1 3
1 4
2 3
2 4
3 4
count: 6
```

```stdin
3 3
```

```expected
1 2 3
count: 1
```

```stdin
6 1
```

```expected hidden
1
2
3
4
5
6
count: 6
```

```stdin
10 4
```

```expected hidden
1 2 3 4
1 2 3 5
1 2 3 6
1 2 3 7
1 2 3 8
1 2 3 9
1 2 3 10
1 2 4 5
1 2 4 6
1 2 4 7
1 2 4 8
1 2 4 9
1 2 4 10
1 2 5 6
1 2 5 7
1 2 5 8
1 2 5 9
1 2 5 10
1 2 6 7
1 2 6 8
1 2 6 9
1 2 6 10
1 2 7 8
1 2 7 9
1 2 7 10
1 2 8 9
1 2 8 10
1 2 9 10
1 3 4 5
1 3 4 6
1 3 4 7
1 3 4 8
1 3 4 9
1 3 4 10
1 3 5 6
1 3 5 7
1 3 5 8
1 3 5 9
1 3 5 10
1 3 6 7
1 3 6 8
1 3 6 9
1 3 6 10
1 3 7 8
1 3 7 9
1 3 7 10
1 3 8 9
1 3 8 10
1 3 9 10
1 4 5 6
1 4 5 7
1 4 5 8
1 4 5 9
1 4 5 10
1 4 6 7
1 4 6 8
1 4 6 9
1 4 6 10
1 4 7 8
1 4 7 9
1 4 7 10
1 4 8 9
1 4 8 10
1 4 9 10
1 5 6 7
1 5 6 8
1 5 6 9
1 5 6 10
1 5 7 8
1 5 7 9
1 5 7 10
1 5 8 9
1 5 8 10
1 5 9 10
1 6 7 8
1 6 7 9
1 6 7 10
1 6 8 9
1 6 8 10
1 6 9 10
1 7 8 9
1 7 8 10
1 7 9 10
1 8 9 10
2 3 4 5
2 3 4 6
2 3 4 7
2 3 4 8
2 3 4 9
2 3 4 10
2 3 5 6
2 3 5 7
2 3 5 8
2 3 5 9
2 3 5 10
2 3 6 7
2 3 6 8
2 3 6 9
2 3 6 10
2 3 7 8
2 3 7 9
2 3 7 10
2 3 8 9
2 3 8 10
2 3 9 10
2 4 5 6
2 4 5 7
2 4 5 8
2 4 5 9
2 4 5 10
2 4 6 7
2 4 6 8
2 4 6 9
2 4 6 10
2 4 7 8
2 4 7 9
2 4 7 10
2 4 8 9
2 4 8 10
2 4 9 10
2 5 6 7
2 5 6 8
2 5 6 9
2 5 6 10
2 5 7 8
2 5 7 9
2 5 7 10
2 5 8 9
2 5 8 10
2 5 9 10
2 6 7 8
2 6 7 9
2 6 7 10
2 6 8 9
2 6 8 10
2 6 9 10
2 7 8 9
2 7 8 10
2 7 9 10
2 8 9 10
3 4 5 6
3 4 5 7
3 4 5 8
3 4 5 9
3 4 5 10
3 4 6 7
3 4 6 8
3 4 6 9
3 4 6 10
3 4 7 8
3 4 7 9
3 4 7 10
3 4 8 9
3 4 8 10
3 4 9 10
3 5 6 7
3 5 6 8
3 5 6 9
3 5 6 10
3 5 7 8
3 5 7 9
3 5 7 10
3 5 8 9
3 5 8 10
3 5 9 10
3 6 7 8
3 6 7 9
3 6 7 10
3 6 8 9
3 6 8 10
3 6 9 10
3 7 8 9
3 7 8 10
3 7 9 10
3 8 9 10
4 5 6 7
4 5 6 8
4 5 6 9
4 5 6 10
4 5 7 8
4 5 7 9
4 5 7 10
4 5 8 9
4 5 8 10
4 5 9 10
4 6 7 8
4 6 7 9
4 6 7 10
4 6 8 9
4 6 8 10
4 6 9 10
4 7 8 9
4 7 8 10
4 7 9 10
4 8 9 10
5 6 7 8
5 6 7 9
5 6 7 10
5 6 8 9
5 6 8 10
5 6 9 10
5 7 8 9
5 7 8 10
5 7 9 10
5 8 9 10
6 7 8 9
6 7 8 10
6 7 9 10
6 8 9 10
7 8 9 10
count: 210
```
:::

:::exercise Combination sum without repeats {hard}
Given candidate numbers (possibly with repeated values) and a target, find all **distinct** multisets of
candidates whose sum is exactly the target, using each candidate **at most once** (a value that appears
twice in the input can be used twice).

**Input:** `n T` (`1 ≤ n ≤ 30`, `1 ≤ T ≤ 60`), then `n` integers (`1 ≤ cᵢ ≤ 60`).
**Output:** each combination on its own line, as values in non-decreasing order separated by spaces,
with the lines in lexicographic order (comparing numbers, not characters). Then `count: C`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n, T;
    std::cin >> n >> T;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <vector>

std::vector<int> c, chosen;
long long count = 0;

void gen(std::size_t start, int remaining) {
    if (remaining == 0) {
        for (std::size_t i = 0; i < chosen.size(); ++i) std::cout << (i ? " " : "") << chosen[i];
        std::cout << '\n';
        ++count;
        return;
    }
    for (std::size_t i = start; i < c.size(); ++i) {
        if (c[i] > remaining) break;                        // sorted: everything after is bigger
        if (i > start && c[i] == c[i - 1]) continue;        // same value at this level: duplicate
        chosen.push_back(c[i]);
        gen(i + 1, remaining - c[i]);                       // i + 1: each candidate once
        chosen.pop_back();
    }
}

int main() {
    int n, T;
    std::cin >> n >> T;
    c.resize(n);
    for (int& x : c) std::cin >> x;
    std::sort(c.begin(), c.end());
    gen(0, T);
    std::cout << "count: " << count << '\n';
}
```

```hint
Sort. Then generate like combinations: the next element comes from indices after the last one taken
(`i + 1`, since each candidate is used once).
```

```hint
Duplicates: at one level of the recursion, try each **value** only once (`i > start && c[i] == c[i−1]`
→ skip). Deeper levels may still take the next copy, which is how `1 1 6` is found.
```

```hint
Pruning: since the candidates are sorted, as soon as `c[i]` exceeds the remaining sum, no later
candidate fits either: `break`, don't `continue`. With `n = 30` copies of `1` and target 30 there is
only one answer, but `2³⁰` raw subsets.
```

```stdin
7 8
10 1 2 7 6 1 5
```

```expected
1 1 6
1 2 5
1 7
2 6
count: 4
```

```stdin
3 100
1 2 3
```

```expected
count: 0
```

```stdin
30 30
1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1
```

```expected hidden
1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1
count: 1
```

```stdin
5 5
5 5 5 5 5
```

```expected hidden
5
count: 1
```

```stdin
30 40
1 1 2 2 3 3 4 4 5 5 6 6 7 7 8 8 9 9 10 10 11 11 12 12 13 13 14 14 15 15
```

```expected hidden
1 1 2 2 3 3 4 4 5 5 10
1 1 2 2 3 3 4 4 5 6 9
1 1 2 2 3 3 4 4 5 7 8
1 1 2 2 3 3 4 4 5 15
1 1 2 2 3 3 4 4 6 6 8
1 1 2 2 3 3 4 4 6 7 7
1 1 2 2 3 3 4 4 6 14
1 1 2 2 3 3 4 4 7 13
1 1 2 2 3 3 4 4 8 12
1 1 2 2 3 3 4 4 9 11
1 1 2 2 3 3 4 4 10 10
1 1 2 2 3 3 4 5 5 6 8
1 1 2 2 3 3 4 5 5 7 7
1 1 2 2 3 3 4 5 5 14
1 1 2 2 3 3 4 5 6 6 7
1 1 2 2 3 3 4 5 6 13
1 1 2 2 3 3 4 5 7 12
1 1 2 2 3 3 4 5 8 11
1 1 2 2 3 3 4 5 9 10
1 1 2 2 3 3 4 6 6 12
1 1 2 2 3 3 4 6 7 11
1 1 2 2 3 3 4 6 8 10
1 1 2 2 3 3 4 6 9 9
1 1 2 2 3 3 4 7 7 10
1 1 2 2 3 3 4 7 8 9
1 1 2 2 3 3 4 9 15
1 1 2 2 3 3 4 10 14
1 1 2 2 3 3 4 11 13
1 1 2 2 3 3 4 12 12
1 1 2 2 3 3 5 5 6 12
1 1 2 2 3 3 5 5 7 11
1 1 2 2 3 3 5 5 8 10
1 1 2 2 3 3 5 5 9 9
1 1 2 2 3 3 5 6 6 11
1 1 2 2 3 3 5 6 7 10
1 1 2 2 3 3 5 6 8 9
1 1 2 2 3 3 5 7 7 9
1 1 2 2 3 3 5 7 8 8
1 1 2 2 3 3 5 8 15
1 1 2 2 3 3 5 9 14
1 1 2 2 3 3 5 10 13
1 1 2 2 3 3 5 11 12
1 1 2 2 3 3 6 6 7 9
1 1 2 2 3 3 6 6 8 8
1 1 2 2 3 3 6 7 7 8
1 1 2 2 3 3 6 7 15
1 1 2 2 3 3 6 8 14
1 1 2 2 3 3 6 9 13
1 1 2 2 3 3 6 10 12
1 1 2 2 3 3 6 11 11
1 1 2 2 3 3 7 7 14
1 1 2 2 3 3 7 8 13
1 1 2 2 3 3 7 9 12
1 1 2 2 3 3 7 10 11
1 1 2 2 3 3 8 8 12
1 1 2 2 3 3 8 9 11
1 1 2 2 3 3 8 10 10
1 1 2 2 3 3 9 9 10
1 1 2 2 3 3 13 15
1 1 2 2 3 3 14 14
1 1 2 2 3 4 4 5 5 6 7
1 1 2 2 3 4 4 5 5 13
1 1 2 2 3 4 4 5 6 12
1 1 2 2 3 4 4 5 7 11
1 1 2 2 3 4 4 5 8 10
1 1 2 2 3 4 4 5 9 9
1 1 2 2 3 4 4 6 6 11
1 1 2 2 3 4 4 6 7 10
1 1 2 2 3 4 4 6 8 9
1 1 2 2 3 4 4 7 7 9
1 1 2 2 3 4 4 7 8 8
1 1 2 2 3 4 4 8 15
1 1 2 2 3 4 4 9 14
1 1 2 2 3 4 4 10 13
1 1 2 2 3 4 4 11 12
1 1 2 2 3 4 5 5 6 11
1 1 2 2 3 4 5 5 7 10
1 1 2 2 3 4 5 5 8 9
1 1 2 2 3 4 5 6 6 10
1 1 2 2 3 4 5 6 7 9
1 1 2 2 3 4 5 6 8 8
1 1 2 2 3 4 5 7 7 8
1 1 2 2 3 4 5 7 15
1 1 2 2 3 4 5 8 14
1 1 2 2 3 4 5 9 13
1 1 2 2 3 4 5 10 12
1 1 2 2 3 4 5 11 11
1 1 2 2 3 4 6 6 7 8
1 1 2 2 3 4 6 6 15
1 1 2 2 3 4 6 7 14
1 1 2 2 3 4 6 8 13
1 1 2 2 3 4 6 9 12
1 1 2 2 3 4 6 10 11
1 1 2 2 3 4 7 7 13
1 1 2 2 3 4 7 8 12
1 1 2 2 3 4 7 9 11
1 1 2 2 3 4 7 10 10
1 1 2 2 3 4 8 8 11
1 1 2 2 3 4 8 9 10
1 1 2 2 3 4 12 15
1 1 2 2 3 4 13 14
1 1 2 2 3 5 5 6 6 9
1 1 2 2 3 5 5 6 7 8
1 1 2 2 3 5 5 6 15
1 1 2 2 3 5 5 7 14
1 1 2 2 3 5 5 8 13
1 1 2 2 3 5 5 9 12
1 1 2 2 3 5 5 10 11
1 1 2 2 3 5 6 6 7 7
1 1 2 2 3 5 6 6 14
1 1 2 2 3 5 6 7 13
1 1 2 2 3 5 6 8 12
1 1 2 2 3 5 6 9 11
1 1 2 2 3 5 6 10 10
1 1 2 2 3 5 7 7 12
1 1 2 2 3 5 7 8 11
1 1 2 2 3 5 7 9 10
1 1 2 2 3 5 8 8 10
1 1 2 2 3 5 8 9 9
1 1 2 2 3 5 11 15
1 1 2 2 3 5 12 14
1 1 2 2 3 5 13 13
1 1 2 2 3 6 6 7 12
1 1 2 2 3 6 6 8 11
1 1 2 2 3 6 6 9 10
1 1 2 2 3 6 7 7 11
1 1 2 2 3 6 7 8 10
1 1 2 2 3 6 7 9 9
1 1 2 2 3 6 8 8 9
1 1 2 2 3 6 10 15
1 1 2 2 3 6 11 14
1 1 2 2 3 6 12 13
1 1 2 2 3 7 7 8 9
1 1 2 2 3 7 9 15
1 1 2 2 3 7 10 14
1 1 2 2 3 7 11 13
1 1 2 2 3 7 12 12
1 1 2 2 3 8 8 15
1 1 2 2 3 8 9 14
1 1 2 2 3 8 10 13
1 1 2 2 3 8 11 12
1 1 2 2 3 9 9 13
1 1 2 2 3 9 10 12
1 1 2 2 3 9 11 11
1 1 2 2 3 10 10 11
1 1 2 2 4 4 5 5 6 10
1 1 2 2 4 4 5 5 7 9
1 1 2 2 4 4 5 5 8 8
1 1 2 2 4 4 5 6 6 9
1 1 2 2 4 4 5 6 7 8
1 1 2 2 4 4 5 6 15
1 1 2 2 4 4 5 7 14
1 1 2 2 4 4 5 8 13
1 1 2 2 4 4 5 9 12
1 1 2 2 4 4 5 10 11
1 1 2 2 4 4 6 6 7 7
1 1 2 2 4 4 6 6 14
1 1 2 2 4 4 6 7 13
1 1 2 2 4 4 6 8 12
1 1 2 2 4 4 6 9 11
1 1 2 2 4 4 6 10 10
1 1 2 2 4 4 7 7 12
1 1 2 2 4 4 7 8 11
1 1 2 2 4 4 7 9 10
1 1 2 2 4 4 8 8 10
1 1 2 2 4 4 8 9 9
1 1 2 2 4 4 11 15
1 1 2 2 4 4 12 14
1 1 2 2 4 4 13 13
1 1 2 2 4 5 5 6 6 8
1 1 2 2 4 5 5 6 7 7
1 1 2 2 4 5 5 6 14
1 1 2 2 4 5 5 7 13
1 1 2 2 4 5 5 8 12
1 1 2 2 4 5 5 9 11
1 1 2 2 4 5 5 10 10
1 1 2 2 4 5 6 6 13
1 1 2 2 4 5 6 7 12
1 1 2 2 4 5 6 8 11
1 1 2 2 4 5 6 9 10
1 1 2 2 4 5 7 7 11
1 1 2 2 4 5 7 8 10
1 1 2 2 4 5 7 9 9
1 1 2 2 4 5 8 8 9
1 1 2 2 4 5 10 15
1 1 2 2 4 5 11 14
1 1 2 2 4 5 12 13
1 1 2 2 4 6 6 7 11
1 1 2 2 4 6 6 8 10
1 1 2 2 4 6 6 9 9
1 1 2 2 4 6 7 7 10
1 1 2 2 4 6 7 8 9
1 1 2 2 4 6 9 15
1 1 2 2 4 6 10 14
1 1 2 2 4 6 11 13
1 1 2 2 4 6 12 12
1 1 2 2 4 7 7 8 8
1 1 2 2 4 7 8 15
1 1 2 2 4 7 9 14
1 1 2 2 4 7 10 13
1 1 2 2 4 7 11 12
1 1 2 2 4 8 8 14
1 1 2 2 4 8 9 13
1 1 2 2 4 8 10 12
1 1 2 2 4 8 11 11
1 1 2 2 4 9 9 12
1 1 2 2 4 9 10 11
1 1 2 2 4 15 15
1 1 2 2 5 5 6 6 12
1 1 2 2 5 5 6 7 11
1 1 2 2 5 5 6 8 10
1 1 2 2 5 5 6 9 9
1 1 2 2 5 5 7 7 10
1 1 2 2 5 5 7 8 9
1 1 2 2 5 5 9 15
1 1 2 2 5 5 10 14
1 1 2 2 5 5 11 13
1 1 2 2 5 5 12 12
1 1 2 2 5 6 6 7 10
1 1 2 2 5 6 6 8 9
1 1 2 2 5 6 7 7 9
1 1 2 2 5 6 7 8 8
1 1 2 2 5 6 8 15
1 1 2 2 5 6 9 14
1 1 2 2 5 6 10 13
1 1 2 2 5 6 11 12
1 1 2 2 5 7 7 15
1 1 2 2 5 7 8 14
1 1 2 2 5 7 9 13
1 1 2 2 5 7 10 12
1 1 2 2 5 7 11 11
1 1 2 2 5 8 8 13
1 1 2 2 5 8 9 12
1 1 2 2 5 8 10 11
1 1 2 2 5 9 9 11
1 1 2 2 5 9 10 10
1 1 2 2 5 14 15
1 1 2 2 6 6 7 7 8
1 1 2 2 6 6 7 15
1 1 2 2 6 6 8 14
1 1 2 2 6 6 9 13
1 1 2 2 6 6 10 12
1 1 2 2 6 6 11 11
1 1 2 2 6 7 7 14
1 1 2 2 6 7 8 13
1 1 2 2 6 7 9 12
1 1 2 2 6 7 10 11
1 1 2 2 6 8 8 12
1 1 2 2 6 8 9 11
1 1 2 2 6 8 10 10
1 1 2 2 6 9 9 10
1 1 2 2 6 13 15
1 1 2 2 6 14 14
1 1 2 2 7 7 8 12
1 1 2 2 7 7 9 11
1 1 2 2 7 7 10 10
1 1 2 2 7 8 8 11
1 1 2 2 7 8 9 10
1 1 2 2 7 12 15
1 1 2 2 7 13 14
1 1 2 2 8 8 9 9
1 1 2 2 8 11 15
1 1 2 2 8 12 14
1 1 2 2 8 13 13
1 1 2 2 9 10 15
1 1 2 2 9 11 14
1 1 2 2 9 12 13
1 1 2 2 10 10 14
1 1 2 2 10 11 13
1 1 2 2 10 12 12
1 1 2 2 11 11 12
1 1 2 3 3 4 4 5 5 6 6
1 1 2 3 3 4 4 5 5 12
1 1 2 3 3 4 4 5 6 11
1 1 2 3 3 4 4 5 7 10
1 1 2 3 3 4 4 5 8 9
1 1 2 3 3 4 4 6 6 10
1 1 2 3 3 4 4 6 7 9
1 1 2 3 3 4 4 6 8 8
1 1 2 3 3 4 4 7 7 8
1 1 2 3 3 4 4 7 15
1 1 2 3 3 4 4 8 14
1 1 2 3 3 4 4 9 13
1 1 2 3 3 4 4 10 12
1 1 2 3 3 4 4 11 11
1 1 2 3 3 4 5 5 6 10
1 1 2 3 3 4 5 5 7 9
1 1 2 3 3 4 5 5 8 8
1 1 2 3 3 4 5 6 6 9
1 1 2 3 3 4 5 6 7 8
1 1 2 3 3 4 5 6 15
1 1 2 3 3 4 5 7 14
1 1 2 3 3 4 5 8 13
1 1 2 3 3 4 5 9 12
1 1 2 3 3 4 5 10 11
1 1 2 3 3 4 6 6 7 7
1 1 2 3 3 4 6 6 14
1 1 2 3 3 4 6 7 13
1 1 2 3 3 4 6 8 12
1 1 2 3 3 4 6 9 11
1 1 2 3 3 4 6 10 10
1 1 2 3 3 4 7 7 12
1 1 2 3 3 4 7 8 11
1 1 2 3 3 4 7 9 10
1 1 2 3 3 4 8 8 10
1 1 2 3 3 4 8 9 9
1 1 2 3 3 4 11 15
1 1 2 3 3 4 12 14
1 1 2 3 3 4 13 13
1 1 2 3 3 5 5 6 6 8
1 1 2 3 3 5 5 6 7 7
1 1 2 3 3 5 5 6 14
1 1 2 3 3 5 5 7 13
1 1 2 3 3 5 5 8 12
1 1 2 3 3 5 5 9 11
1 1 2 3 3 5 5 10 10
1 1 2 3 3 5 6 6 13
1 1 2 3 3 5 6 7 12
1 1 2 3 3 5 6 8 11
1 1 2 3 3 5 6 9 10
1 1 2 3 3 5 7 7 11
1 1 2 3 3 5 7 8 10
1 1 2 3 3 5 7 9 9
1 1 2 3 3 5 8 8 9
1 1 2 3 3 5 10 15
1 1 2 3 3 5 11 14
1 1 2 3 3 5 12 13
1 1 2 3 3 6 6 7 11
1 1 2 3 3 6 6 8 10
1 1 2 3 3 6 6 9 9
1 1 2 3 3 6 7 7 10
1 1 2 3 3 6 7 8 9
1 1 2 3 3 6 9 15
1 1 2 3 3 6 10 14
1 1 2 3 3 6 11 13
1 1 2 3 3 6 12 12
1 1 2 3 3 7 7 8 8
1 1 2 3 3 7 8 15
1 1 2 3 3 7 9 14
1 1 2 3 3 7 10 13
1 1 2 3 3 7 11 12
1 1 2 3 3 8 8 14
1 1 2 3 3 8 9 13
1 1 2 3 3 8 10 12
1 1 2 3 3 8 11 11
1 1 2 3 3 9 9 12
1 1 2 3 3 9 10 11
1 1 2 3 3 15 15
1 1 2 3 4 4 5 5 6 9
1 1 2 3 4 4 5 5 7 8
1 1 2 3 4 4 5 5 15
1 1 2 3 4 4 5 6 6 8
1 1 2 3 4 4 5 6 7 7
1 1 2 3 4 4 5 6 14
1 1 2 3 4 4 5 7 13
1 1 2 3 4 4 5 8 12
1 1 2 3 4 4 5 9 11
1 1 2 3 4 4 5 10 10
1 1 2 3 4 4 6 6 13
1 1 2 3 4 4 6 7 12
1 1 2 3 4 4 6 8 11
1 1 2 3 4 4 6 9 10
1 1 2 3 4 4 7 7 11
1 1 2 3 4 4 7 8 10
1 1 2 3 4 4 7 9 9
1 1 2 3 4 4 8 8 9
1 1 2 3 4 4 10 15
1 1 2 3 4 4 11 14
1 1 2 3 4 4 12 13
1 1 2 3 4 5 5 6 6 7
1 1 2 3 4 5 5 6 13
1 1 2 3 4 5 5 7 12
1 1 2 3 4 5 5 8 11
1 1 2 3 4 5 5 9 10
1 1 2 3 4 5 6 6 12
1 1 2 3 4 5 6 7 11
1 1 2 3 4 5 6 8 10
1 1 2 3 4 5 6 9 9
1 1 2 3 4 5 7 7 10
1 1 2 3 4 5 7 8 9
1 1 2 3 4 5 9 15
1 1 2 3 4 5 10 14
1 1 2 3 4 5 11 13
1 1 2 3 4 5 12 12
1 1 2 3 4 6 6 7 10
1 1 2 3 4 6 6 8 9
1 1 2 3 4 6 7 7 9
1 1 2 3 4 6 7 8 8
1 1 2 3 4 6 8 15
1 1 2 3 4 6 9 14
1 1 2 3 4 6 10 13
1 1 2 3 4 6 11 12
1 1 2 3 4 7 7 15
1 1 2 3 4 7 8 14
1 1 2 3 4 7 9 13
1 1 2 3 4 7 10 12
1 1 2 3 4 7 11 11
1 1 2 3 4 8 8 13
1 1 2 3 4 8 9 12
1 1 2 3 4 8 10 11
1 1 2 3 4 9 9 11
1 1 2 3 4 9 10 10
1 1 2 3 4 14 15
1 1 2 3 5 5 6 6 11
1 1 2 3 5 5 6 7 10
1 1 2 3 5 5 6 8 9
1 1 2 3 5 5 7 7 9
1 1 2 3 5 5 7 8 8
1 1 2 3 5 5 8 15
1 1 2 3 5 5 9 14
1 1 2 3 5 5 10 13
1 1 2 3 5 5 11 12
1 1 2 3 5 6 6 7 9
1 1 2 3 5 6 6 8 8
1 1 2 3 5 6 7 7 8
1 1 2 3 5 6 7 15
1 1 2 3 5 6 8 14
1 1 2 3 5 6 9 13
1 1 2 3 5 6 10 12
1 1 2 3 5 6 11 11
1 1 2 3 5 7 7 14
1 1 2 3 5 7 8 13
1 1 2 3 5 7 9 12
1 1 2 3 5 7 10 11
1 1 2 3 5 8 8 12
1 1 2 3 5 8 9 11
1 1 2 3 5 8 10 10
1 1 2 3 5 9 9 10
1 1 2 3 5 13 15
1 1 2 3 5 14 14
1 1 2 3 6 6 7 14
1 1 2 3 6 6 8 13
1 1 2 3 6 6 9 12
1 1 2 3 6 6 10 11
1 1 2 3 6 7 7 13
1 1 2 3 6 7 8 12
1 1 2 3 6 7 9 11
1 1 2 3 6 7 10 10
1 1 2 3 6 8 8 11
1 1 2 3 6 8 9 10
1 1 2 3 6 12 15
1 1 2 3 6 13 14
1 1 2 3 7 7 8 11
1 1 2 3 7 7 9 10
1 1 2 3 7 8 8 10
1 1 2 3 7 8 9 9
1 1 2 3 7 11 15
1 1 2 3 7 12 14
1 1 2 3 7 13 13
1 1 2 3 8 10 15
1 1 2 3 8 11 14
1 1 2 3 8 12 13
1 1 2 3 9 9 15
1 1 2 3 9 10 14
1 1 2 3 9 11 13
1 1 2 3 9 12 12
1 1 2 3 10 10 13
1 1 2 3 10 11 12
1 1 2 4 4 5 5 6 12
1 1 2 4 4 5 5 7 11
1 1 2 4 4 5 5 8 10
1 1 2 4 4 5 5 9 9
1 1 2 4 4 5 6 6 11
1 1 2 4 4 5 6 7 10
1 1 2 4 4 5 6 8 9
1 1 2 4 4 5 7 7 9
1 1 2 4 4 5 7 8 8
1 1 2 4 4 5 8 15
1 1 2 4 4 5 9 14
1 1 2 4 4 5 10 13
1 1 2 4 4 5 11 12
1 1 2 4 4 6 6 7 9
1 1 2 4 4 6 6 8 8
1 1 2 4 4 6 7 7 8
1 1 2 4 4 6 7 15
1 1 2 4 4 6 8 14
1 1 2 4 4 6 9 13
1 1 2 4 4 6 10 12
1 1 2 4 4 6 11 11
1 1 2 4 4 7 7 14
1 1 2 4 4 7 8 13
1 1 2 4 4 7 9 12
1 1 2 4 4 7 10 11
1 1 2 4 4 8 8 12
1 1 2 4 4 8 9 11
1 1 2 4 4 8 10 10
1 1 2 4 4 9 9 10
1 1 2 4 4 13 15
1 1 2 4 4 14 14
1 1 2 4 5 5 6 6 10
1 1 2 4 5 5 6 7 9
1 1 2 4 5 5 6 8 8
1 1 2 4 5 5 7 7 8
1 1 2 4 5 5 7 15
1 1 2 4 5 5 8 14
1 1 2 4 5 5 9 13
1 1 2 4 5 5 10 12
1 1 2 4 5 5 11 11
1 1 2 4 5 6 6 7 8
1 1 2 4 5 6 6 15
1 1 2 4 5 6 7 14
1 1 2 4 5 6 8 13
1 1 2 4 5 6 9 12
1 1 2 4 5 6 10 11
1 1 2 4 5 7 7 13
1 1 2 4 5 7 8 12
1 1 2 4 5 7 9 11
1 1 2 4 5 7 10 10
1 1 2 4 5 8 8 11
1 1 2 4 5 8 9 10
1 1 2 4 5 12 15
1 1 2 4 5 13 14
1 1 2 4 6 6 7 13
1 1 2 4 6 6 8 12
1 1 2 4 6 6 9 11
1 1 2 4 6 6 10 10
1 1 2 4 6 7 7 12
1 1 2 4 6 7 8 11
1 1 2 4 6 7 9 10
1 1 2 4 6 8 8 10
1 1 2 4 6 8 9 9
1 1 2 4 6 11 15
1 1 2 4 6 12 14
1 1 2 4 6 13 13
1 1 2 4 7 7 8 10
1 1 2 4 7 7 9 9
1 1 2 4 7 8 8 9
1 1 2 4 7 10 15
1 1 2 4 7 11 14
1 1 2 4 7 12 13
1 1 2 4 8 9 15
1 1 2 4 8 10 14
1 1 2 4 8 11 13
1 1 2 4 8 12 12
1 1 2 4 9 9 14
1 1 2 4 9 10 13
1 1 2 4 9 11 12
1 1 2 4 10 10 12
1 1 2 4 10 11 11
1 1 2 5 5 6 6 7 7
1 1 2 5 5 6 6 14
1 1 2 5 5 6 7 13
1 1 2 5 5 6 8 12
1 1 2 5 5 6 9 11
1 1 2 5 5 6 10 10
1 1 2 5 5 7 7 12
1 1 2 5 5 7 8 11
1 1 2 5 5 7 9 10
1 1 2 5 5 8 8 10
1 1 2 5 5 8 9 9
1 1 2 5 5 11 15
1 1 2 5 5 12 14
1 1 2 5 5 13 13
1 1 2 5 6 6 7 12
1 1 2 5 6 6 8 11
1 1 2 5 6 6 9 10
1 1 2 5 6 7 7 11
1 1 2 5 6 7 8 10
1 1 2 5 6 7 9 9
1 1 2 5 6 8 8 9
1 1 2 5 6 10 15
1 1 2 5 6 11 14
1 1 2 5 6 12 13
1 1 2 5 7 7 8 9
1 1 2 5 7 9 15
1 1 2 5 7 10 14
1 1 2 5 7 11 13
1 1 2 5 7 12 12
1 1 2 5 8 8 15
1 1 2 5 8 9 14
1 1 2 5 8 10 13
1 1 2 5 8 11 12
1 1 2 5 9 9 13
1 1 2 5 9 10 12
1 1 2 5 9 11 11
1 1 2 5 10 10 11
1 1 2 6 6 7 7 10
1 1 2 6 6 7 8 9
1 1 2 6 6 9 15
1 1 2 6 6 10 14
1 1 2 6 6 11 13
1 1 2 6 6 12 12
1 1 2 6 7 7 8 8
1 1 2 6 7 8 15
1 1 2 6 7 9 14
1 1 2 6 7 10 13
1 1 2 6 7 11 12
1 1 2 6 8 8 14
1 1 2 6 8 9 13
1 1 2 6 8 10 12
1 1 2 6 8 11 11
1 1 2 6 9 9 12
1 1 2 6 9 10 11
1 1 2 6 15 15
1 1 2 7 7 8 14
1 1 2 7 7 9 13
1 1 2 7 7 10 12
1 1 2 7 7 11 11
1 1 2 7 8 8 13
1 1 2 7 8 9 12
1 1 2 7 8 10 11
1 1 2 7 9 9 11
1 1 2 7 9 10 10
1 1 2 7 14 15
1 1 2 8 8 9 11
1 1 2 8 8 10 10
1 1 2 8 9 9 10
1 1 2 8 13 15
1 1 2 8 14 14
1 1 2 9 12 15
1 1 2 9 13 14
1 1 2 10 11 15
1 1 2 10 12 14
1 1 2 10 13 13
1 1 2 11 11 14
1 1 2 11 12 13
1 1 3 3 4 4 5 5 6 8
1 1 3 3 4 4 5 5 7 7
1 1 3 3 4 4 5 5 14
1 1 3 3 4 4 5 6 6 7
1 1 3 3 4 4 5 6 13
1 1 3 3 4 4 5 7 12
1 1 3 3 4 4 5 8 11
1 1 3 3 4 4 5 9 10
1 1 3 3 4 4 6 6 12
1 1 3 3 4 4 6 7 11
1 1 3 3 4 4 6 8 10
1 1 3 3 4 4 6 9 9
1 1 3 3 4 4 7 7 10
1 1 3 3 4 4 7 8 9
1 1 3 3 4 4 9 15
1 1 3 3 4 4 10 14
1 1 3 3 4 4 11 13
1 1 3 3 4 4 12 12
1 1 3 3 4 5 5 6 12
1 1 3 3 4 5 5 7 11
1 1 3 3 4 5 5 8 10
1 1 3 3 4 5 5 9 9
1 1 3 3 4 5 6 6 11
1 1 3 3 4 5 6 7 10
1 1 3 3 4 5 6 8 9
1 1 3 3 4 5 7 7 9
1 1 3 3 4 5 7 8 8
1 1 3 3 4 5 8 15
1 1 3 3 4 5 9 14
1 1 3 3 4 5 10 13
1 1 3 3 4 5 11 12
1 1 3 3 4 6 6 7 9
1 1 3 3 4 6 6 8 8
1 1 3 3 4 6 7 7 8
1 1 3 3 4 6 7 15
1 1 3 3 4 6 8 14
1 1 3 3 4 6 9 13
1 1 3 3 4 6 10 12
1 1 3 3 4 6 11 11
1 1 3 3 4 7 7 14
1 1 3 3 4 7 8 13
1 1 3 3 4 7 9 12
1 1 3 3 4 7 10 11
1 1 3 3 4 8 8 12
1 1 3 3 4 8 9 11
1 1 3 3 4 8 10 10
1 1 3 3 4 9 9 10
1 1 3 3 4 13 15
1 1 3 3 4 14 14
1 1 3 3 5 5 6 6 10
1 1 3 3 5 5 6 7 9
1 1 3 3 5 5 6 8 8
1 1 3 3 5 5 7 7 8
1 1 3 3 5 5 7 15
1 1 3 3 5 5 8 14
1 1 3 3 5 5 9 13
1 1 3 3 5 5 10 12
1 1 3 3 5 5 11 11
1 1 3 3 5 6 6 7 8
1 1 3 3 5 6 6 15
1 1 3 3 5 6 7 14
1 1 3 3 5 6 8 13
1 1 3 3 5 6 9 12
1 1 3 3 5 6 10 11
1 1 3 3 5 7 7 13
1 1 3 3 5 7 8 12
1 1 3 3 5 7 9 11
1 1 3 3 5 7 10 10
1 1 3 3 5 8 8 11
1 1 3 3 5 8 9 10
1 1 3 3 5 12 15
1 1 3 3 5 13 14
1 1 3 3 6 6 7 13
1 1 3 3 6 6 8 12
1 1 3 3 6 6 9 11
1 1 3 3 6 6 10 10
1 1 3 3 6 7 7 12
1 1 3 3 6 7 8 11
1 1 3 3 6 7 9 10
1 1 3 3 6 8 8 10
1 1 3 3 6 8 9 9
1 1 3 3 6 11 15
1 1 3 3 6 12 14
1 1 3 3 6 13 13
1 1 3 3 7 7 8 10
1 1 3 3 7 7 9 9
1 1 3 3 7 8 8 9
1 1 3 3 7 10 15
1 1 3 3 7 11 14
1 1 3 3 7 12 13
1 1 3 3 8 9 15
1 1 3 3 8 10 14
1 1 3 3 8 11 13
1 1 3 3 8 12 12
1 1 3 3 9 9 14
1 1 3 3 9 10 13
1 1 3 3 9 11 12
1 1 3 3 10 10 12
1 1 3 3 10 11 11
1 1 3 4 4 5 5 6 11
1 1 3 4 4 5 5 7 10
1 1 3 4 4 5 5 8 9
1 1 3 4 4 5 6 6 10
1 1 3 4 4 5 6 7 9
1 1 3 4 4 5 6 8 8
1 1 3 4 4 5 7 7 8
1 1 3 4 4 5 7 15
1 1 3 4 4 5 8 14
1 1 3 4 4 5 9 13
1 1 3 4 4 5 10 12
1 1 3 4 4 5 11 11
1 1 3 4 4 6 6 7 8
1 1 3 4 4 6 6 15
1 1 3 4 4 6 7 14
1 1 3 4 4 6 8 13
1 1 3 4 4 6 9 12
1 1 3 4 4 6 10 11
1 1 3 4 4 7 7 13
1 1 3 4 4 7 8 12
1 1 3 4 4 7 9 11
1 1 3 4 4 7 10 10
1 1 3 4 4 8 8 11
1 1 3 4 4 8 9 10
1 1 3 4 4 12 15
1 1 3 4 4 13 14
1 1 3 4 5 5 6 6 9
1 1 3 4 5 5 6 7 8
1 1 3 4 5 5 6 15
1 1 3 4 5 5 7 14
1 1 3 4 5 5 8 13
1 1 3 4 5 5 9 12
1 1 3 4 5 5 10 11
1 1 3 4 5 6 6 7 7
1 1 3 4 5 6 6 14
1 1 3 4 5 6 7 13
1 1 3 4 5 6 8 12
1 1 3 4 5 6 9 11
1 1 3 4 5 6 10 10
1 1 3 4 5 7 7 12
1 1 3 4 5 7 8 11
1 1 3 4 5 7 9 10
1 1 3 4 5 8 8 10
1 1 3 4 5 8 9 9
1 1 3 4 5 11 15
1 1 3 4 5 12 14
1 1 3 4 5 13 13
1 1 3 4 6 6 7 12
1 1 3 4 6 6 8 11
1 1 3 4 6 6 9 10
1 1 3 4 6 7 7 11
1 1 3 4 6 7 8 10
1 1 3 4 6 7 9 9
1 1 3 4 6 8 8 9
1 1 3 4 6 10 15
1 1 3 4 6 11 14
1 1 3 4 6 12 13
1 1 3 4 7 7 8 9
1 1 3 4 7 9 15
1 1 3 4 7 10 14
1 1 3 4 7 11 13
1 1 3 4 7 12 12
1 1 3 4 8 8 15
1 1 3 4 8 9 14
1 1 3 4 8 10 13
1 1 3 4 8 11 12
1 1 3 4 9 9 13
1 1 3 4 9 10 12
1 1 3 4 9 11 11
1 1 3 4 10 10 11
1 1 3 5 5 6 6 13
1 1 3 5 5 6 7 12
1 1 3 5 5 6 8 11
1 1 3 5 5 6 9 10
1 1 3 5 5 7 7 11
1 1 3 5 5 7 8 10
1 1 3 5 5 7 9 9
1 1 3 5 5 8 8 9
1 1 3 5 5 10 15
1 1 3 5 5 11 14
1 1 3 5 5 12 13
1 1 3 5 6 6 7 11
1 1 3 5 6 6 8 10
1 1 3 5 6 6 9 9
1 1 3 5 6 7 7 10
1 1 3 5 6 7 8 9
1 1 3 5 6 9 15
1 1 3 5 6 10 14
1 1 3 5 6 11 13
1 1 3 5 6 12 12
1 1 3 5 7 7 8 8
1 1 3 5 7 8 15
1 1 3 5 7 9 14
1 1 3 5 7 10 13
1 1 3 5 7 11 12
1 1 3 5 8 8 14
1 1 3 5 8 9 13
1 1 3 5 8 10 12
1 1 3 5 8 11 11
1 1 3 5 9 9 12
1 1 3 5 9 10 11
1 1 3 5 15 15
1 1 3 6 6 7 7 9
1 1 3 6 6 7 8 8
1 1 3 6 6 8 15
1 1 3 6 6 9 14
1 1 3 6 6 10 13
1 1 3 6 6 11 12
1 1 3 6 7 7 15
1 1 3 6 7 8 14
1 1 3 6 7 9 13
1 1 3 6 7 10 12
1 1 3 6 7 11 11
1 1 3 6 8 8 13
1 1 3 6 8 9 12
1 1 3 6 8 10 11
1 1 3 6 9 9 11
1 1 3 6 9 10 10
1 1 3 6 14 15
1 1 3 7 7 8 13
1 1 3 7 7 9 12
1 1 3 7 7 10 11
1 1 3 7 8 8 12
1 1 3 7 8 9 11
1 1 3 7 8 10 10
1 1 3 7 9 9 10
1 1 3 7 13 15
1 1 3 7 14 14
1 1 3 8 8 9 10
1 1 3 8 12 15
1 1 3 8 13 14
1 1 3 9 11 15
1 1 3 9 12 14
1 1 3 9 13 13
1 1 3 10 10 15
1 1 3 10 11 14
1 1 3 10 12 13
1 1 3 11 11 13
1 1 3 11 12 12
1 1 4 4 5 5 6 6 8
1 1 4 4 5 5 6 7 7
1 1 4 4 5 5 6 14
1 1 4 4 5 5 7 13
1 1 4 4 5 5 8 12
1 1 4 4 5 5 9 11
1 1 4 4 5 5 10 10
1 1 4 4 5 6 6 13
1 1 4 4 5 6 7 12
1 1 4 4 5 6 8 11
1 1 4 4 5 6 9 10
1 1 4 4 5 7 7 11
1 1 4 4 5 7 8 10
1 1 4 4 5 7 9 9
1 1 4 4 5 8 8 9
1 1 4 4 5 10 15
1 1 4 4 5 11 14
1 1 4 4 5 12 13
1 1 4 4 6 6 7 11
1 1 4 4 6 6 8 10
1 1 4 4 6 6 9 9
1 1 4 4 6 7 7 10
1 1 4 4 6 7 8 9
1 1 4 4 6 9 15
1 1 4 4 6 10 14
1 1 4 4 6 11 13
1 1 4 4 6 12 12
1 1 4 4 7 7 8 8
1 1 4 4 7 8 15
1 1 4 4 7 9 14
1 1 4 4 7 10 13
1 1 4 4 7 11 12
1 1 4 4 8 8 14
1 1 4 4 8 9 13
1 1 4 4 8 10 12
1 1 4 4 8 11 11
1 1 4 4 9 9 12
1 1 4 4 9 10 11
1 1 4 4 15 15
1 1 4 5 5 6 6 12
1 1 4 5 5 6 7 11
1 1 4 5 5 6 8 10
1 1 4 5 5 6 9 9
1 1 4 5 5 7 7 10
1 1 4 5 5 7 8 9
1 1 4 5 5 9 15
1 1 4 5 5 10 14
1 1 4 5 5 11 13
1 1 4 5 5 12 12
1 1 4 5 6 6 7 10
1 1 4 5 6 6 8 9
1 1 4 5 6 7 7 9
1 1 4 5 6 7 8 8
1 1 4 5 6 8 15
1 1 4 5 6 9 14
1 1 4 5 6 10 13
1 1 4 5 6 11 12
1 1 4 5 7 7 15
1 1 4 5 7 8 14
1 1 4 5 7 9 13
1 1 4 5 7 10 12
1 1 4 5 7 11 11
1 1 4 5 8 8 13
1 1 4 5 8 9 12
1 1 4 5 8 10 11
1 1 4 5 9 9 11
1 1 4 5 9 10 10
1 1 4 5 14 15
1 1 4 6 6 7 7 8
1 1 4 6 6 7 15
1 1 4 6 6 8 14
1 1 4 6 6 9 13
1 1 4 6 6 10 12
1 1 4 6 6 11 11
1 1 4 6 7 7 14
1 1 4 6 7 8 13
1 1 4 6 7 9 12
1 1 4 6 7 10 11
1 1 4 6 8 8 12
1 1 4 6 8 9 11
1 1 4 6 8 10 10
1 1 4 6 9 9 10
1 1 4 6 13 15
1 1 4 6 14 14
1 1 4 7 7 8 12
1 1 4 7 7 9 11
1 1 4 7 7 10 10
1 1 4 7 8 8 11
1 1 4 7 8 9 10
1 1 4 7 12 15
1 1 4 7 13 14
1 1 4 8 8 9 9
1 1 4 8 11 15
1 1 4 8 12 14
1 1 4 8 13 13
1 1 4 9 10 15
1 1 4 9 11 14
1 1 4 9 12 13
1 1 4 10 10 14
1 1 4 10 11 13
1 1 4 10 12 12
1 1 4 11 11 12
1 1 5 5 6 6 7 9
1 1 5 5 6 6 8 8
1 1 5 5 6 7 7 8
1 1 5 5 6 7 15
1 1 5 5 6 8 14
1 1 5 5 6 9 13
1 1 5 5 6 10 12
1 1 5 5 6 11 11
1 1 5 5 7 7 14
1 1 5 5 7 8 13
1 1 5 5 7 9 12
1 1 5 5 7 10 11
1 1 5 5 8 8 12
1 1 5 5 8 9 11
1 1 5 5 8 10 10
1 1 5 5 9 9 10
1 1 5 5 13 15
1 1 5 5 14 14
1 1 5 6 6 7 14
1 1 5 6 6 8 13
1 1 5 6 6 9 12
1 1 5 6 6 10 11
1 1 5 6 7 7 13
1 1 5 6 7 8 12
1 1 5 6 7 9 11
1 1 5 6 7 10 10
1 1 5 6 8 8 11
1 1 5 6 8 9 10
1 1 5 6 12 15
1 1 5 6 13 14
1 1 5 7 7 8 11
1 1 5 7 7 9 10
1 1 5 7 8 8 10
1 1 5 7 8 9 9
1 1 5 7 11 15
1 1 5 7 12 14
1 1 5 7 13 13
1 1 5 8 10 15
1 1 5 8 11 14
1 1 5 8 12 13
1 1 5 9 9 15
1 1 5 9 10 14
1 1 5 9 11 13
1 1 5 9 12 12
1 1 5 10 10 13
1 1 5 10 11 12
1 1 6 6 7 7 12
1 1 6 6 7 8 11
1 1 6 6 7 9 10
1 1 6 6 8 8 10
1 1 6 6 8 9 9
1 1 6 6 11 15
1 1 6 6 12 14
1 1 6 6 13 13
1 1 6 7 7 8 10
1 1 6 7 7 9 9
1 1 6 7 8 8 9
1 1 6 7 10 15
1 1 6 7 11 14
1 1 6 7 12 13
1 1 6 8 9 15
1 1 6 8 10 14
1 1 6 8 11 13
1 1 6 8 12 12
1 1 6 9 9 14
1 1 6 9 10 13
1 1 6 9 11 12
1 1 6 10 10 12
1 1 6 10 11 11
1 1 7 7 9 15
1 1 7 7 10 14
1 1 7 7 11 13
1 1 7 7 12 12
1 1 7 8 8 15
1 1 7 8 9 14
1 1 7 8 10 13
1 1 7 8 11 12
1 1 7 9 9 13
1 1 7 9 10 12
1 1 7 9 11 11
1 1 7 10 10 11
1 1 8 8 9 13
1 1 8 8 10 12
1 1 8 8 11 11
1 1 8 9 9 12
1 1 8 9 10 11
1 1 8 15 15
1 1 9 9 10 10
1 1 9 14 15
1 1 10 13 15
1 1 10 14 14
1 1 11 12 15
1 1 11 13 14
1 1 12 12 14
1 1 12 13 13
1 2 2 3 3 4 4 5 5 11
1 2 2 3 3 4 4 5 6 10
1 2 2 3 3 4 4 5 7 9
1 2 2 3 3 4 4 5 8 8
1 2 2 3 3 4 4 6 6 9
1 2 2 3 3 4 4 6 7 8
1 2 2 3 3 4 4 6 15
1 2 2 3 3 4 4 7 14
1 2 2 3 3 4 4 8 13
1 2 2 3 3 4 4 9 12
1 2 2 3 3 4 4 10 11
1 2 2 3 3 4 5 5 6 9
1 2 2 3 3 4 5 5 7 8
1 2 2 3 3 4 5 5 15
1 2 2 3 3 4 5 6 6 8
1 2 2 3 3 4 5 6 7 7
1 2 2 3 3 4 5 6 14
1 2 2 3 3 4 5 7 13
1 2 2 3 3 4 5 8 12
1 2 2 3 3 4 5 9 11
1 2 2 3 3 4 5 10 10
1 2 2 3 3 4 6 6 13
1 2 2 3 3 4 6 7 12
1 2 2 3 3 4 6 8 11
1 2 2 3 3 4 6 9 10
1 2 2 3 3 4 7 7 11
1 2 2 3 3 4 7 8 10
1 2 2 3 3 4 7 9 9
1 2 2 3 3 4 8 8 9
1 2 2 3 3 4 10 15
1 2 2 3 3 4 11 14
1 2 2 3 3 4 12 13
1 2 2 3 3 5 5 6 6 7
1 2 2 3 3 5 5 6 13
1 2 2 3 3 5 5 7 12
1 2 2 3 3 5 5 8 11
1 2 2 3 3 5 5 9 10
1 2 2 3 3 5 6 6 12
1 2 2 3 3 5 6 7 11
1 2 2 3 3 5 6 8 10
1 2 2 3 3 5 6 9 9
1 2 2 3 3 5 7 7 10
1 2 2 3 3 5 7 8 9
1 2 2 3 3 5 9 15
1 2 2 3 3 5 10 14
1 2 2 3 3 5 11 13
1 2 2 3 3 5 12 12
1 2 2 3 3 6 6 7 10
1 2 2 3 3 6 6 8 9
1 2 2 3 3 6 7 7 9
1 2 2 3 3 6 7 8 8
1 2 2 3 3 6 8 15
1 2 2 3 3 6 9 14
1 2 2 3 3 6 10 13
1 2 2 3 3 6 11 12
1 2 2 3 3 7 7 15
1 2 2 3 3 7 8 14
1 2 2 3 3 7 9 13
1 2 2 3 3 7 10 12
1 2 2 3 3 7 11 11
1 2 2 3 3 8 8 13
1 2 2 3 3 8 9 12
1 2 2 3 3 8 10 11
1 2 2 3 3 9 9 11
1 2 2 3 3 9 10 10
1 2 2 3 3 14 15
1 2 2 3 4 4 5 5 6 8
1 2 2 3 4 4 5 5 7 7
1 2 2 3 4 4 5 5 14
1 2 2 3 4 4 5 6 6 7
1 2 2 3 4 4 5 6 13
1 2 2 3 4 4 5 7 12
1 2 2 3 4 4 5 8 11
1 2 2 3 4 4 5 9 10
1 2 2 3 4 4 6 6 12
1 2 2 3 4 4 6 7 11
1 2 2 3 4 4 6 8 10
1 2 2 3 4 4 6 9 9
1 2 2 3 4 4 7 7 10
1 2 2 3 4 4 7 8 9
1 2 2 3 4 4 9 15
1 2 2 3 4 4 10 14
1 2 2 3 4 4 11 13
1 2 2 3 4 4 12 12
1 2 2 3 4 5 5 6 12
1 2 2 3 4 5 5 7 11
1 2 2 3 4 5 5 8 10
1 2 2 3 4 5 5 9 9
1 2 2 3 4 5 6 6 11
1 2 2 3 4 5 6 7 10
1 2 2 3 4 5 6 8 9
1 2 2 3 4 5 7 7 9
1 2 2 3 4 5 7 8 8
1 2 2 3 4 5 8 15
1 2 2 3 4 5 9 14
1 2 2 3 4 5 10 13
1 2 2 3 4 5 11 12
1 2 2 3 4 6 6 7 9
1 2 2 3 4 6 6 8 8
1 2 2 3 4 6 7 7 8
1 2 2 3 4 6 7 15
1 2 2 3 4 6 8 14
1 2 2 3 4 6 9 13
1 2 2 3 4 6 10 12
1 2 2 3 4 6 11 11
1 2 2 3 4 7 7 14
1 2 2 3 4 7 8 13
1 2 2 3 4 7 9 12
1 2 2 3 4 7 10 11
1 2 2 3 4 8 8 12
1 2 2 3 4 8 9 11
1 2 2 3 4 8 10 10
1 2 2 3 4 9 9 10
1 2 2 3 4 13 15
1 2 2 3 4 14 14
1 2 2 3 5 5 6 6 10
1 2 2 3 5 5 6 7 9
1 2 2 3 5 5 6 8 8
1 2 2 3 5 5 7 7 8
1 2 2 3 5 5 7 15
1 2 2 3 5 5 8 14
1 2 2 3 5 5 9 13
1 2 2 3 5 5 10 12
1 2 2 3 5 5 11 11
1 2 2 3 5 6 6 7 8
1 2 2 3 5 6 6 15
1 2 2 3 5 6 7 14
1 2 2 3 5 6 8 13
1 2 2 3 5 6 9 12
1 2 2 3 5 6 10 11
1 2 2 3 5 7 7 13
1 2 2 3 5 7 8 12
1 2 2 3 5 7 9 11
1 2 2 3 5 7 10 10
1 2 2 3 5 8 8 11
1 2 2 3 5 8 9 10
1 2 2 3 5 12 15
1 2 2 3 5 13 14
1 2 2 3 6 6 7 13
1 2 2 3 6 6 8 12
1 2 2 3 6 6 9 11
1 2 2 3 6 6 10 10
1 2 2 3 6 7 7 12
1 2 2 3 6 7 8 11
1 2 2 3 6 7 9 10
1 2 2 3 6 8 8 10
1 2 2 3 6 8 9 9
1 2 2 3 6 11 15
1 2 2 3 6 12 14
1 2 2 3 6 13 13
1 2 2 3 7 7 8 10
1 2 2 3 7 7 9 9
1 2 2 3 7 8 8 9
1 2 2 3 7 10 15
1 2 2 3 7 11 14
1 2 2 3 7 12 13
1 2 2 3 8 9 15
1 2 2 3 8 10 14
1 2 2 3 8 11 13
1 2 2 3 8 12 12
1 2 2 3 9 9 14
1 2 2 3 9 10 13
1 2 2 3 9 11 12
1 2 2 3 10 10 12
1 2 2 3 10 11 11
1 2 2 4 4 5 5 6 11
1 2 2 4 4 5 5 7 10
1 2 2 4 4 5 5 8 9
1 2 2 4 4 5 6 6 10
1 2 2 4 4 5 6 7 9
1 2 2 4 4 5 6 8 8
1 2 2 4 4 5 7 7 8
1 2 2 4 4 5 7 15
1 2 2 4 4 5 8 14
1 2 2 4 4 5 9 13
1 2 2 4 4 5 10 12
1 2 2 4 4 5 11 11
1 2 2 4 4 6 6 7 8
1 2 2 4 4 6 6 15
1 2 2 4 4 6 7 14
1 2 2 4 4 6 8 13
1 2 2 4 4 6 9 12
1 2 2 4 4 6 10 11
1 2 2 4 4 7 7 13
1 2 2 4 4 7 8 12
1 2 2 4 4 7 9 11
1 2 2 4 4 7 10 10
1 2 2 4 4 8 8 11
1 2 2 4 4 8 9 10
1 2 2 4 4 12 15
1 2 2 4 4 13 14
1 2 2 4 5 5 6 6 9
1 2 2 4 5 5 6 7 8
1 2 2 4 5 5 6 15
1 2 2 4 5 5 7 14
1 2 2 4 5 5 8 13
1 2 2 4 5 5 9 12
1 2 2 4 5 5 10 11
1 2 2 4 5 6 6 7 7
1 2 2 4 5 6 6 14
1 2 2 4 5 6 7 13
1 2 2 4 5 6 8 12
1 2 2 4 5 6 9 11
1 2 2 4 5 6 10 10
1 2 2 4 5 7 7 12
1 2 2 4 5 7 8 11
1 2 2 4 5 7 9 10
1 2 2 4 5 8 8 10
1 2 2 4 5 8 9 9
1 2 2 4 5 11 15
1 2 2 4 5 12 14
1 2 2 4 5 13 13
1 2 2 4 6 6 7 12
1 2 2 4 6 6 8 11
1 2 2 4 6 6 9 10
1 2 2 4 6 7 7 11
1 2 2 4 6 7 8 10
1 2 2 4 6 7 9 9
1 2 2 4 6 8 8 9
1 2 2 4 6 10 15
1 2 2 4 6 11 14
1 2 2 4 6 12 13
1 2 2 4 7 7 8 9
1 2 2 4 7 9 15
1 2 2 4 7 10 14
1 2 2 4 7 11 13
1 2 2 4 7 12 12
1 2 2 4 8 8 15
1 2 2 4 8 9 14
1 2 2 4 8 10 13
1 2 2 4 8 11 12
1 2 2 4 9 9 13
1 2 2 4 9 10 12
1 2 2 4 9 11 11
1 2 2 4 10 10 11
1 2 2 5 5 6 6 13
1 2 2 5 5 6 7 12
1 2 2 5 5 6 8 11
1 2 2 5 5 6 9 10
1 2 2 5 5 7 7 11
1 2 2 5 5 7 8 10
1 2 2 5 5 7 9 9
1 2 2 5 5 8 8 9
1 2 2 5 5 10 15
1 2 2 5 5 11 14
1 2 2 5 5 12 13
1 2 2 5 6 6 7 11
1 2 2 5 6 6 8 10
1 2 2 5 6 6 9 9
1 2 2 5 6 7 7 10
1 2 2 5 6 7 8 9
1 2 2 5 6 9 15
1 2 2 5 6 10 14
1 2 2 5 6 11 13
1 2 2 5 6 12 12
1 2 2 5 7 7 8 8
1 2 2 5 7 8 15
1 2 2 5 7 9 14
1 2 2 5 7 10 13
1 2 2 5 7 11 12
1 2 2 5 8 8 14
1 2 2 5 8 9 13
1 2 2 5 8 10 12
1 2 2 5 8 11 11
1 2 2 5 9 9 12
1 2 2 5 9 10 11
1 2 2 5 15 15
1 2 2 6 6 7 7 9
1 2 2 6 6 7 8 8
1 2 2 6 6 8 15
1 2 2 6 6 9 14
1 2 2 6 6 10 13
1 2 2 6 6 11 12
1 2 2 6 7 7 15
1 2 2 6 7 8 14
1 2 2 6 7 9 13
1 2 2 6 7 10 12
1 2 2 6 7 11 11
1 2 2 6 8 8 13
1 2 2 6 8 9 12
1 2 2 6 8 10 11
1 2 2 6 9 9 11
1 2 2 6 9 10 10
1 2 2 6 14 15
1 2 2 7 7 8 13
1 2 2 7 7 9 12
1 2 2 7 7 10 11
1 2 2 7 8 8 12
1 2 2 7 8 9 11
1 2 2 7 8 10 10
1 2 2 7 9 9 10
1 2 2 7 13 15
1 2 2 7 14 14
1 2 2 8 8 9 10
1 2 2 8 12 15
1 2 2 8 13 14
1 2 2 9 11 15
1 2 2 9 12 14
1 2 2 9 13 13
1 2 2 10 10 15
1 2 2 10 11 14
1 2 2 10 12 13
1 2 2 11 11 13
1 2 2 11 12 12
1 2 3 3 4 4 5 5 6 7
1 2 3 3 4 4 5 5 13
1 2 3 3 4 4 5 6 12
1 2 3 3 4 4 5 7 11
1 2 3 3 4 4 5 8 10
1 2 3 3 4 4 5 9 9
1 2 3 3 4 4 6 6 11
1 2 3 3 4 4 6 7 10
1 2 3 3 4 4 6 8 9
1 2 3 3 4 4 7 7 9
1 2 3 3 4 4 7 8 8
1 2 3 3 4 4 8 15
1 2 3 3 4 4 9 14
1 2 3 3 4 4 10 13
1 2 3 3 4 4 11 12
1 2 3 3 4 5 5 6 11
1 2 3 3 4 5 5 7 10
1 2 3 3 4 5 5 8 9
1 2 3 3 4 5 6 6 10
1 2 3 3 4 5 6 7 9
1 2 3 3 4 5 6 8 8
1 2 3 3 4 5 7 7 8
1 2 3 3 4 5 7 15
1 2 3 3 4 5 8 14
1 2 3 3 4 5 9 13
1 2 3 3 4 5 10 12
1 2 3 3 4 5 11 11
1 2 3 3 4 6 6 7 8
1 2 3 3 4 6 6 15
1 2 3 3 4 6 7 14
1 2 3 3 4 6 8 13
1 2 3 3 4 6 9 12
1 2 3 3 4 6 10 11
1 2 3 3 4 7 7 13
1 2 3 3 4 7 8 12
1 2 3 3 4 7 9 11
1 2 3 3 4 7 10 10
1 2 3 3 4 8 8 11
1 2 3 3 4 8 9 10
1 2 3 3 4 12 15
1 2 3 3 4 13 14
1 2 3 3 5 5 6 6 9
1 2 3 3 5 5 6 7 8
1 2 3 3 5 5 6 15
1 2 3 3 5 5 7 14
1 2 3 3 5 5 8 13
1 2 3 3 5 5 9 12
1 2 3 3 5 5 10 11
1 2 3 3 5 6 6 7 7
1 2 3 3 5 6 6 14
1 2 3 3 5 6 7 13
1 2 3 3 5 6 8 12
1 2 3 3 5 6 9 11
1 2 3 3 5 6 10 10
1 2 3 3 5 7 7 12
1 2 3 3 5 7 8 11
1 2 3 3 5 7 9 10
1 2 3 3 5 8 8 10
1 2 3 3 5 8 9 9
1 2 3 3 5 11 15
1 2 3 3 5 12 14
1 2 3 3 5 13 13
1 2 3 3 6 6 7 12
1 2 3 3 6 6 8 11
1 2 3 3 6 6 9 10
1 2 3 3 6 7 7 11
1 2 3 3 6 7 8 10
1 2 3 3 6 7 9 9
1 2 3 3 6 8 8 9
1 2 3 3 6 10 15
1 2 3 3 6 11 14
1 2 3 3 6 12 13
1 2 3 3 7 7 8 9
1 2 3 3 7 9 15
1 2 3 3 7 10 14
1 2 3 3 7 11 13
1 2 3 3 7 12 12
1 2 3 3 8 8 15
1 2 3 3 8 9 14
1 2 3 3 8 10 13
1 2 3 3 8 11 12
1 2 3 3 9 9 13
1 2 3 3 9 10 12
1 2 3 3 9 11 11
1 2 3 3 10 10 11
1 2 3 4 4 5 5 6 10
1 2 3 4 4 5 5 7 9
1 2 3 4 4 5 5 8 8
1 2 3 4 4 5 6 6 9
1 2 3 4 4 5 6 7 8
1 2 3 4 4 5 6 15
1 2 3 4 4 5 7 14
1 2 3 4 4 5 8 13
1 2 3 4 4 5 9 12
1 2 3 4 4 5 10 11
1 2 3 4 4 6 6 7 7
1 2 3 4 4 6 6 14
1 2 3 4 4 6 7 13
1 2 3 4 4 6 8 12
1 2 3 4 4 6 9 11
1 2 3 4 4 6 10 10
1 2 3 4 4 7 7 12
1 2 3 4 4 7 8 11
1 2 3 4 4 7 9 10
1 2 3 4 4 8 8 10
1 2 3 4 4 8 9 9
1 2 3 4 4 11 15
1 2 3 4 4 12 14
1 2 3 4 4 13 13
1 2 3 4 5 5 6 6 8
1 2 3 4 5 5 6 7 7
1 2 3 4 5 5 6 14
1 2 3 4 5 5 7 13
1 2 3 4 5 5 8 12
1 2 3 4 5 5 9 11
1 2 3 4 5 5 10 10
1 2 3 4 5 6 6 13
1 2 3 4 5 6 7 12
1 2 3 4 5 6 8 11
1 2 3 4 5 6 9 10
1 2 3 4 5 7 7 11
1 2 3 4 5 7 8 10
1 2 3 4 5 7 9 9
1 2 3 4 5 8 8 9
1 2 3 4 5 10 15
1 2 3 4 5 11 14
1 2 3 4 5 12 13
1 2 3 4 6 6 7 11
1 2 3 4 6 6 8 10
1 2 3 4 6 6 9 9
1 2 3 4 6 7 7 10
1 2 3 4 6 7 8 9
1 2 3 4 6 9 15
1 2 3 4 6 10 14
1 2 3 4 6 11 13
1 2 3 4 6 12 12
1 2 3 4 7 7 8 8
1 2 3 4 7 8 15
1 2 3 4 7 9 14
1 2 3 4 7 10 13
1 2 3 4 7 11 12
1 2 3 4 8 8 14
1 2 3 4 8 9 13
1 2 3 4 8 10 12
1 2 3 4 8 11 11
1 2 3 4 9 9 12
1 2 3 4 9 10 11
1 2 3 4 15 15
1 2 3 5 5 6 6 12
1 2 3 5 5 6 7 11
1 2 3 5 5 6 8 10
1 2 3 5 5 6 9 9
1 2 3 5 5 7 7 10
1 2 3 5 5 7 8 9
1 2 3 5 5 9 15
1 2 3 5 5 10 14
1 2 3 5 5 11 13
1 2 3 5 5 12 12
1 2 3 5 6 6 7 10
1 2 3 5 6 6 8 9
1 2 3 5 6 7 7 9
1 2 3 5 6 7 8 8
1 2 3 5 6 8 15
1 2 3 5 6 9 14
1 2 3 5 6 10 13
1 2 3 5 6 11 12
1 2 3 5 7 7 15
1 2 3 5 7 8 14
1 2 3 5 7 9 13
1 2 3 5 7 10 12
1 2 3 5 7 11 11
1 2 3 5 8 8 13
1 2 3 5 8 9 12
1 2 3 5 8 10 11
1 2 3 5 9 9 11
1 2 3 5 9 10 10
1 2 3 5 14 15
1 2 3 6 6 7 7 8
1 2 3 6 6 7 15
1 2 3 6 6 8 14
1 2 3 6 6 9 13
1 2 3 6 6 10 12
1 2 3 6 6 11 11
1 2 3 6 7 7 14
1 2 3 6 7 8 13
1 2 3 6 7 9 12
1 2 3 6 7 10 11
1 2 3 6 8 8 12
1 2 3 6 8 9 11
1 2 3 6 8 10 10
1 2 3 6 9 9 10
1 2 3 6 13 15
1 2 3 6 14 14
1 2 3 7 7 8 12
1 2 3 7 7 9 11
1 2 3 7 7 10 10
1 2 3 7 8 8 11
1 2 3 7 8 9 10
1 2 3 7 12 15
1 2 3 7 13 14
1 2 3 8 8 9 9
1 2 3 8 11 15
1 2 3 8 12 14
1 2 3 8 13 13
1 2 3 9 10 15
1 2 3 9 11 14
1 2 3 9 12 13
1 2 3 10 10 14
1 2 3 10 11 13
1 2 3 10 12 12
1 2 3 11 11 12
1 2 4 4 5 5 6 6 7
1 2 4 4 5 5 6 13
1 2 4 4 5 5 7 12
1 2 4 4 5 5 8 11
1 2 4 4 5 5 9 10
1 2 4 4 5 6 6 12
1 2 4 4 5 6 7 11
1 2 4 4 5 6 8 10
1 2 4 4 5 6 9 9
1 2 4 4 5 7 7 10
1 2 4 4 5 7 8 9
1 2 4 4 5 9 15
1 2 4 4 5 10 14
1 2 4 4 5 11 13
1 2 4 4 5 12 12
1 2 4 4 6 6 7 10
1 2 4 4 6 6 8 9
1 2 4 4 6 7 7 9
1 2 4 4 6 7 8 8
1 2 4 4 6 8 15
1 2 4 4 6 9 14
1 2 4 4 6 10 13
1 2 4 4 6 11 12
1 2 4 4 7 7 15
1 2 4 4 7 8 14
1 2 4 4 7 9 13
1 2 4 4 7 10 12
1 2 4 4 7 11 11
1 2 4 4 8 8 13
1 2 4 4 8 9 12
1 2 4 4 8 10 11
1 2 4 4 9 9 11
1 2 4 4 9 10 10
1 2 4 4 14 15
1 2 4 5 5 6 6 11
1 2 4 5 5 6 7 10
1 2 4 5 5 6 8 9
1 2 4 5 5 7 7 9
1 2 4 5 5 7 8 8
1 2 4 5 5 8 15
1 2 4 5 5 9 14
1 2 4 5 5 10 13
1 2 4 5 5 11 12
1 2 4 5 6 6 7 9
1 2 4 5 6 6 8 8
1 2 4 5 6 7 7 8
1 2 4 5 6 7 15
1 2 4 5 6 8 14
1 2 4 5 6 9 13
1 2 4 5 6 10 12
1 2 4 5 6 11 11
1 2 4 5 7 7 14
1 2 4 5 7 8 13
1 2 4 5 7 9 12
1 2 4 5 7 10 11
1 2 4 5 8 8 12
1 2 4 5 8 9 11
1 2 4 5 8 10 10
1 2 4 5 9 9 10
1 2 4 5 13 15
1 2 4 5 14 14
1 2 4 6 6 7 14
1 2 4 6 6 8 13
1 2 4 6 6 9 12
1 2 4 6 6 10 11
1 2 4 6 7 7 13
1 2 4 6 7 8 12
1 2 4 6 7 9 11
1 2 4 6 7 10 10
1 2 4 6 8 8 11
1 2 4 6 8 9 10
1 2 4 6 12 15
1 2 4 6 13 14
1 2 4 7 7 8 11
1 2 4 7 7 9 10
1 2 4 7 8 8 10
1 2 4 7 8 9 9
1 2 4 7 11 15
1 2 4 7 12 14
1 2 4 7 13 13
1 2 4 8 10 15
1 2 4 8 11 14
1 2 4 8 12 13
1 2 4 9 9 15
1 2 4 9 10 14
1 2 4 9 11 13
1 2 4 9 12 12
1 2 4 10 10 13
1 2 4 10 11 12
1 2 5 5 6 6 7 8
1 2 5 5 6 6 15
1 2 5 5 6 7 14
1 2 5 5 6 8 13
1 2 5 5 6 9 12
1 2 5 5 6 10 11
1 2 5 5 7 7 13
1 2 5 5 7 8 12
1 2 5 5 7 9 11
1 2 5 5 7 10 10
1 2 5 5 8 8 11
1 2 5 5 8 9 10
1 2 5 5 12 15
1 2 5 5 13 14
1 2 5 6 6 7 13
1 2 5 6 6 8 12
1 2 5 6 6 9 11
1 2 5 6 6 10 10
1 2 5 6 7 7 12
1 2 5 6 7 8 11
1 2 5 6 7 9 10
1 2 5 6 8 8 10
1 2 5 6 8 9 9
1 2 5 6 11 15
1 2 5 6 12 14
1 2 5 6 13 13
1 2 5 7 7 8 10
1 2 5 7 7 9 9
1 2 5 7 8 8 9
1 2 5 7 10 15
1 2 5 7 11 14
1 2 5 7 12 13
1 2 5 8 9 15
1 2 5 8 10 14
1 2 5 8 11 13
1 2 5 8 12 12
1 2 5 9 9 14
1 2 5 9 10 13
1 2 5 9 11 12
1 2 5 10 10 12
1 2 5 10 11 11
1 2 6 6 7 7 11
1 2 6 6 7 8 10
1 2 6 6 7 9 9
1 2 6 6 8 8 9
1 2 6 6 10 15
1 2 6 6 11 14
1 2 6 6 12 13
1 2 6 7 7 8 9
1 2 6 7 9 15
1 2 6 7 10 14
1 2 6 7 11 13
1 2 6 7 12 12
1 2 6 8 8 15
1 2 6 8 9 14
1 2 6 8 10 13
1 2 6 8 11 12
1 2 6 9 9 13
1 2 6 9 10 12
1 2 6 9 11 11
1 2 6 10 10 11
1 2 7 7 8 15
1 2 7 7 9 14
1 2 7 7 10 13
1 2 7 7 11 12
1 2 7 8 8 14
1 2 7 8 9 13
1 2 7 8 10 12
1 2 7 8 11 11
1 2 7 9 9 12
1 2 7 9 10 11
1 2 7 15 15
1 2 8 8 9 12
1 2 8 8 10 11
1 2 8 9 9 11
1 2 8 9 10 10
1 2 8 14 15
1 2 9 13 15
1 2 9 14 14
1 2 10 12 15
1 2 10 13 14
1 2 11 11 15
1 2 11 12 14
1 2 11 13 13
1 2 12 12 13
1 3 3 4 4 5 5 6 9
1 3 3 4 4 5 5 7 8
1 3 3 4 4 5 5 15
1 3 3 4 4 5 6 6 8
1 3 3 4 4 5 6 7 7
1 3 3 4 4 5 6 14
1 3 3 4 4 5 7 13
1 3 3 4 4 5 8 12
1 3 3 4 4 5 9 11
1 3 3 4 4 5 10 10
1 3 3 4 4 6 6 13
1 3 3 4 4 6 7 12
1 3 3 4 4 6 8 11
1 3 3 4 4 6 9 10
1 3 3 4 4 7 7 11
1 3 3 4 4 7 8 10
1 3 3 4 4 7 9 9
1 3 3 4 4 8 8 9
1 3 3 4 4 10 15
1 3 3 4 4 11 14
1 3 3 4 4 12 13
1 3 3 4 5 5 6 6 7
1 3 3 4 5 5 6 13
1 3 3 4 5 5 7 12
1 3 3 4 5 5 8 11
1 3 3 4 5 5 9 10
1 3 3 4 5 6 6 12
1 3 3 4 5 6 7 11
1 3 3 4 5 6 8 10
1 3 3 4 5 6 9 9
1 3 3 4 5 7 7 10
1 3 3 4 5 7 8 9
1 3 3 4 5 9 15
1 3 3 4 5 10 14
1 3 3 4 5 11 13
1 3 3 4 5 12 12
1 3 3 4 6 6 7 10
1 3 3 4 6 6 8 9
1 3 3 4 6 7 7 9
1 3 3 4 6 7 8 8
1 3 3 4 6 8 15
1 3 3 4 6 9 14
1 3 3 4 6 10 13
1 3 3 4 6 11 12
1 3 3 4 7 7 15
1 3 3 4 7 8 14
1 3 3 4 7 9 13
1 3 3 4 7 10 12
1 3 3 4 7 11 11
1 3 3 4 8 8 13
1 3 3 4 8 9 12
1 3 3 4 8 10 11
1 3 3 4 9 9 11
1 3 3 4 9 10 10
1 3 3 4 14 15
1 3 3 5 5 6 6 11
1 3 3 5 5 6 7 10
1 3 3 5 5 6 8 9
1 3 3 5 5 7 7 9
1 3 3 5 5 7 8 8
1 3 3 5 5 8 15
1 3 3 5 5 9 14
1 3 3 5 5 10 13
1 3 3 5 5 11 12
1 3 3 5 6 6 7 9
1 3 3 5 6 6 8 8
1 3 3 5 6 7 7 8
1 3 3 5 6 7 15
1 3 3 5 6 8 14
1 3 3 5 6 9 13
1 3 3 5 6 10 12
1 3 3 5 6 11 11
1 3 3 5 7 7 14
1 3 3 5 7 8 13
1 3 3 5 7 9 12
1 3 3 5 7 10 11
1 3 3 5 8 8 12
1 3 3 5 8 9 11
1 3 3 5 8 10 10
1 3 3 5 9 9 10
1 3 3 5 13 15
1 3 3 5 14 14
1 3 3 6 6 7 14
1 3 3 6 6 8 13
1 3 3 6 6 9 12
1 3 3 6 6 10 11
1 3 3 6 7 7 13
1 3 3 6 7 8 12
1 3 3 6 7 9 11
1 3 3 6 7 10 10
1 3 3 6 8 8 11
1 3 3 6 8 9 10
1 3 3 6 12 15
1 3 3 6 13 14
1 3 3 7 7 8 11
1 3 3 7 7 9 10
1 3 3 7 8 8 10
1 3 3 7 8 9 9
1 3 3 7 11 15
1 3 3 7 12 14
1 3 3 7 13 13
1 3 3 8 10 15
1 3 3 8 11 14
1 3 3 8 12 13
1 3 3 9 9 15
1 3 3 9 10 14
1 3 3 9 11 13
1 3 3 9 12 12
1 3 3 10 10 13
1 3 3 10 11 12
1 3 4 4 5 5 6 12
1 3 4 4 5 5 7 11
1 3 4 4 5 5 8 10
1 3 4 4 5 5 9 9
1 3 4 4 5 6 6 11
1 3 4 4 5 6 7 10
1 3 4 4 5 6 8 9
1 3 4 4 5 7 7 9
1 3 4 4 5 7 8 8
1 3 4 4 5 8 15
1 3 4 4 5 9 14
1 3 4 4 5 10 13
1 3 4 4 5 11 12
1 3 4 4 6 6 7 9
1 3 4 4 6 6 8 8
1 3 4 4 6 7 7 8
1 3 4 4 6 7 15
1 3 4 4 6 8 14
1 3 4 4 6 9 13
1 3 4 4 6 10 12
1 3 4 4 6 11 11
1 3 4 4 7 7 14
1 3 4 4 7 8 13
1 3 4 4 7 9 12
1 3 4 4 7 10 11
1 3 4 4 8 8 12
1 3 4 4 8 9 11
1 3 4 4 8 10 10
1 3 4 4 9 9 10
1 3 4 4 13 15
1 3 4 4 14 14
1 3 4 5 5 6 6 10
1 3 4 5 5 6 7 9
1 3 4 5 5 6 8 8
1 3 4 5 5 7 7 8
1 3 4 5 5 7 15
1 3 4 5 5 8 14
1 3 4 5 5 9 13
1 3 4 5 5 10 12
1 3 4 5 5 11 11
1 3 4 5 6 6 7 8
1 3 4 5 6 6 15
1 3 4 5 6 7 14
1 3 4 5 6 8 13
1 3 4 5 6 9 12
1 3 4 5 6 10 11
1 3 4 5 7 7 13
1 3 4 5 7 8 12
1 3 4 5 7 9 11
1 3 4 5 7 10 10
1 3 4 5 8 8 11
1 3 4 5 8 9 10
1 3 4 5 12 15
1 3 4 5 13 14
1 3 4 6 6 7 13
1 3 4 6 6 8 12
1 3 4 6 6 9 11
1 3 4 6 6 10 10
1 3 4 6 7 7 12
1 3 4 6 7 8 11
1 3 4 6 7 9 10
1 3 4 6 8 8 10
1 3 4 6 8 9 9
1 3 4 6 11 15
1 3 4 6 12 14
1 3 4 6 13 13
1 3 4 7 7 8 10
1 3 4 7 7 9 9
1 3 4 7 8 8 9
1 3 4 7 10 15
1 3 4 7 11 14
1 3 4 7 12 13
1 3 4 8 9 15
1 3 4 8 10 14
1 3 4 8 11 13
1 3 4 8 12 12
1 3 4 9 9 14
1 3 4 9 10 13
1 3 4 9 11 12
1 3 4 10 10 12
1 3 4 10 11 11
1 3 5 5 6 6 7 7
1 3 5 5 6 6 14
1 3 5 5 6 7 13
1 3 5 5 6 8 12
1 3 5 5 6 9 11
1 3 5 5 6 10 10
1 3 5 5 7 7 12
1 3 5 5 7 8 11
1 3 5 5 7 9 10
1 3 5 5 8 8 10
1 3 5 5 8 9 9
1 3 5 5 11 15
1 3 5 5 12 14
1 3 5 5 13 13
1 3 5 6 6 7 12
1 3 5 6 6 8 11
1 3 5 6 6 9 10
1 3 5 6 7 7 11
1 3 5 6 7 8 10
1 3 5 6 7 9 9
1 3 5 6 8 8 9
1 3 5 6 10 15
1 3 5 6 11 14
1 3 5 6 12 13
1 3 5 7 7 8 9
1 3 5 7 9 15
1 3 5 7 10 14
1 3 5 7 11 13
1 3 5 7 12 12
1 3 5 8 8 15
1 3 5 8 9 14
1 3 5 8 10 13
1 3 5 8 11 12
1 3 5 9 9 13
1 3 5 9 10 12
1 3 5 9 11 11
1 3 5 10 10 11
1 3 6 6 7 7 10
1 3 6 6 7 8 9
1 3 6 6 9 15
1 3 6 6 10 14
1 3 6 6 11 13
1 3 6 6 12 12
1 3 6 7 7 8 8
1 3 6 7 8 15
1 3 6 7 9 14
1 3 6 7 10 13
1 3 6 7 11 12
1 3 6 8 8 14
1 3 6 8 9 13
1 3 6 8 10 12
1 3 6 8 11 11
1 3 6 9 9 12
1 3 6 9 10 11
1 3 6 15 15
1 3 7 7 8 14
1 3 7 7 9 13
1 3 7 7 10 12
1 3 7 7 11 11
1 3 7 8 8 13
1 3 7 8 9 12
1 3 7 8 10 11
1 3 7 9 9 11
1 3 7 9 10 10
1 3 7 14 15
1 3 8 8 9 11
1 3 8 8 10 10
1 3 8 9 9 10
1 3 8 13 15
1 3 8 14 14
1 3 9 12 15
1 3 9 13 14
1 3 10 11 15
1 3 10 12 14
1 3 10 13 13
1 3 11 11 14
1 3 11 12 13
1 4 4 5 5 6 6 9
1 4 4 5 5 6 7 8
1 4 4 5 5 6 15
1 4 4 5 5 7 14
1 4 4 5 5 8 13
1 4 4 5 5 9 12
1 4 4 5 5 10 11
1 4 4 5 6 6 7 7
1 4 4 5 6 6 14
1 4 4 5 6 7 13
1 4 4 5 6 8 12
1 4 4 5 6 9 11
1 4 4 5 6 10 10
1 4 4 5 7 7 12
1 4 4 5 7 8 11
1 4 4 5 7 9 10
1 4 4 5 8 8 10
1 4 4 5 8 9 9
1 4 4 5 11 15
1 4 4 5 12 14
1 4 4 5 13 13
1 4 4 6 6 7 12
1 4 4 6 6 8 11
1 4 4 6 6 9 10
1 4 4 6 7 7 11
1 4 4 6 7 8 10
1 4 4 6 7 9 9
1 4 4 6 8 8 9
1 4 4 6 10 15
1 4 4 6 11 14
1 4 4 6 12 13
1 4 4 7 7 8 9
1 4 4 7 9 15
1 4 4 7 10 14
1 4 4 7 11 13
1 4 4 7 12 12
1 4 4 8 8 15
1 4 4 8 9 14
1 4 4 8 10 13
1 4 4 8 11 12
1 4 4 9 9 13
1 4 4 9 10 12
1 4 4 9 11 11
1 4 4 10 10 11
1 4 5 5 6 6 13
1 4 5 5 6 7 12
1 4 5 5 6 8 11
1 4 5 5 6 9 10
1 4 5 5 7 7 11
1 4 5 5 7 8 10
1 4 5 5 7 9 9
1 4 5 5 8 8 9
1 4 5 5 10 15
1 4 5 5 11 14
1 4 5 5 12 13
1 4 5 6 6 7 11
1 4 5 6 6 8 10
1 4 5 6 6 9 9
1 4 5 6 7 7 10
1 4 5 6 7 8 9
1 4 5 6 9 15
1 4 5 6 10 14
1 4 5 6 11 13
1 4 5 6 12 12
1 4 5 7 7 8 8
1 4 5 7 8 15
1 4 5 7 9 14
1 4 5 7 10 13
1 4 5 7 11 12
1 4 5 8 8 14
1 4 5 8 9 13
1 4 5 8 10 12
1 4 5 8 11 11
1 4 5 9 9 12
1 4 5 9 10 11
1 4 5 15 15
1 4 6 6 7 7 9
1 4 6 6 7 8 8
1 4 6 6 8 15
1 4 6 6 9 14
1 4 6 6 10 13
1 4 6 6 11 12
1 4 6 7 7 15
1 4 6 7 8 14
1 4 6 7 9 13
1 4 6 7 10 12
1 4 6 7 11 11
1 4 6 8 8 13
1 4 6 8 9 12
1 4 6 8 10 11
1 4 6 9 9 11
1 4 6 9 10 10
1 4 6 14 15
1 4 7 7 8 13
1 4 7 7 9 12
1 4 7 7 10 11
1 4 7 8 8 12
1 4 7 8 9 11
1 4 7 8 10 10
1 4 7 9 9 10
1 4 7 13 15
1 4 7 14 14
1 4 8 8 9 10
1 4 8 12 15
1 4 8 13 14
1 4 9 11 15
1 4 9 12 14
1 4 9 13 13
1 4 10 10 15
1 4 10 11 14
1 4 10 12 13
1 4 11 11 13
1 4 11 12 12
1 5 5 6 6 7 10
1 5 5 6 6 8 9
1 5 5 6 7 7 9
1 5 5 6 7 8 8
1 5 5 6 8 15
1 5 5 6 9 14
1 5 5 6 10 13
1 5 5 6 11 12
1 5 5 7 7 15
1 5 5 7 8 14
1 5 5 7 9 13
1 5 5 7 10 12
1 5 5 7 11 11
1 5 5 8 8 13
1 5 5 8 9 12
1 5 5 8 10 11
1 5 5 9 9 11
1 5 5 9 10 10
1 5 5 14 15
1 5 6 6 7 7 8
1 5 6 6 7 15
1 5 6 6 8 14
1 5 6 6 9 13
1 5 6 6 10 12
1 5 6 6 11 11
1 5 6 7 7 14
1 5 6 7 8 13
1 5 6 7 9 12
1 5 6 7 10 11
1 5 6 8 8 12
1 5 6 8 9 11
1 5 6 8 10 10
1 5 6 9 9 10
1 5 6 13 15
1 5 6 14 14
1 5 7 7 8 12
1 5 7 7 9 11
1 5 7 7 10 10
1 5 7 8 8 11
1 5 7 8 9 10
1 5 7 12 15
1 5 7 13 14
1 5 8 8 9 9
1 5 8 11 15
1 5 8 12 14
1 5 8 13 13
1 5 9 10 15
1 5 9 11 14
1 5 9 12 13
1 5 10 10 14
1 5 10 11 13
1 5 10 12 12
1 5 11 11 12
1 6 6 7 7 13
1 6 6 7 8 12
1 6 6 7 9 11
1 6 6 7 10 10
1 6 6 8 8 11
1 6 6 8 9 10
1 6 6 12 15
1 6 6 13 14
1 6 7 7 8 11
1 6 7 7 9 10
1 6 7 8 8 10
1 6 7 8 9 9
1 6 7 11 15
1 6 7 12 14
1 6 7 13 13
1 6 8 10 15
1 6 8 11 14
1 6 8 12 13
1 6 9 9 15
1 6 9 10 14
1 6 9 11 13
1 6 9 12 12
1 6 10 10 13
1 6 10 11 12
1 7 7 8 8 9
1 7 7 10 15
1 7 7 11 14
1 7 7 12 13
1 7 8 9 15
1 7 8 10 14
1 7 8 11 13
1 7 8 12 12
1 7 9 9 14
1 7 9 10 13
1 7 9 11 12
1 7 10 10 12
1 7 10 11 11
1 8 8 9 14
1 8 8 10 13
1 8 8 11 12
1 8 9 9 13
1 8 9 10 12
1 8 9 11 11
1 8 10 10 11
1 9 9 10 11
1 9 15 15
1 10 14 15
1 11 13 15
1 11 14 14
1 12 12 15
1 12 13 14
2 2 3 3 4 4 5 5 6 6
2 2 3 3 4 4 5 5 12
2 2 3 3 4 4 5 6 11
2 2 3 3 4 4 5 7 10
2 2 3 3 4 4 5 8 9
2 2 3 3 4 4 6 6 10
2 2 3 3 4 4 6 7 9
2 2 3 3 4 4 6 8 8
2 2 3 3 4 4 7 7 8
2 2 3 3 4 4 7 15
2 2 3 3 4 4 8 14
2 2 3 3 4 4 9 13
2 2 3 3 4 4 10 12
2 2 3 3 4 4 11 11
2 2 3 3 4 5 5 6 10
2 2 3 3 4 5 5 7 9
2 2 3 3 4 5 5 8 8
2 2 3 3 4 5 6 6 9
2 2 3 3 4 5 6 7 8
2 2 3 3 4 5 6 15
2 2 3 3 4 5 7 14
2 2 3 3 4 5 8 13
2 2 3 3 4 5 9 12
2 2 3 3 4 5 10 11
2 2 3 3 4 6 6 7 7
2 2 3 3 4 6 6 14
2 2 3 3 4 6 7 13
2 2 3 3 4 6 8 12
2 2 3 3 4 6 9 11
2 2 3 3 4 6 10 10
2 2 3 3 4 7 7 12
2 2 3 3 4 7 8 11
2 2 3 3 4 7 9 10
2 2 3 3 4 8 8 10
2 2 3 3 4 8 9 9
2 2 3 3 4 11 15
2 2 3 3 4 12 14
2 2 3 3 4 13 13
2 2 3 3 5 5 6 6 8
2 2 3 3 5 5 6 7 7
2 2 3 3 5 5 6 14
2 2 3 3 5 5 7 13
2 2 3 3 5 5 8 12
2 2 3 3 5 5 9 11
2 2 3 3 5 5 10 10
2 2 3 3 5 6 6 13
2 2 3 3 5 6 7 12
2 2 3 3 5 6 8 11
2 2 3 3 5 6 9 10
2 2 3 3 5 7 7 11
2 2 3 3 5 7 8 10
2 2 3 3 5 7 9 9
2 2 3 3 5 8 8 9
2 2 3 3 5 10 15
2 2 3 3 5 11 14
2 2 3 3 5 12 13
2 2 3 3 6 6 7 11
2 2 3 3 6 6 8 10
2 2 3 3 6 6 9 9
2 2 3 3 6 7 7 10
2 2 3 3 6 7 8 9
2 2 3 3 6 9 15
2 2 3 3 6 10 14
2 2 3 3 6 11 13
2 2 3 3 6 12 12
2 2 3 3 7 7 8 8
2 2 3 3 7 8 15
2 2 3 3 7 9 14
2 2 3 3 7 10 13
2 2 3 3 7 11 12
2 2 3 3 8 8 14
2 2 3 3 8 9 13
2 2 3 3 8 10 12
2 2 3 3 8 11 11
2 2 3 3 9 9 12
2 2 3 3 9 10 11
2 2 3 3 15 15
2 2 3 4 4 5 5 6 9
2 2 3 4 4 5 5 7 8
2 2 3 4 4 5 5 15
2 2 3 4 4 5 6 6 8
2 2 3 4 4 5 6 7 7
2 2 3 4 4 5 6 14
2 2 3 4 4 5 7 13
2 2 3 4 4 5 8 12
2 2 3 4 4 5 9 11
2 2 3 4 4 5 10 10
2 2 3 4 4 6 6 13
2 2 3 4 4 6 7 12
2 2 3 4 4 6 8 11
2 2 3 4 4 6 9 10
2 2 3 4 4 7 7 11
2 2 3 4 4 7 8 10
2 2 3 4 4 7 9 9
2 2 3 4 4 8 8 9
2 2 3 4 4 10 15
2 2 3 4 4 11 14
2 2 3 4 4 12 13
2 2 3 4 5 5 6 6 7
2 2 3 4 5 5 6 13
2 2 3 4 5 5 7 12
2 2 3 4 5 5 8 11
2 2 3 4 5 5 9 10
2 2 3 4 5 6 6 12
2 2 3 4 5 6 7 11
2 2 3 4 5 6 8 10
2 2 3 4 5 6 9 9
2 2 3 4 5 7 7 10
2 2 3 4 5 7 8 9
2 2 3 4 5 9 15
2 2 3 4 5 10 14
2 2 3 4 5 11 13
2 2 3 4 5 12 12
2 2 3 4 6 6 7 10
2 2 3 4 6 6 8 9
2 2 3 4 6 7 7 9
2 2 3 4 6 7 8 8
2 2 3 4 6 8 15
2 2 3 4 6 9 14
2 2 3 4 6 10 13
2 2 3 4 6 11 12
2 2 3 4 7 7 15
2 2 3 4 7 8 14
2 2 3 4 7 9 13
2 2 3 4 7 10 12
2 2 3 4 7 11 11
2 2 3 4 8 8 13
2 2 3 4 8 9 12
2 2 3 4 8 10 11
2 2 3 4 9 9 11
2 2 3 4 9 10 10
2 2 3 4 14 15
2 2 3 5 5 6 6 11
2 2 3 5 5 6 7 10
2 2 3 5 5 6 8 9
2 2 3 5 5 7 7 9
2 2 3 5 5 7 8 8
2 2 3 5 5 8 15
2 2 3 5 5 9 14
2 2 3 5 5 10 13
2 2 3 5 5 11 12
2 2 3 5 6 6 7 9
2 2 3 5 6 6 8 8
2 2 3 5 6 7 7 8
2 2 3 5 6 7 15
2 2 3 5 6 8 14
2 2 3 5 6 9 13
2 2 3 5 6 10 12
2 2 3 5 6 11 11
2 2 3 5 7 7 14
2 2 3 5 7 8 13
2 2 3 5 7 9 12
2 2 3 5 7 10 11
2 2 3 5 8 8 12
2 2 3 5 8 9 11
2 2 3 5 8 10 10
2 2 3 5 9 9 10
2 2 3 5 13 15
2 2 3 5 14 14
2 2 3 6 6 7 14
2 2 3 6 6 8 13
2 2 3 6 6 9 12
2 2 3 6 6 10 11
2 2 3 6 7 7 13
2 2 3 6 7 8 12
2 2 3 6 7 9 11
2 2 3 6 7 10 10
2 2 3 6 8 8 11
2 2 3 6 8 9 10
2 2 3 6 12 15
2 2 3 6 13 14
2 2 3 7 7 8 11
2 2 3 7 7 9 10
2 2 3 7 8 8 10
2 2 3 7 8 9 9
2 2 3 7 11 15
2 2 3 7 12 14
2 2 3 7 13 13
2 2 3 8 10 15
2 2 3 8 11 14
2 2 3 8 12 13
2 2 3 9 9 15
2 2 3 9 10 14
2 2 3 9 11 13
2 2 3 9 12 12
2 2 3 10 10 13
2 2 3 10 11 12
2 2 4 4 5 5 6 12
2 2 4 4 5 5 7 11
2 2 4 4 5 5 8 10
2 2 4 4 5 5 9 9
2 2 4 4 5 6 6 11
2 2 4 4 5 6 7 10
2 2 4 4 5 6 8 9
2 2 4 4 5 7 7 9
2 2 4 4 5 7 8 8
2 2 4 4 5 8 15
2 2 4 4 5 9 14
2 2 4 4 5 10 13
2 2 4 4 5 11 12
2 2 4 4 6 6 7 9
2 2 4 4 6 6 8 8
2 2 4 4 6 7 7 8
2 2 4 4 6 7 15
2 2 4 4 6 8 14
2 2 4 4 6 9 13
2 2 4 4 6 10 12
2 2 4 4 6 11 11
2 2 4 4 7 7 14
2 2 4 4 7 8 13
2 2 4 4 7 9 12
2 2 4 4 7 10 11
2 2 4 4 8 8 12
2 2 4 4 8 9 11
2 2 4 4 8 10 10
2 2 4 4 9 9 10
2 2 4 4 13 15
2 2 4 4 14 14
2 2 4 5 5 6 6 10
2 2 4 5 5 6 7 9
2 2 4 5 5 6 8 8
2 2 4 5 5 7 7 8
2 2 4 5 5 7 15
2 2 4 5 5 8 14
2 2 4 5 5 9 13
2 2 4 5 5 10 12
2 2 4 5 5 11 11
2 2 4 5 6 6 7 8
2 2 4 5 6 6 15
2 2 4 5 6 7 14
2 2 4 5 6 8 13
2 2 4 5 6 9 12
2 2 4 5 6 10 11
2 2 4 5 7 7 13
2 2 4 5 7 8 12
2 2 4 5 7 9 11
2 2 4 5 7 10 10
2 2 4 5 8 8 11
2 2 4 5 8 9 10
2 2 4 5 12 15
2 2 4 5 13 14
2 2 4 6 6 7 13
2 2 4 6 6 8 12
2 2 4 6 6 9 11
2 2 4 6 6 10 10
2 2 4 6 7 7 12
2 2 4 6 7 8 11
2 2 4 6 7 9 10
2 2 4 6 8 8 10
2 2 4 6 8 9 9
2 2 4 6 11 15
2 2 4 6 12 14
2 2 4 6 13 13
2 2 4 7 7 8 10
2 2 4 7 7 9 9
2 2 4 7 8 8 9
2 2 4 7 10 15
2 2 4 7 11 14
2 2 4 7 12 13
2 2 4 8 9 15
2 2 4 8 10 14
2 2 4 8 11 13
2 2 4 8 12 12
2 2 4 9 9 14
2 2 4 9 10 13
2 2 4 9 11 12
2 2 4 10 10 12
2 2 4 10 11 11
2 2 5 5 6 6 7 7
2 2 5 5 6 6 14
2 2 5 5 6 7 13
2 2 5 5 6 8 12
2 2 5 5 6 9 11
2 2 5 5 6 10 10
2 2 5 5 7 7 12
2 2 5 5 7 8 11
2 2 5 5 7 9 10
2 2 5 5 8 8 10
2 2 5 5 8 9 9
2 2 5 5 11 15
2 2 5 5 12 14
2 2 5 5 13 13
2 2 5 6 6 7 12
2 2 5 6 6 8 11
2 2 5 6 6 9 10
2 2 5 6 7 7 11
2 2 5 6 7 8 10
2 2 5 6 7 9 9
2 2 5 6 8 8 9
2 2 5 6 10 15
2 2 5 6 11 14
2 2 5 6 12 13
2 2 5 7 7 8 9
2 2 5 7 9 15
2 2 5 7 10 14
2 2 5 7 11 13
2 2 5 7 12 12
2 2 5 8 8 15
2 2 5 8 9 14
2 2 5 8 10 13
2 2 5 8 11 12
2 2 5 9 9 13
2 2 5 9 10 12
2 2 5 9 11 11
2 2 5 10 10 11
2 2 6 6 7 7 10
2 2 6 6 7 8 9
2 2 6 6 9 15
2 2 6 6 10 14
2 2 6 6 11 13
2 2 6 6 12 12
2 2 6 7 7 8 8
2 2 6 7 8 15
2 2 6 7 9 14
2 2 6 7 10 13
2 2 6 7 11 12
2 2 6 8 8 14
2 2 6 8 9 13
2 2 6 8 10 12
2 2 6 8 11 11
2 2 6 9 9 12
2 2 6 9 10 11
2 2 6 15 15
2 2 7 7 8 14
2 2 7 7 9 13
2 2 7 7 10 12
2 2 7 7 11 11
2 2 7 8 8 13
2 2 7 8 9 12
2 2 7 8 10 11
2 2 7 9 9 11
2 2 7 9 10 10
2 2 7 14 15
2 2 8 8 9 11
2 2 8 8 10 10
2 2 8 9 9 10
2 2 8 13 15
2 2 8 14 14
2 2 9 12 15
2 2 9 13 14
2 2 10 11 15
2 2 10 12 14
2 2 10 13 13
2 2 11 11 14
2 2 11 12 13
2 3 3 4 4 5 5 6 8
2 3 3 4 4 5 5 7 7
2 3 3 4 4 5 5 14
2 3 3 4 4 5 6 6 7
2 3 3 4 4 5 6 13
2 3 3 4 4 5 7 12
2 3 3 4 4 5 8 11
2 3 3 4 4 5 9 10
2 3 3 4 4 6 6 12
2 3 3 4 4 6 7 11
2 3 3 4 4 6 8 10
2 3 3 4 4 6 9 9
2 3 3 4 4 7 7 10
2 3 3 4 4 7 8 9
2 3 3 4 4 9 15
2 3 3 4 4 10 14
2 3 3 4 4 11 13
2 3 3 4 4 12 12
2 3 3 4 5 5 6 12
2 3 3 4 5 5 7 11
2 3 3 4 5 5 8 10
2 3 3 4 5 5 9 9
2 3 3 4 5 6 6 11
2 3 3 4 5 6 7 10
2 3 3 4 5 6 8 9
2 3 3 4 5 7 7 9
2 3 3 4 5 7 8 8
2 3 3 4 5 8 15
2 3 3 4 5 9 14
2 3 3 4 5 10 13
2 3 3 4 5 11 12
2 3 3 4 6 6 7 9
2 3 3 4 6 6 8 8
2 3 3 4 6 7 7 8
2 3 3 4 6 7 15
2 3 3 4 6 8 14
2 3 3 4 6 9 13
2 3 3 4 6 10 12
2 3 3 4 6 11 11
2 3 3 4 7 7 14
2 3 3 4 7 8 13
2 3 3 4 7 9 12
2 3 3 4 7 10 11
2 3 3 4 8 8 12
2 3 3 4 8 9 11
2 3 3 4 8 10 10
2 3 3 4 9 9 10
2 3 3 4 13 15
2 3 3 4 14 14
2 3 3 5 5 6 6 10
2 3 3 5 5 6 7 9
2 3 3 5 5 6 8 8
2 3 3 5 5 7 7 8
2 3 3 5 5 7 15
2 3 3 5 5 8 14
2 3 3 5 5 9 13
2 3 3 5 5 10 12
2 3 3 5 5 11 11
2 3 3 5 6 6 7 8
2 3 3 5 6 6 15
2 3 3 5 6 7 14
2 3 3 5 6 8 13
2 3 3 5 6 9 12
2 3 3 5 6 10 11
2 3 3 5 7 7 13
2 3 3 5 7 8 12
2 3 3 5 7 9 11
2 3 3 5 7 10 10
2 3 3 5 8 8 11
2 3 3 5 8 9 10
2 3 3 5 12 15
2 3 3 5 13 14
2 3 3 6 6 7 13
2 3 3 6 6 8 12
2 3 3 6 6 9 11
2 3 3 6 6 10 10
2 3 3 6 7 7 12
2 3 3 6 7 8 11
2 3 3 6 7 9 10
2 3 3 6 8 8 10
2 3 3 6 8 9 9
2 3 3 6 11 15
2 3 3 6 12 14
2 3 3 6 13 13
2 3 3 7 7 8 10
2 3 3 7 7 9 9
2 3 3 7 8 8 9
2 3 3 7 10 15
2 3 3 7 11 14
2 3 3 7 12 13
2 3 3 8 9 15
2 3 3 8 10 14
2 3 3 8 11 13
2 3 3 8 12 12
2 3 3 9 9 14
2 3 3 9 10 13
2 3 3 9 11 12
2 3 3 10 10 12
2 3 3 10 11 11
2 3 4 4 5 5 6 11
2 3 4 4 5 5 7 10
2 3 4 4 5 5 8 9
2 3 4 4 5 6 6 10
2 3 4 4 5 6 7 9
2 3 4 4 5 6 8 8
2 3 4 4 5 7 7 8
2 3 4 4 5 7 15
2 3 4 4 5 8 14
2 3 4 4 5 9 13
2 3 4 4 5 10 12
2 3 4 4 5 11 11
2 3 4 4 6 6 7 8
2 3 4 4 6 6 15
2 3 4 4 6 7 14
2 3 4 4 6 8 13
2 3 4 4 6 9 12
2 3 4 4 6 10 11
2 3 4 4 7 7 13
2 3 4 4 7 8 12
2 3 4 4 7 9 11
2 3 4 4 7 10 10
2 3 4 4 8 8 11
2 3 4 4 8 9 10
2 3 4 4 12 15
2 3 4 4 13 14
2 3 4 5 5 6 6 9
2 3 4 5 5 6 7 8
2 3 4 5 5 6 15
2 3 4 5 5 7 14
2 3 4 5 5 8 13
2 3 4 5 5 9 12
2 3 4 5 5 10 11
2 3 4 5 6 6 7 7
2 3 4 5 6 6 14
2 3 4 5 6 7 13
2 3 4 5 6 8 12
2 3 4 5 6 9 11
2 3 4 5 6 10 10
2 3 4 5 7 7 12
2 3 4 5 7 8 11
2 3 4 5 7 9 10
2 3 4 5 8 8 10
2 3 4 5 8 9 9
2 3 4 5 11 15
2 3 4 5 12 14
2 3 4 5 13 13
2 3 4 6 6 7 12
2 3 4 6 6 8 11
2 3 4 6 6 9 10
2 3 4 6 7 7 11
2 3 4 6 7 8 10
2 3 4 6 7 9 9
2 3 4 6 8 8 9
2 3 4 6 10 15
2 3 4 6 11 14
2 3 4 6 12 13
2 3 4 7 7 8 9
2 3 4 7 9 15
2 3 4 7 10 14
2 3 4 7 11 13
2 3 4 7 12 12
2 3 4 8 8 15
2 3 4 8 9 14
2 3 4 8 10 13
2 3 4 8 11 12
2 3 4 9 9 13
2 3 4 9 10 12
2 3 4 9 11 11
2 3 4 10 10 11
2 3 5 5 6 6 13
2 3 5 5 6 7 12
2 3 5 5 6 8 11
2 3 5 5 6 9 10
2 3 5 5 7 7 11
2 3 5 5 7 8 10
2 3 5 5 7 9 9
2 3 5 5 8 8 9
2 3 5 5 10 15
2 3 5 5 11 14
2 3 5 5 12 13
2 3 5 6 6 7 11
2 3 5 6 6 8 10
2 3 5 6 6 9 9
2 3 5 6 7 7 10
2 3 5 6 7 8 9
2 3 5 6 9 15
2 3 5 6 10 14
2 3 5 6 11 13
2 3 5 6 12 12
2 3 5 7 7 8 8
2 3 5 7 8 15
2 3 5 7 9 14
2 3 5 7 10 13
2 3 5 7 11 12
2 3 5 8 8 14
2 3 5 8 9 13
2 3 5 8 10 12
2 3 5 8 11 11
2 3 5 9 9 12
2 3 5 9 10 11
2 3 5 15 15
2 3 6 6 7 7 9
2 3 6 6 7 8 8
2 3 6 6 8 15
2 3 6 6 9 14
2 3 6 6 10 13
2 3 6 6 11 12
2 3 6 7 7 15
2 3 6 7 8 14
2 3 6 7 9 13
2 3 6 7 10 12
2 3 6 7 11 11
2 3 6 8 8 13
2 3 6 8 9 12
2 3 6 8 10 11
2 3 6 9 9 11
2 3 6 9 10 10
2 3 6 14 15
2 3 7 7 8 13
2 3 7 7 9 12
2 3 7 7 10 11
2 3 7 8 8 12
2 3 7 8 9 11
2 3 7 8 10 10
2 3 7 9 9 10
2 3 7 13 15
2 3 7 14 14
2 3 8 8 9 10
2 3 8 12 15
2 3 8 13 14
2 3 9 11 15
2 3 9 12 14
2 3 9 13 13
2 3 10 10 15
2 3 10 11 14
2 3 10 12 13
2 3 11 11 13
2 3 11 12 12
2 4 4 5 5 6 6 8
2 4 4 5 5 6 7 7
2 4 4 5 5 6 14
2 4 4 5 5 7 13
2 4 4 5 5 8 12
2 4 4 5 5 9 11
2 4 4 5 5 10 10
2 4 4 5 6 6 13
2 4 4 5 6 7 12
2 4 4 5 6 8 11
2 4 4 5 6 9 10
2 4 4 5 7 7 11
2 4 4 5 7 8 10
2 4 4 5 7 9 9
2 4 4 5 8 8 9
2 4 4 5 10 15
2 4 4 5 11 14
2 4 4 5 12 13
2 4 4 6 6 7 11
2 4 4 6 6 8 10
2 4 4 6 6 9 9
2 4 4 6 7 7 10
2 4 4 6 7 8 9
2 4 4 6 9 15
2 4 4 6 10 14
2 4 4 6 11 13
2 4 4 6 12 12
2 4 4 7 7 8 8
2 4 4 7 8 15
2 4 4 7 9 14
2 4 4 7 10 13
2 4 4 7 11 12
2 4 4 8 8 14
2 4 4 8 9 13
2 4 4 8 10 12
2 4 4 8 11 11
2 4 4 9 9 12
2 4 4 9 10 11
2 4 4 15 15
2 4 5 5 6 6 12
2 4 5 5 6 7 11
2 4 5 5 6 8 10
2 4 5 5 6 9 9
2 4 5 5 7 7 10
2 4 5 5 7 8 9
2 4 5 5 9 15
2 4 5 5 10 14
2 4 5 5 11 13
2 4 5 5 12 12
2 4 5 6 6 7 10
2 4 5 6 6 8 9
2 4 5 6 7 7 9
2 4 5 6 7 8 8
2 4 5 6 8 15
2 4 5 6 9 14
2 4 5 6 10 13
2 4 5 6 11 12
2 4 5 7 7 15
2 4 5 7 8 14
2 4 5 7 9 13
2 4 5 7 10 12
2 4 5 7 11 11
2 4 5 8 8 13
2 4 5 8 9 12
2 4 5 8 10 11
2 4 5 9 9 11
2 4 5 9 10 10
2 4 5 14 15
2 4 6 6 7 7 8
2 4 6 6 7 15
2 4 6 6 8 14
2 4 6 6 9 13
2 4 6 6 10 12
2 4 6 6 11 11
2 4 6 7 7 14
2 4 6 7 8 13
2 4 6 7 9 12
2 4 6 7 10 11
2 4 6 8 8 12
2 4 6 8 9 11
2 4 6 8 10 10
2 4 6 9 9 10
2 4 6 13 15
2 4 6 14 14
2 4 7 7 8 12
2 4 7 7 9 11
2 4 7 7 10 10
2 4 7 8 8 11
2 4 7 8 9 10
2 4 7 12 15
2 4 7 13 14
2 4 8 8 9 9
2 4 8 11 15
2 4 8 12 14
2 4 8 13 13
2 4 9 10 15
2 4 9 11 14
2 4 9 12 13
2 4 10 10 14
2 4 10 11 13
2 4 10 12 12
2 4 11 11 12
2 5 5 6 6 7 9
2 5 5 6 6 8 8
2 5 5 6 7 7 8
2 5 5 6 7 15
2 5 5 6 8 14
2 5 5 6 9 13
2 5 5 6 10 12
2 5 5 6 11 11
2 5 5 7 7 14
2 5 5 7 8 13
2 5 5 7 9 12
2 5 5 7 10 11
2 5 5 8 8 12
2 5 5 8 9 11
2 5 5 8 10 10
2 5 5 9 9 10
2 5 5 13 15
2 5 5 14 14
2 5 6 6 7 14
2 5 6 6 8 13
2 5 6 6 9 12
2 5 6 6 10 11
2 5 6 7 7 13
2 5 6 7 8 12
2 5 6 7 9 11
2 5 6 7 10 10
2 5 6 8 8 11
2 5 6 8 9 10
2 5 6 12 15
2 5 6 13 14
2 5 7 7 8 11
2 5 7 7 9 10
2 5 7 8 8 10
2 5 7 8 9 9
2 5 7 11 15
2 5 7 12 14
2 5 7 13 13
2 5 8 10 15
2 5 8 11 14
2 5 8 12 13
2 5 9 9 15
2 5 9 10 14
2 5 9 11 13
2 5 9 12 12
2 5 10 10 13
2 5 10 11 12
2 6 6 7 7 12
2 6 6 7 8 11
2 6 6 7 9 10
2 6 6 8 8 10
2 6 6 8 9 9
2 6 6 11 15
2 6 6 12 14
2 6 6 13 13
2 6 7 7 8 10
2 6 7 7 9 9
2 6 7 8 8 9
2 6 7 10 15
2 6 7 11 14
2 6 7 12 13
2 6 8 9 15
2 6 8 10 14
2 6 8 11 13
2 6 8 12 12
2 6 9 9 14
2 6 9 10 13
2 6 9 11 12
2 6 10 10 12
2 6 10 11 11
2 7 7 9 15
2 7 7 10 14
2 7 7 11 13
2 7 7 12 12
2 7 8 8 15
2 7 8 9 14
2 7 8 10 13
2 7 8 11 12
2 7 9 9 13
2 7 9 10 12
2 7 9 11 11
2 7 10 10 11
2 8 8 9 13
2 8 8 10 12
2 8 8 11 11
2 8 9 9 12
2 8 9 10 11
2 8 15 15
2 9 9 10 10
2 9 14 15
2 10 13 15
2 10 14 14
2 11 12 15
2 11 13 14
2 12 12 14
2 12 13 13
3 3 4 4 5 5 6 10
3 3 4 4 5 5 7 9
3 3 4 4 5 5 8 8
3 3 4 4 5 6 6 9
3 3 4 4 5 6 7 8
3 3 4 4 5 6 15
3 3 4 4 5 7 14
3 3 4 4 5 8 13
3 3 4 4 5 9 12
3 3 4 4 5 10 11
3 3 4 4 6 6 7 7
3 3 4 4 6 6 14
3 3 4 4 6 7 13
3 3 4 4 6 8 12
3 3 4 4 6 9 11
3 3 4 4 6 10 10
3 3 4 4 7 7 12
3 3 4 4 7 8 11
3 3 4 4 7 9 10
3 3 4 4 8 8 10
3 3 4 4 8 9 9
3 3 4 4 11 15
3 3 4 4 12 14
3 3 4 4 13 13
3 3 4 5 5 6 6 8
3 3 4 5 5 6 7 7
3 3 4 5 5 6 14
3 3 4 5 5 7 13
3 3 4 5 5 8 12
3 3 4 5 5 9 11
3 3 4 5 5 10 10
3 3 4 5 6 6 13
3 3 4 5 6 7 12
3 3 4 5 6 8 11
3 3 4 5 6 9 10
3 3 4 5 7 7 11
3 3 4 5 7 8 10
3 3 4 5 7 9 9
3 3 4 5 8 8 9
3 3 4 5 10 15
3 3 4 5 11 14
3 3 4 5 12 13
3 3 4 6 6 7 11
3 3 4 6 6 8 10
3 3 4 6 6 9 9
3 3 4 6 7 7 10
3 3 4 6 7 8 9
3 3 4 6 9 15
3 3 4 6 10 14
3 3 4 6 11 13
3 3 4 6 12 12
3 3 4 7 7 8 8
3 3 4 7 8 15
3 3 4 7 9 14
3 3 4 7 10 13
3 3 4 7 11 12
3 3 4 8 8 14
3 3 4 8 9 13
3 3 4 8 10 12
3 3 4 8 11 11
3 3 4 9 9 12
3 3 4 9 10 11
3 3 4 15 15
3 3 5 5 6 6 12
3 3 5 5 6 7 11
3 3 5 5 6 8 10
3 3 5 5 6 9 9
3 3 5 5 7 7 10
3 3 5 5 7 8 9
3 3 5 5 9 15
3 3 5 5 10 14
3 3 5 5 11 13
3 3 5 5 12 12
3 3 5 6 6 7 10
3 3 5 6 6 8 9
3 3 5 6 7 7 9
3 3 5 6 7 8 8
3 3 5 6 8 15
3 3 5 6 9 14
3 3 5 6 10 13
3 3 5 6 11 12
3 3 5 7 7 15
3 3 5 7 8 14
3 3 5 7 9 13
3 3 5 7 10 12
3 3 5 7 11 11
3 3 5 8 8 13
3 3 5 8 9 12
3 3 5 8 10 11
3 3 5 9 9 11
3 3 5 9 10 10
3 3 5 14 15
3 3 6 6 7 7 8
3 3 6 6 7 15
3 3 6 6 8 14
3 3 6 6 9 13
3 3 6 6 10 12
3 3 6 6 11 11
3 3 6 7 7 14
3 3 6 7 8 13
3 3 6 7 9 12
3 3 6 7 10 11
3 3 6 8 8 12
3 3 6 8 9 11
3 3 6 8 10 10
3 3 6 9 9 10
3 3 6 13 15
3 3 6 14 14
3 3 7 7 8 12
3 3 7 7 9 11
3 3 7 7 10 10
3 3 7 8 8 11
3 3 7 8 9 10
3 3 7 12 15
3 3 7 13 14
3 3 8 8 9 9
3 3 8 11 15
3 3 8 12 14
3 3 8 13 13
3 3 9 10 15
3 3 9 11 14
3 3 9 12 13
3 3 10 10 14
3 3 10 11 13
3 3 10 12 12
3 3 11 11 12
3 4 4 5 5 6 6 7
3 4 4 5 5 6 13
3 4 4 5 5 7 12
3 4 4 5 5 8 11
3 4 4 5 5 9 10
3 4 4 5 6 6 12
3 4 4 5 6 7 11
3 4 4 5 6 8 10
3 4 4 5 6 9 9
3 4 4 5 7 7 10
3 4 4 5 7 8 9
3 4 4 5 9 15
3 4 4 5 10 14
3 4 4 5 11 13
3 4 4 5 12 12
3 4 4 6 6 7 10
3 4 4 6 6 8 9
3 4 4 6 7 7 9
3 4 4 6 7 8 8
3 4 4 6 8 15
3 4 4 6 9 14
3 4 4 6 10 13
3 4 4 6 11 12
3 4 4 7 7 15
3 4 4 7 8 14
3 4 4 7 9 13
3 4 4 7 10 12
3 4 4 7 11 11
3 4 4 8 8 13
3 4 4 8 9 12
3 4 4 8 10 11
3 4 4 9 9 11
3 4 4 9 10 10
3 4 4 14 15
3 4 5 5 6 6 11
3 4 5 5 6 7 10
3 4 5 5 6 8 9
3 4 5 5 7 7 9
3 4 5 5 7 8 8
3 4 5 5 8 15
3 4 5 5 9 14
3 4 5 5 10 13
3 4 5 5 11 12
3 4 5 6 6 7 9
3 4 5 6 6 8 8
3 4 5 6 7 7 8
3 4 5 6 7 15
3 4 5 6 8 14
3 4 5 6 9 13
3 4 5 6 10 12
3 4 5 6 11 11
3 4 5 7 7 14
3 4 5 7 8 13
3 4 5 7 9 12
3 4 5 7 10 11
3 4 5 8 8 12
3 4 5 8 9 11
3 4 5 8 10 10
3 4 5 9 9 10
3 4 5 13 15
3 4 5 14 14
3 4 6 6 7 14
3 4 6 6 8 13
3 4 6 6 9 12
3 4 6 6 10 11
3 4 6 7 7 13
3 4 6 7 8 12
3 4 6 7 9 11
3 4 6 7 10 10
3 4 6 8 8 11
3 4 6 8 9 10
3 4 6 12 15
3 4 6 13 14
3 4 7 7 8 11
3 4 7 7 9 10
3 4 7 8 8 10
3 4 7 8 9 9
3 4 7 11 15
3 4 7 12 14
3 4 7 13 13
3 4 8 10 15
3 4 8 11 14
3 4 8 12 13
3 4 9 9 15
3 4 9 10 14
3 4 9 11 13
3 4 9 12 12
3 4 10 10 13
3 4 10 11 12
3 5 5 6 6 7 8
3 5 5 6 6 15
3 5 5 6 7 14
3 5 5 6 8 13
3 5 5 6 9 12
3 5 5 6 10 11
3 5 5 7 7 13
3 5 5 7 8 12
3 5 5 7 9 11
3 5 5 7 10 10
3 5 5 8 8 11
3 5 5 8 9 10
3 5 5 12 15
3 5 5 13 14
3 5 6 6 7 13
3 5 6 6 8 12
3 5 6 6 9 11
3 5 6 6 10 10
3 5 6 7 7 12
3 5 6 7 8 11
3 5 6 7 9 10
3 5 6 8 8 10
3 5 6 8 9 9
3 5 6 11 15
3 5 6 12 14
3 5 6 13 13
3 5 7 7 8 10
3 5 7 7 9 9
3 5 7 8 8 9
3 5 7 10 15
3 5 7 11 14
3 5 7 12 13
3 5 8 9 15
3 5 8 10 14
3 5 8 11 13
3 5 8 12 12
3 5 9 9 14
3 5 9 10 13
3 5 9 11 12
3 5 10 10 12
3 5 10 11 11
3 6 6 7 7 11
3 6 6 7 8 10
3 6 6 7 9 9
3 6 6 8 8 9
3 6 6 10 15
3 6 6 11 14
3 6 6 12 13
3 6 7 7 8 9
3 6 7 9 15
3 6 7 10 14
3 6 7 11 13
3 6 7 12 12
3 6 8 8 15
3 6 8 9 14
3 6 8 10 13
3 6 8 11 12
3 6 9 9 13
3 6 9 10 12
3 6 9 11 11
3 6 10 10 11
3 7 7 8 15
3 7 7 9 14
3 7 7 10 13
3 7 7 11 12
3 7 8 8 14
3 7 8 9 13
3 7 8 10 12
3 7 8 11 11
3 7 9 9 12
3 7 9 10 11
3 7 15 15
3 8 8 9 12
3 8 8 10 11
3 8 9 9 11
3 8 9 10 10
3 8 14 15
3 9 13 15
3 9 14 14
3 10 12 15
3 10 13 14
3 11 11 15
3 11 12 14
3 11 13 13
3 12 12 13
4 4 5 5 6 6 10
4 4 5 5 6 7 9
4 4 5 5 6 8 8
4 4 5 5 7 7 8
4 4 5 5 7 15
4 4 5 5 8 14
4 4 5 5 9 13
4 4 5 5 10 12
4 4 5 5 11 11
4 4 5 6 6 7 8
4 4 5 6 6 15
4 4 5 6 7 14
4 4 5 6 8 13
4 4 5 6 9 12
4 4 5 6 10 11
4 4 5 7 7 13
4 4 5 7 8 12
4 4 5 7 9 11
4 4 5 7 10 10
4 4 5 8 8 11
4 4 5 8 9 10
4 4 5 12 15
4 4 5 13 14
4 4 6 6 7 13
4 4 6 6 8 12
4 4 6 6 9 11
4 4 6 6 10 10
4 4 6 7 7 12
4 4 6 7 8 11
4 4 6 7 9 10
4 4 6 8 8 10
4 4 6 8 9 9
4 4 6 11 15
4 4 6 12 14
4 4 6 13 13
4 4 7 7 8 10
4 4 7 7 9 9
4 4 7 8 8 9
4 4 7 10 15
4 4 7 11 14
4 4 7 12 13
4 4 8 9 15
4 4 8 10 14
4 4 8 11 13
4 4 8 12 12
4 4 9 9 14
4 4 9 10 13
4 4 9 11 12
4 4 10 10 12
4 4 10 11 11
4 5 5 6 6 7 7
4 5 5 6 6 14
4 5 5 6 7 13
4 5 5 6 8 12
4 5 5 6 9 11
4 5 5 6 10 10
4 5 5 7 7 12
4 5 5 7 8 11
4 5 5 7 9 10
4 5 5 8 8 10
4 5 5 8 9 9
4 5 5 11 15
4 5 5 12 14
4 5 5 13 13
4 5 6 6 7 12
4 5 6 6 8 11
4 5 6 6 9 10
4 5 6 7 7 11
4 5 6 7 8 10
4 5 6 7 9 9
4 5 6 8 8 9
4 5 6 10 15
4 5 6 11 14
4 5 6 12 13
4 5 7 7 8 9
4 5 7 9 15
4 5 7 10 14
4 5 7 11 13
4 5 7 12 12
4 5 8 8 15
4 5 8 9 14
4 5 8 10 13
4 5 8 11 12
4 5 9 9 13
4 5 9 10 12
4 5 9 11 11
4 5 10 10 11
4 6 6 7 7 10
4 6 6 7 8 9
4 6 6 9 15
4 6 6 10 14
4 6 6 11 13
4 6 6 12 12
4 6 7 7 8 8
4 6 7 8 15
4 6 7 9 14
4 6 7 10 13
4 6 7 11 12
4 6 8 8 14
4 6 8 9 13
4 6 8 10 12
4 6 8 11 11
4 6 9 9 12
4 6 9 10 11
4 6 15 15
4 7 7 8 14
4 7 7 9 13
4 7 7 10 12
4 7 7 11 11
4 7 8 8 13
4 7 8 9 12
4 7 8 10 11
4 7 9 9 11
4 7 9 10 10
4 7 14 15
4 8 8 9 11
4 8 8 10 10
4 8 9 9 10
4 8 13 15
4 8 14 14
4 9 12 15
4 9 13 14
4 10 11 15
4 10 12 14
4 10 13 13
4 11 11 14
4 11 12 13
5 5 6 6 7 11
5 5 6 6 8 10
5 5 6 6 9 9
5 5 6 7 7 10
5 5 6 7 8 9
5 5 6 9 15
5 5 6 10 14
5 5 6 11 13
5 5 6 12 12
5 5 7 7 8 8
5 5 7 8 15
5 5 7 9 14
5 5 7 10 13
5 5 7 11 12
5 5 8 8 14
5 5 8 9 13
5 5 8 10 12
5 5 8 11 11
5 5 9 9 12
5 5 9 10 11
5 5 15 15
5 6 6 7 7 9
5 6 6 7 8 8
5 6 6 8 15
5 6 6 9 14
5 6 6 10 13
5 6 6 11 12
5 6 7 7 15
5 6 7 8 14
5 6 7 9 13
5 6 7 10 12
5 6 7 11 11
5 6 8 8 13
5 6 8 9 12
5 6 8 10 11
5 6 9 9 11
5 6 9 10 10
5 6 14 15
5 7 7 8 13
5 7 7 9 12
5 7 7 10 11
5 7 8 8 12
5 7 8 9 11
5 7 8 10 10
5 7 9 9 10
5 7 13 15
5 7 14 14
5 8 8 9 10
5 8 12 15
5 8 13 14
5 9 11 15
5 9 12 14
5 9 13 13
5 10 10 15
5 10 11 14
5 10 12 13
5 11 11 13
5 11 12 12
6 6 7 7 14
6 6 7 8 13
6 6 7 9 12
6 6 7 10 11
6 6 8 8 12
6 6 8 9 11
6 6 8 10 10
6 6 9 9 10
6 6 13 15
6 6 14 14
6 7 7 8 12
6 7 7 9 11
6 7 7 10 10
6 7 8 8 11
6 7 8 9 10
6 7 12 15
6 7 13 14
6 8 8 9 9
6 8 11 15
6 8 12 14
6 8 13 13
6 9 10 15
6 9 11 14
6 9 12 13
6 10 10 14
6 10 11 13
6 10 12 12
6 11 11 12
7 7 8 8 10
7 7 8 9 9
7 7 11 15
7 7 12 14
7 7 13 13
7 8 10 15
7 8 11 14
7 8 12 13
7 9 9 15
7 9 10 14
7 9 11 13
7 9 12 12
7 10 10 13
7 10 11 12
8 8 9 15
8 8 10 14
8 8 11 13
8 8 12 12
8 9 9 14
8 9 10 13
8 9 11 12
8 10 10 12
8 10 11 11
9 9 10 12
9 9 11 11
9 10 10 11
10 15 15
11 14 15
12 13 15
12 14 14
13 13 14
count: 3549
```
:::
