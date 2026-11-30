---
title: "String Algorithms: Challenges"
summary: Contest-style string problems on inputs of up to a million characters, given in compressed form - borders that also occur inside, substrings repeated k times, huge palindromes, multi-pattern counting, rotation search with hashing, and the k-th distinct substring.
---

These **hard** problems are about strings long enough that quadratic algorithms are out of the question. Most of
them have an obvious `O(n²)` solution (try every position, compare character by character), and the hidden tests
contain strings of up to `10⁶` characters built so that the obvious solution does about `10¹²` steps.

### Compressed input

A string of a million characters would make an enormous test file, so most problems give their long strings in a
**compressed** form: a number `k`, then `k` lines `piece count`, meaning the string is `piece` repeated `count` times,
followed by the next piece repeated, and so on. For example

```
3
ab 2
c 1
a 3
```

describes `ababcaaa`. Expanding it is the first step of every solution; the starters already contain this helper:

```cpp
std::string readCompressed() {   // k, then k lines "piece count"
    int k;
    std::cin >> k;
    std::string s, piece;
    long long count;
    while (k--) {
        std::cin >> piece >> count;
        while (count--) s += piece;
    }
    return s;
}
```

## Warm-up: predict the output

:::quiz
`n − π[n − 1]` is the shortest period of a string. What is it for `abaababaab`?

- [x] `5`
- [ ] `3`
- [ ] `2`
- [ ] `10`

`π[9] = 5`: the prefix `abaab` is also a suffix, and since `10 − 5 = 5` divides 10, the string is `abaab` twice.
Period 3 would need `s[i] == s[i + 3]` everywhere, but `s[3] = a` and `s[6] = b`.
:::

:::quiz
What is the suffix array of `abab`?

- [ ] `0 2 1 3`
- [x] `2 0 3 1`
- [ ] `3 1 2 0`
- [ ] `2 0 1 3`

The suffixes are `abab` (0), `bab` (1), `ab` (2) and `b` (3). Sorted: `ab` < `abab` (a prefix comes first) <
`b` < `bab`, so the starts are `2 0 3 1`.
:::

## Problems

:::exercise Border inside {hard}
Find the longest string `t` that is at the same time a **prefix** of `s`, a **suffix** of `s`, and occurs somewhere
**strictly inside** `s` (an occurrence that is neither the prefix nor the suffix occurrence; it may overlap them).
Print its length, or `0` if no such string exists.

**Input:** `s` in compressed form (lowercase, `1 ≤ |s| ≤ 10⁶`).
**Output:** one integer.

**Example:** `fixprefixsuffix` has the borders `fix` and nothing longer; `fix` also occurs at position 5
(`pre`**`fix`**`suffix`), so the answer is `3`. For `abcdabc` the border `abc` never occurs in the middle: `0`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

std::string readCompressed() {
    int k;
    std::cin >> k;
    std::string s, piece;
    long long count;
    while (k--) {
        std::cin >> piece >> count;
        while (count--) s += piece;
    }
    return s;
}

int main() {
    std::string s = readCompressed();
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

std::string readCompressed() {
    int k;
    std::cin >> k;
    std::string s, piece;
    long long count;
    while (k--) {
        std::cin >> piece >> count;
        while (count--) s += piece;
    }
    return s;
}

int main() {
    std::string s = readCompressed();
    const int n = static_cast<int>(s.size());
    std::vector<int> pi(n, 0);
    for (int i = 1; i < n; ++i) {
        int k = pi[i - 1];
        while (k > 0 && s[i] != s[k]) k = pi[k - 1];
        if (s[i] == s[k]) ++k;
        pi[i] = k;
    }
    // A prefix of length L occurs inside iff some pi[i] >= L with i < n - 1.
    int inside = 0;
    for (int i = 0; i + 1 < n; ++i) inside = std::max(inside, pi[i]);
    int L = pi[n - 1];
    while (L > 0 && L > inside) L = pi[L - 1];   // the next shorter border
    std::cout << L << '\n';
}
```

```hint
The candidates are the borders of `s`: `π[n − 1]`, `π[π[n − 1] − 1]`, … from longest to shortest.
```

```hint
A prefix of length `L` ends at position `i` exactly when `L` is in the border chain of `s[0..i]`, so it occurs
somewhere before the end iff `max(π[0..n−2]) ≥ L` (a longer border ending at `i` contains a shorter one ending
there too). Take the longest border of `s` that is not larger than that maximum.
```

```stdin
1
fixprefixsuffix 1
```

```expected
3
```

```stdin
1
abcdabc 1
```

```expected hidden
0
```

```stdin
1
a 1
```

```expected hidden
0
```

```stdin
1
a 5
```

```expected hidden
3
```

```stdin
2
a 999999
b 1
```

```expected hidden
0
```

```stdin
3
ab 249999
c 1
ab 249999
```

```expected hidden
499996
```

```stdin
297
cabbccbbaabbaabccaabcbcbccabacbbcaabaacc 1
bbbbccbbcbbc 1
a 14960
acaabbbabaabcacbcbacaacaaba 2
a 14708
acbabbcacabcbbccbaaabbabaaaabcccbacccc 1
aab 1959
caca 1900
ca 2308
a 459
bbabcccaba 3
cba 623
a 1685
a 17286
cbaabaabbc 2
ccbcaccacbbbaabaaacbabbcaccacbbbbacccaab 1
c 2719
abab 628
acbccccccabbcbccbbabacb 3
a 3628
aba 227
cabbbbccabbaaa 1
aaaccaabaaaa 3
caaaabbabbaaacaacbabcbbbbcb 3
bbbabcbbbbacbaabccc 2
b 1870
a 18221
bcaccbacabbb 3
abbaaabab 2
cbcbbaaa 2
ac 122
a 13503
bcbcacbbbcbab 1
a 18975
bcbbbcccbbb 1
aabbbbcacbccbabbacabbaabccaa 3
cac 2953
cccbbbaabbacbbbbbccabca 2
cccbcabacccbcaccccbabccccaccac 3
cc 2815
bbaaaaacccbbcbbabcbcbcccabaccbaabacaacbc 1
a 3523
acaacbbbabcbbcaccbbbcacbcbcccbaaa 2
a 11484
baa 493
cb 1032
abbabccccabbbbbcbabcccaccababcabaa 3
a 14430
a 1438
ac 921
baba 888
ccbcccbbbcabbbbcb 2
bbc 1137
acbca 2501
a 13603
ccbcbbcaacabcccacabbcccab 2
a 15308
abcbabccbccbcabcabbabbcaaaaabbabcababcc 1
abcc 1874
cbbccaabcaccaaccbcbbccccabaabacbab 2
abbcbcabcbaacbabacbaabbacbaabccacbaabccc 1
a 6498
cbaaaacbbcccbbacbac 2
b 1581
bbcaaacccbbcaabac 2
bacacaabcbcabccabcbccccababcaacccabcaaaa 2
c 1647
cabbbaaacabbacbbccabab 2
bccab 163
a 1
cbccaaaabaccbacc 3
cccbc 3
acaabc 1
cabbcabaabbbabbacbbcabacbbabccabccb 1
cbccaacbbabbacbcbbbabcacbbaabccb 3
a 17347
abb 2264
baccaacaccbcaabaacbcbbcccccbc 3
acbccbaaccb 1
bccaacab 3
bbbb 1730
cabbccbbccacbacbbbabba 2
bba 2360
aaccccacccbbaaaaaaccccababbabbba 2
bacabcacbccbababbaa 3
bbbbc 264
ac 2695
a 1752
bcbccabbabccb 1
ccaccababacabbacacca 3
baa 2440
cbcb 1375
bbccabccbbccabcbacabaabbbbbc 1
bbbaccbabacaababbaabbbabbabbbcbabbcccca 1
b 2914
baacaccacabcbcabbacbacaaccbcbcbbaa 1
bbba 109
bcababccacabcaacccaabccacbbabacbaccabbbc 3
a 19141
cca 2314
babcbcaabbabbcbbacccbcbaccccca 1
a 1998
acbababcbaaacabcbccbccacbbbbbabcc 2
cacabcaac 2
bbaaabcaaabccca 1
ccbac 3
ca 1371
ccbaacacc 3
a 9019
ccacabb 1
baab 573
ccaacacaabaacbaacabbcbb 3
bcbccaacccbcbacbcabbbbbaccccbabccaaaaaab 1
cbba 505
cabbccbbaabbaabccaabcbcbccabacbbcaabaacc 1
bbbbccbbcbbc 1
a 14960
acaabbbabaabcacbcbacaacaaba 2
a 14708
acbabbcacabcbbccbaaabbabaaaabcccbacccc 1
aab 1959
caca 1900
ca 2308
a 459
bbabcccaba 3
cba 623
a 1685
a 17286
cbaabaabbc 2
ccbcaccacbbbaabaaacbabbcaccacbbbbacccaab 1
c 2719
abab 628
acbccccccabbcbccbbabacb 3
a 3628
aba 227
cabbbbccabbaaa 1
aaaccaabaaaa 3
caaaabbabbaaacaacbabcbbbbcb 3
bbbabcbbbbacbaabccc 2
b 1870
a 18221
bcaccbacabbb 3
abbaaabab 2
cbcbbaaa 2
ac 122
a 13503
bcbcacbbbcbab 1
a 18975
bcbbbcccbbb 1
aabbbbcacbccbabbacabbaabccaa 3
cac 2953
cccbbbaabbacbbbbbccabca 2
cccbcabacccbcaccccbabccccaccac 3
cc 2815
bbaaaaacccbbcbbabcbcbcccabaccbaabacaacbc 1
a 3523
acaacbbbabcbbcaccbbbcacbcbcccbaaa 2
a 11484
baa 493
cb 1032
abbabccccabbbbbcbabcccaccababcabaa 3
a 14430
a 1438
ac 921
baba 888
ccbcccbbbcabbbbcb 2
bbc 1137
acbca 2501
a 13603
ccbcbbcaacabcccacabbcccab 2
a 15308
abcbabccbccbcabcabbabbcaaaaabbabcababcc 1
abcc 1874
cbbccaabcaccaaccbcbbccccabaabacbab 2
abbcbcabcbaacbabacbaabbacbaabccacbaabccc 1
a 6498
cbaaaacbbcccbbacbac 2
b 1581
bbcaaacccbbcaabac 2
bacacaabcbcabccabcbccccababcaacccabcaaaa 2
c 1647
cabbbaaacabbacbbccabab 2
bccab 163
abaca 1
acaaabcabccacccaaaaacabacacccabccba 1
cabaacccacacabbaabbabcacbc 2
abacbaababaababbcbccbc 1
aba 792
ccbab 1
ccc 1126
babbbcbcabcbcccacaccbbcbcaacbc 2
acbbccccaaaacca 1
acbc 237
acacabbbbcacabaccccbccababacccaca 2
caaccabaccabaccaaccaabaa 2
babaabbbbcccbbbbaca 2
aaacaaacbcbaaacbabaccbccbcabcaacaac 1
caaabbaccbbbaaabbacaab 1
bbacbabaacbbbcabccbbbacbbbcbbbabbacbcabc 1
acaaabbaabbcabbbcbacbacbbccbbcccccb 3
abababbcacacbbcaccbcb 2
bccbbaca 1
bbaaccbb 3
a 8330
a 2867
a 773
bcbb 2763
ababa 2407
abbabacaacbacaccabababbbcbbccaaabaababcb 1
acccccacbcbabccabaacaaaacac 3
a 19209
baacbaabbbbcabacbbbabbcccbccaccacba 3
b 1142
cbbcacabbcbcbbbaaacbc 1
a 12886
a 6494
babaaababacbbcaacacaabaabaca 1
a 1478
bbba 2138
abbbababcbbacbbacccccccabaca 1
baba 254
a 17950
bc 253
caabbaccccbcbbccaabaabcbaaba 1
a 19203
bb 1979
a 6894
cabbccbbaabbaabccaabcbcbccabacbbcaabaacc 1
bbbbccbbcbbc 1
a 14960
acaabbbabaabcacbcbacaacaaba 2
a 14708
acbabbcacabcbbccbaaabbabaaaabcccbacccc 1
aab 1959
caca 1900
ca 2308
a 459
bbabcccaba 3
cba 623
a 1685
a 17286
cbaabaabbc 2
ccbcaccacbbbaabaaacbabbcaccacbbbbacccaab 1
c 2719
abab 628
acbccccccabbcbccbbabacb 3
a 3628
aba 227
cabbbbccabbaaa 1
aaaccaabaaaa 3
caaaabbabbaaacaacbabcbbbbcb 3
bbbabcbbbbacbaabccc 2
b 1870
a 18221
bcaccbacabbb 3
abbaaabab 2
cbcbbaaa 2
ac 122
a 13503
bcbcacbbbcbab 1
a 18975
bcbbbcccbbb 1
aabbbbcacbccbabbacabbaabccaa 3
cac 2953
cccbbbaabbacbbbbbccabca 2
cccbcabacccbcaccccbabccccaccac 3
cc 2815
bbaaaaacccbbcbbabcbcbcccabaccbaabacaacbc 1
a 3523
acaacbbbabcbbcaccbbbcacbcbcccbaaa 2
a 11484
baa 493
cb 1032
abbabccccabbbbbcbabcccaccababcabaa 3
a 14430
a 1438
ac 921
baba 888
ccbcccbbbcabbbbcb 2
bbc 1137
acbca 2501
a 13603
ccbcbbcaacabcccacabbcccab 2
a 15308
abcbabccbccbcabcabbabbcaaaaabbabcababcc 1
abcc 1874
cbbccaabcaccaaccbcbbccccabaabacbab 2
abbcbcabcbaacbabacbaabbacbaabccacbaabccc 1
a 6498
cbaaaacbbcccbbacbac 2
b 1581
bbcaaacccbbcaabac 2
bacacaabcbcabccabcbccccababcaacccabcaaaa 2
c 1647
cabbbaaacabbacbbccabab 2
bccab 163
a 1
```

```expected hidden
250000
```
:::

:::exercise Repeated at least k times {hard}
Print the length of the longest string that occurs **at least `k` times** in `s` as a substring (occurrences may
overlap), or `0` if no character occurs `k` times.

**Input:** `s` in compressed form (lowercase, `1 ≤ |s| ≤ 10⁵`), then `k` (`1 ≤ k ≤ 10⁵`).
**Output:** one integer.

**Example:** in `banana` with `k = 2`, `ana` occurs twice (overlapping): `3`. With `k = 3`, only `a` occurs 3
times: `1`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

std::string readCompressed() {
    int k;
    std::cin >> k;
    std::string s, piece;
    long long count;
    while (k--) {
        std::cin >> piece >> count;
        while (count--) s += piece;
    }
    return s;
}

int main() {
    std::string s = readCompressed();
    int k;
    std::cin >> k;
}
```

```cpp solution
#include <algorithm>
#include <deque>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

std::string readCompressed() {
    int k;
    std::cin >> k;
    std::string s, piece;
    long long count;
    while (k--) {
        std::cin >> piece >> count;
        while (count--) s += piece;
    }
    return s;
}

int main() {
    std::string s = readCompressed();
    int k;
    std::cin >> k;
    const int n = static_cast<int>(s.size());
    if (k == 1) {
        std::cout << n << '\n';
        return 0;
    }
    if (k > n) {
        std::cout << 0 << '\n';
        return 0;
    }
    std::vector<int> sa(n), rank(n), tmp(n);
    for (int i = 0; i < n; ++i) sa[i] = i, rank[i] = s[i];
    for (int len = 1;; len *= 2) {
        auto key = [&](int i) { return std::pair(rank[i], i + len < n ? rank[i + len] : -1); };
        std::sort(sa.begin(), sa.end(), [&](int a, int b) { return key(a) < key(b); });
        tmp[sa[0]] = 0;
        for (int i = 1; i < n; ++i) tmp[sa[i]] = tmp[sa[i - 1]] + (key(sa[i - 1]) < key(sa[i]) ? 1 : 0);
        rank = tmp;
        if (rank[sa[n - 1]] == n - 1 || len >= n) break;
    }
    std::vector<int> lcp(n - 1, 0);
    for (int i = 0, h = 0; i < n; ++i) {
        if (rank[i] == n - 1) {
            h = 0;
            continue;
        }
        int j = sa[rank[i] + 1];
        while (i + h < n && j + h < n && s[i + h] == s[j + h]) ++h;
        lcp[rank[i]] = h;
        if (h > 0) --h;
    }
    // k suffixes adjacent in the suffix array share min(lcp over the k - 1 gaps): sliding window minimum
    const int w = k - 1;
    std::deque<int> dq;   // indices into lcp with increasing values
    int best = 0;
    for (int i = 0; i < n - 1; ++i) {
        while (!dq.empty() && lcp[dq.back()] >= lcp[i]) dq.pop_back();
        dq.push_back(i);
        if (dq.front() <= i - w) dq.pop_front();
        if (i >= w - 1) best = std::max(best, lcp[dq.front()]);
    }
    std::cout << best << '\n';
}
```

```hint
The occurrences of a substring `x` are the suffixes that start with `x`, and they are **consecutive** in the suffix
array. So `x` occurs at least `k` times iff some `k` consecutive suffixes share a common prefix of length `|x|`.
```

```hint
The common prefix of `k` consecutive suffixes is the minimum of the `k − 1` LCP values between them. Take the
maximum over all windows, using a monotonic deque for the sliding-window minimum (module "Searching and sorting").
```

```hint
Handle `k = 1` (the whole string) and `k > n` (nothing) separately. Binary search on the length with hashing also
works: count each hash's occurrences after sorting.
```

```stdin
1
banana 1
2
```

```expected
3
```

```stdin
1
banana 1
3
```

```expected hidden
1
```

```stdin
1
abc 1
2
```

```expected hidden
0
```

```stdin
1
abc 1
1
```

```expected hidden
3
```

```stdin
1
aab 33000
1000
```

```expected hidden
96003
```

```stdin
40
acacaacbbcbcbcabbbacacacbcbbaabba 3
cac 1734
baaccacbabbbbcaac 3
b 2167
abcbaacabababacccbcbaaaa 2
a 2687
a 10257
acbccccabccbacbbabac 3
bbbcca 3
b 405
cc 1506
bbbbabaccaccbbabaacaaabbcbaaabca 1
a 8773
aab 1327
abaaccbbaccaabcbaabbcbcbb 1
a 6684
cba 864
bbbccbbabccacaabaabbccbbcbabccaca 3
bacbbbaaabbababcbbaabccc 3
cccca 3
bbcaaccbbaabaaabcabcbccabbcabbcacaaa 2
bbabacbbcbcbbccaccc 2
bcaaacbcccbbcccacbababcab 2
aab 722
cc 1908
ccaacbabaabca 1
aacab 1108
abaacaccaabbcababcabcab 2
abcacbbbcabbacaaa 1
ccaacacbbaababbbccaccccaab 2
ca 140
a 5356
caacaccaaaabcbaaabbababac 2
a 2488
ccbbaacbcabbccbabaaabbacbbcabca 3
a 14122
aabaccaaab 2
acc 906
bbababcabcbbbbacab 1
a 16766
5
```

```expected hidden
16762
```
:::

:::exercise The longest palindrome {hard}
Print the length of the longest palindromic substring of `s` and the 1-based position where it starts. If several
have the maximum length, print the leftmost.

**Input:** `s` in compressed form (lowercase, `1 ≤ |s| ≤ 10⁶`).
**Output:** two integers separated by a space.

**Example:** `abacabadabba` has the palindrome `abacaba` of length 7 at position 1.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

std::string readCompressed() {
    int k;
    std::cin >> k;
    std::string s, piece;
    long long count;
    while (k--) {
        std::cin >> piece >> count;
        while (count--) s += piece;
    }
    return s;
}

int main() {
    std::string s = readCompressed();
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

std::string readCompressed() {
    int k;
    std::cin >> k;
    std::string s, piece;
    long long count;
    while (k--) {
        std::cin >> piece >> count;
        while (count--) s += piece;
    }
    return s;
}

int main() {
    std::string s = readCompressed();
    std::string t = "#";
    t.reserve(2 * s.size() + 1);
    for (char c : s) {
        t += c;
        t += '#';
    }
    const int m = static_cast<int>(t.size());
    std::vector<int> p(m, 0);
    int bestLen = 0, bestStart = 0;
    for (int i = 0, l = 0, r = -1; i < m; ++i) {
        int k = i > r ? 0 : std::min(p[l + r - i], r - i);
        while (i - k - 1 >= 0 && i + k + 1 < m && t[i - k - 1] == t[i + k + 1]) ++k;
        p[i] = k;
        if (i + k > r) l = i - k, r = i + k;
        int start = (i - k) / 2;
        if (k > bestLen || (k == bestLen && start < bestStart)) bestLen = k, bestStart = start;
    }
    std::cout << bestLen << ' ' << bestStart + 1 << '\n';
}
```

```hint
Expanding around each centre is `O(n²)` on a string of a million `a`s. Manacher's algorithm reuses the rightmost
palindrome found so far and runs in `O(n)`.
```

```stdin
1
abacabadabba 1
```

```expected
7 1
```

```stdin
1
abcd 1
```

```expected hidden
1 1
```

```stdin
1
a 1000000
```

```expected hidden
1000000 1
```

```stdin
3
ab 1
a 999990
ba 1
```

```expected hidden
999994 1
```

```stdin
299
cacabcaaabacccc 1
a 16640
bc 424
baccbbcccccbabaaacacacbbaaca 1
a 16787
cbabbbacabbbbabbabaacacbccbcbacabba 3
ab 1636
a 4855
a 6376
cbcabcccbbaacba 2
acaaaaaa 3
cba 2231
bbaab 1487
cacbccacaabbbcbbccaaaacccbacbcbca 3
aaccaacbbabcbccaabccbabbaaccaacbcccaccbc 3
bacbaaacbcacabbbbabaaacacacbababa 1
cc 1622
ca 2524
ccacb 919
cb 1513
a 2503
c 594
bbb 2665
c 2385
a 15349
accbccabccbcbbca 3
a 8007
a 4453
abbacbcbbcabcabcbcac 2
caaaabbacccbcaabaacbcac 1
a 9900
cbbaabcabbcccccaccacaabcbcaaba 1
acccbcaabcbabcccccbaaca 1
ccabaaacac 3
cccc 635
a 587
cbabbacccbcaccbacccbc 3
a 2240
ab 2400
bcacbccbbacaacabaaaabcb 3
a 13247
a 12467
cbcacaabbccbcbacaaacbcaacaacbcabaacc 2
caccbacacbcbabbacba 1
a 14890
a 15037
cbaa 2800
cabbcbbccbbabbcbcabbbbccbbcaab 2
bac 364
aaabbaa 3
bcbcbbabbaccbcbcabacbabacbc 2
bcbbcaaccaccacaabbccbacabbcbabcccaacaa 3
a 4117
a 8901
a 915
a 9119
cababcbbbabca 3
baacabbaaabc 1
a 4545
bcaab 1275
cabbccaac 2
cb 1454
aaacaaccabbcabcbac 3
ba 1771
bccaccbacabbccaabbabbcabcaaaccbcaa 2
acbcbcaaaaacbcb 3
cc 1491
a 7299
ccbbb 2453
caaccaccabaccacacabbabcbaacc 2
bccbbcabbcbcaaaccabaa 1
acb 2114
acbbbbbcabcbbbcabbabbbacabccaacc 1
a 12168
cbbaaccccbccaaaca 3
a 556
cbaaccaacabcbaacaabbccabcaacccbcbba 2
bca 1137
a 6984
aa 528
abaaabcabaabbaacbcaabcaaacaccaaca 3
cb 2873
accabbacbacbacc 2
acbb 2101
cccbb 1787
a 8669
ac 1009
abbcacaabbcacc 3
cbccbcbcacaaaa 2
a 5562
acbaacabbbbaccaa 1
a 6419
a 8762
b 1233
cabccba 3
a 3901
bbaaccccccbcccbbcbc 2
ab 1785
ccbba 477
baaaaccccaabbbabba 1
bbbccccaabccaaaabacaaccbbcbbcaaccabbcbbb 1
baababaabbbacccc 3
aacabbccaaaaacbcbacbbbbc 1
a 4391
a 9821
c 371
c 777
abaaacacaacaccb 2
bbccbcbbccbaaaccbaaaabaaccabbbcaba 2
a 4266
cbabbbccbbcbaccbabbccbc 2
babbaccbabbccabccaaabacbccbbcbaccabcab 3
bacacccabbaaaacccbacbbbbacbaacbc 2
bbabbb 2
acaacacbaababcaacbbbcbcbbbac 3
cccbacaac 2
baacabccaaacbbbbabbabcacbcbbbb 1
a 2248
bbcaabbbcabccbcacbacbbcba 2
a 8101
abaaa 1
aaaa 1818
aabc 1708
acbccccabbb 2
cb 139
baca 1960
bcbcabacccbacbcccccabbbbcbbacbaaabaaca 1
baa 1110
abbcbccababaabaabbbccccbbba 1
aacbabacb 2
bbc 1271
a 7586
bacccbabcbccacabacbcaaaccbbccabaa 3
bcabcccaacbaaabacaac 2
aaab 2508
bc 2720
a 2188
a 13647
caccb 852
babcaabaccbbccbc 3
aaa 2592
bbbaaab 3
aacccbabaaacabcacacbbabcacbaccaacbcbbaa 2
ac 2311
ba 2202
cacacbbbcacbbcbbababcbabaccbcbbaccb 2
a 2556
ccbcccacccbccbbcbbbbacbcbacbaaca 1
aaa 874
a 5328
b 1
a 5328
aaa 874
acaabcabcbcabbbbcbbccbcccacccbcc 1
a 2556
bccabbcbccababcbababbcbbcacbbbcacac 2
ab 2202
ca 2311
aabbcbcaaccabcacbabbcacacbacaaababcccaa 2
baaabbb 3
aaa 2592
cbccbbccabaacbab 3
bccac 852
a 13647
a 2188
cb 2720
baaa 2508
caacabaaabcaacccbacb 2
aabaccbbccaaacbcabacaccbcbabcccab 3
a 7586
cbb 1271
bcababcaa 2
abbbccccbbbaabaababaccbcbba 1
aab 1110
acaabaaabcabbcbbbbacccccbcabcccabacbcb 1
acab 1960
bc 139
bbbaccccbca 2
cbaa 1708
aaaa 1818
aaaba 1
a 8101
abcbbcabcacbccbacbbbaacbb 2
a 2248
bbbbcbcacbabbabbbbcaaaccbacaab 1
caacabccc 2
cabbbcbcbbbcaacbabaabcacaaca 3
bbbabb 2
cbcaabcabbbbcabcccaaaabbacccacab 2
bacbaccabcbbccbcabaaaccbaccbbabccabbab 3
cbccbbabccabcbbccbbbabc 2
a 4266
abacbbbaccaabaaaabccaaabccbbcbccbb 2
bccacaacacaaaba 2
c 777
c 371
a 9821
a 4391
cbbbbcabcbcaaaaaccbbacaa 1
ccccabbbaababaab 3
bbbcbbaccaacbbcbbccaacabaaaaccbaaccccbbb 1
abbabbbaaccccaaaab 1
abbcc 477
ba 1785
cbcbbcccbccccccaabb 2
a 3901
abccbac 3
b 1233
a 8762
a 6419
aaccabbbbacaabca 1
a 5562
aaaacacbcbccbc 2
ccacbbaacacbba 3
ca 1009
a 8669
bbccc 1787
bbca 2101
ccabcabcabbacca 2
bc 2873
acaaccacaaacbaacbcaabbaabacbaaaba 3
aa 528
a 6984
acb 1137
abbcbcccaacbaccbbaacaabcbacaaccaabc 2
a 556
acaaaccbccccaabbc 3
a 12168
ccaaccbacabbbabbacbbbcbacbbbbbca 1
bca 2114
aabaccaaacbcbbacbbccb 1
ccaabcbabbacacaccabaccaccaac 2
bbbcc 2453
a 7299
cc 1491
bcbcaaaaacbcbca 3
aacbccaaacbacbbabbaaccbbacabccaccb 2
ab 1771
cabcbacbbaccaacaaa 3
bc 1454
caaccbbac 2
baacb 1275
a 4545
cbaaabbacaab 1
acbabbbcbabac 3
a 9119
a 915
a 8901
a 4117
aacaacccbabcbbacabccbbaacaccaccaacbbcb 3
cbcababcabacbcbccabbabbcbcb 2
aabbaaa 3
cab 364
baacbbccbbbbacbcbbabbccbbcbbac 2
aabc 2800
a 15037
a 14890
abcabbabcbcacabccac 1
ccaabacbcaacaacbcaaacabcbccbbaacacbc 2
c 1
acaaacba 3
aaababaacacccbabbccaaacacaaccaacbbabab 2
a 3984
cbacaababbacbacacacacaacba 3
ac 1084
a 16017
accbcac 1
abbcbaabbaaabacc 2
abba 1411
a 1209
bbccbcbacbaabccacb 2
cbacccbcabbababaacababac 1
ccabbcabc 1
a 9076
a 6648
acabcaaabcacacaabbbacccbcc 2
bcbbacacbbaaab 1
abccabcbccb 3
bcbbabacbacbcacbabbcaaccaccacccbcaccb 3
babbbaacabccbccbcca 1
a 17639
bbccbacaaccabacb 1
aa 2437
a 10274
bbaccacbbbacaacbcaacaaaccbbbcaabccbc 2
ca 1590
bbcbbbbbabbacccccccbbcaaaacbc 2
a 9745
cbaacbcbccaacacc 1
cbba 2862
a 5957
a 13378
bbc 1031
a 5021
cbca 2416
acbacbbacaaacabaacaaaacbccacbacacabbcb 1
bbabc 2
caca 778
a 1
```

```expected hidden
666667 166667
```
:::

:::exercise Spam filter {hard}
A spam filter has `k` banned words. For a message `t`, print how many times each banned word occurs in it
(occurrences may overlap).

**Input:** the message `t` in compressed form (lowercase, `1 ≤ |t| ≤ 10⁶`), then `k` (`1 ≤ k ≤ 10⁴`), then `k` words
(lowercase, total length at most `10⁵`; the same word may be listed more than once).
**Output:** `k` lines, the count for each word in input order.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

std::string readCompressed() {
    int k;
    std::cin >> k;
    std::string s, piece;
    long long count;
    while (k--) {
        std::cin >> piece >> count;
        while (count--) s += piece;
    }
    return s;
}

int main() {
    std::string t = readCompressed();
    int k;
    std::cin >> k;
}
```

```cpp solution
#include <array>
#include <iostream>
#include <queue>
#include <string>
#include <vector>

std::string readCompressed() {
    int k;
    std::cin >> k;
    std::string s, piece;
    long long count;
    while (k--) {
        std::cin >> piece >> count;
        while (count--) s += piece;
    }
    return s;
}

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::string t = readCompressed();
    int k;
    std::cin >> k;
    std::vector<std::array<int, 26>> go(1);
    std::vector<int> link(1, 0), endNode(k);
    for (int i = 0; i < k; ++i) {
        std::string p;
        std::cin >> p;
        int v = 0;
        for (char ch : p) {
            int c = ch - 'a';
            if (!go[v][c]) {
                go[v][c] = static_cast<int>(go.size());
                go.push_back({});
                link.push_back(0);
            }
            v = go[v][c];
        }
        endNode[i] = v;
    }
    std::vector<int> order;
    std::queue<int> q;
    for (int c = 0; c < 26; ++c)
        if (go[0][c]) q.push(go[0][c]);
    while (!q.empty()) {
        int u = q.front();
        q.pop();
        order.push_back(u);
        for (int c = 0; c < 26; ++c) {
            int v = go[u][c];
            if (v) {
                link[v] = go[link[u]][c];
                q.push(v);
            } else {
                go[u][c] = go[link[u]][c];
            }
        }
    }
    std::vector<long long> cnt(go.size(), 0);
    int state = 0;
    for (char ch : t) {
        state = go[state][ch - 'a'];
        ++cnt[state];
    }
    for (auto it = order.rbegin(); it != order.rend(); ++it) cnt[link[*it]] += cnt[*it];
    for (int i = 0; i < k; ++i) std::cout << cnt[endNode[i]] << '\n';
}
```

```hint
One Aho-Corasick automaton over all words; one pass over the message; then push the per-state counts up the
failure tree from the deepest states.
```

```hint
A message of a million `a`s with banned words `a`, `aa`, `aaa`, … has hundreds of millions of matches: you must
count them without listing them.
```

```stdin
1
ushers 1
4
he
she
his
hers
```

```expected
1
1
0
1
```

```stdin
1
ab 3
3
ba
abab
ab
```

```expected hidden
2
2
3
```

```stdin
1
a 1000000
4
a
aaaa
b
a
```

```expected hidden
1000000
999997
0
1000000
```

```stdin
294
babbbaababaaab 1
a 9129
babbabbbbbbbabbabbaaabaaaaaabb 3
aaaaababbabababbaaaaaa 3
ababaaaabbaaaaaababaaabbbbaaaaabab 1
baababbaaababbbabaaaabbba 2
abbbbbaaaaabaaabbba 1
babbbbabbba 3
bab 2210
baabaababaabbbaaaaaa 3
babaababaababbbbbaabaaab 1
aabbabaaababbbaaa 2
baa 2331
abbabaaabbbabababaabaaabbabbbababa 3
babbaabaaabbaabbaaaaababaabbbaabbbbaaaa 1
aaabbbaba 2
bbbbabbaabbbaababaaab 2
abbab 2625
bbbaabbbbababaababbaaababaaaa 2
bbbbaabbbaaaabbbaababaabaaababaa 1
b 1112
abab 101
baaaa 2049
a 3340
ab 930
baaaaabbabbaaaababbaaabbaabaabbbbaaba 1
aaaaabbbabaaabaabbbabbbbaabaabbabbbaa 2
a 19524
ba 2759
babababbbbbabbabbb 3
bbabaab 1
ababaaa 1
bbbaaabbabaaabba 3
aabaabbbbbbababbbabbaaaabaabbaba 2
bbabbab 3
bbabbbaabaababbababbbabbbbbbbbbaaaababbb 2
aaabbb 1
abbabaaabbaaabbbbaaabbbbbbaba 3
bbabbbababbaababbb 3
aba 2269
bbababaabaaa 1
baaab 1425
bbabbabbbbaaaaaaaabbaaaaa 3
abaaabbabbbbabb 2
a 7335
abbaabbabbabababaaaaaababaaabbaabbbabba 2
abab 1868
a 18074
a 16730
bbabbbaa 2
aabbabaabaaabbbabaabbaa 1
aaa 2183
abaabbbaaabbbabbbbbbbbabaaabbbbaaaababba 1
bab 237
abaabbbbbbbbbabaaaabababababbaaaabaabaab 2
baabb 107
aaabaaaabaaaabbaabbaababaabaabaaabb 2
abbababbbabbbabaaaaabbbbaaaab 3
a 18683
babaabbbaaaaababbbabbbabaaaaabbabbbaab 1
ab 2488
ababb 2236
abbba 151
bbbaaaababbbbbabaabbaaa 1
ababbaa 1
babaaaabaaabbaaabbaabaabababaaaa 1
bbbaaabbaabbbbaaabababababaababaaaba 3
a 2286
aaab 1661
b 2161
aabb 1599
a 216
abbabbbabbbabbbbbbaabaabaabaabbbaa 2
b 1401
aabaababaabb 3
abbbaaaabaabbabbaaa 3
baaaabaabbbaaabbaaabbbaaaaaabaabbbabab 2
aaaabaaababaaabbbaababaabb 1
ba 1171
bbbaaaaaaababbb 2
bbbbb 2
bbaaabbabbababbbaaabaaabab 3
babaababaabbbbbababbabaaababaabaabbaba 3
a 1365
aabbbbb 2
aaa 1653
ba 2045
a 6277
abbabbbababaaaaaabaaaaaabbabaaab 2
abaabbbbbaabbabbababbabbabaabaababaabbb 3
aabaaaabbbabbaaabbaabaababaababbbbbb 3
a 7952
ba 1293
abbabbababa 1
a 14689
baabb 2641
a 3788
aabb 2853
a 8467
bbbabbaabbaabbabbbba 1
babaaabbbbbbab 3
baabbbbaabbbbaabbaaaababbabbabbababbb 3
aaabbaaaabbbaababaaaa 3
bbababbbbbabbbbbbaa 1
aba 968
babab 2678
bbab 894
abbbb 2506
aa 1491
aaabbbbabaababb 1
aab 1459
abababbabbbbaaaaabbaaabaaabaababba 3
aabaababaaabaaabaaaaaabbbbbbaa 2
bab 1871
bababaabaaabaabbababbbbbbabbbaaabbaaaba 3
aababaaaabbabaabababbabbababb 2
abaababbbbbaaabaaabaababbbabaabbbaab 2
abbaaaa 3
bbbaababbaabbabaaaaa 3
bbabbabbaaaab 1
a 13986
a 17589
aaaababbbaaabaaabbbbabaabbbabb 3
aa 2777
a 981
a 9763
babb 1344
bbbab 726
ababbbbbab 2
a 4637
a 18302
bbbab 1
baaaaaaabbababaaabbbabbbababbbaabbaaabb 2
babbaabaabbaaababbabbaabbbabbaababaa 2
abaaa 1012
aaabb 2968
b 2536
a 2297
abba 2001
bbbbbabbabbbaabbabb 3
aaaabbabbbaaaabbaababbaabbababbbbbbbbbb 1
bab 728
a 14900
a 10124
a 8716
aaabbbaababaa 3
a 13832
a 11969
baabbaaababaaab 2
aabababbbabbaba 2
bbbbabaabbabaaaaaaaabbbaaabbbabbbbaababa 2
aaabbaabbbbbba 3
aaaaabbbbbbabababbbbababbbaabbb 2
babababbbabaabaaabbabaaaaababaa 2
aaab 252
b 904
ba 470
baba 2866
bbaabbaaba 1
abbaabbbabbbbbbbbbbbbbab 2
aab 2231
aababbaaabaabbaababbbbbbbb 1
bbaaaabbabaa 1
a 7728
aaabb 1322
aabbbbaaaaaaaaaabbaaaba 2
a 18659
aba 541
aabbbbbaabbbabab 2
baaaaaaabbaabbababaaabbabaaab 3
bbbbb 2666
bbaabbaabab 1
a 11101
bb 2826
aaabaabaaaaaaaabababbaab 3
bb 936
a 6114
babbbbabbbbbbabbabbabaaaaabaaabbbaabaa 1
abababaaaabaaaaaaabbbaa 1
b 680
abaabbaaababaababb 3
a 14848
bbaab 1624
a 985
a 17252
aabbbaaaabbababbaabbbbabaabbabababbbba 2
bbbba 2288
babbabbbabaababbabbaabbbaabbaabaabbb 2
ba 2080
bab 2608
abababaabbbbab 2
babbabbbaabbaaababbaa 3
aaaba 755
a 2262
a 14272
aabbb 2869
aa 2447
bbbbbbbbaabaababba 3
bbb 1200
bbababaaababaababbabbabbbbabaaaabbababaa 3
aaababaababbbaaaabaabbaababbab 1
baaa 2950
a 7782
bab 586
a 1864
a 1335
abba 409
ababa 2
bbbbabababbababaaaaaa 3
a 3793
abaabbbbbbbaaababaaba 2
a 14653
b 2097
abaabaaaabbaaababaaaaaaababababab 3
aaaabaababbaaaaaaaabaaabbabbbbabbab 1
aabaaaaabbbabbaaababbaabbbbbabaaabbabaab 1
baabaaba 1
a 9203
bbbbaababbabbbaab 1
a 8740
a 12577
aaaabbababaaabbbbabaabbaaabbabbabbbbaba 1
abbabbaabbaabbabaaba 1
bbabbaabababaabba 1
aaaabaaabaabababbbabbaabbababbbaaa 3
baababbaaaaaabaabbbabbbabbaaabbbaaaabbab 1
b 2412
babaaabbbbabbbaaababbaabbbbbabbbaabb 2
a 1922
a 5013
bbb 1317
a 16516
baabaabaaabaabb 1
bbbaaaaaaaaabaababbbaaabbaaaaababaa 1
a 4818
bbaaab 1
abaaabbbabbbabbb 2
abbabbabbaaa 1
bbbaaabbbaabaababbbaabaababa 1
abaabababababbaaabbaabbbbbab 3
baabbbaaababbbaab 1
abbaabaaaba 2
bbbab 3
bababaabbababbaaaababbbbbbbb 3
aabbbbbaaab 2
abbbb 158
a 19486
babababbaaabba 3
a 7908
ababbabaaaababbababbaaabbabaabbaaabb 2
abbbbabaaabbababaabbaabbab 2
aaaaabbaababaabbbbba 1
a 12912
babba 537
b 324
abbbaabbaabbbababbbabaabbabbbbaabaab 2
ab 2978
aaba 197
bab 231
aabab 1664
abababaabbaabbaababa 3
babbbbbb 1
bbaba 2553
abbbbaabbabaaaa 1
bbabbbababab 3
ba 2820
b 862
a 18254
abbbaaabbaaabaab 1
a 8099
abbbbbaabbbbabbbaaaaabab 3
babaaababbbbba 3
a 363
abababbaabbbababaaaabbaaabba 2
a 5591
aabbbbababbbaaaabaabaabaaabaaa 1
abbab 2
a 16975
ab 2009
aaaa 526
a 4402
bbaabbbabbb 3
bbababbbaaaabbbaaababbbbbbabbbbbaa 1
bababbbbbaaab 2
bb 1950
bbbbbaaaabbaaaaaabbbbaabbaaabbaabbbbbabb 3
abbab 1260
abbabbababbbbbbaaaaabbbbbbaaabba 1
a 9092
a 13473
aababaab 2
bb 1128
abbbbabbbabbbabaaabbaaabbaaaaaaaabbbabaa 2
ab 118
5000
bcc
aab
babbababbbab
baabbaaababbaababba
aa
babb
bb
aaababaaabbbaaba
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
cacbab
aba
aaaaaaaaaaaaaaaaaaaaa
ba
aabbbabaabab
aaaaaaaaaaaaa
abbbbabaabbbabbaaaa
aaabbaabbbbbb
aaaaaaaa
aabbaabbbb
aabbbbbbbbbaba
bbababaab
bbbbababbbaabbbbaba
abacb
aaaaabbb
ba
abbbbabbbba
aababbbba
aaaaaa
bbbbbaaaabbaab
aaaaaaaaaaaaa
ba
a
a
aaaaaa
a
baaabbbabab
aaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
babbabb
bbbbbbbbbbbaaa
ab
aaaa
baabbbba
aa
aaaaaaaabababbaaaa
aacc
abaaabbbb
bb
aaaaaaaaaaaaaaaaaaaaaa
bbbbbb
baababbabbbaab
bbaabbbbaabbbbaa
aaaaaaaaaaaaaaaa
cababaccca
aba
aaaaaaaaaaaaaaaaaaaa
aaaba
a
aabbbaaa
abaababaaa
abbaaba
aabaabaab
aaaaaaaaaaaa
aaaaab
abaaccbccb
abbaabaababaabba
abaaabb
babababaaaaa
aa
a
abbbabaaa
bbababababbabbab
babababaaaaaabba
bbabbbbababa
aaaa
aaaaaaaaaaaaaaaaaaaaaa
aaaaababbbbbbaaaaa
a
aaaaaaaaaaaaaa
baaabcab
bbbbbaabbabbababb
abaabaa
aaaaaaaaaaaaaa
bacaabccc
abbababaa
bababa
bbabbbaabaababbab
cbcbabbac
bccbacbaaa
aaa
baaccbba
aaaaaaaaaaaaaaa
ababbaaababbbabaaaa
abaaaaabbbaababa
abbaabbaababaabaabaa
abaa
aabbabbbabab
bbacbcaabbca
aaaaaaa
aa
aaa
ababaabbbbbab
bbaba
c
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbbaaabb
aaaaaaaaa
cacac
aaa
cbcccbcaba
bbbaaabababababaaba
abaccb
bababbb
aaaaaaaaaaaaa
babbbbabbbbbba
aaaaaaaaaaaaaaaaaaaaaaaaaaa
babbabb
babbaaaba
abbaaabbbbbaa
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaa
bccbbbcac
abbaa
ba
aaababababab
aaaaaaaaaaaaaaaaaaaaaaaaaaa
bab
bbbbbbbba
acacc
abbabbababaaaabaab
bbbbaaabaabaabab
baabbaba
aaaaaa
abaabaabaaabba
baa
bbbbbaaaabaababaaa
aabaababbababbbab
abbb
aaabab
bbbaabbabbb
aaaaaaaaaaaaaaaaaaaaaaaa
bbaababbaaabab
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaabbbbbbaaaabaab
ab
aabbc
ccacbaccca
aaaaaaaa
aabaabbabaaabaabb
aaaba
aaaaaaaaaaaaaaaaaaaaa
aabbbbabaabbababa
baababa
baaabbaaababa
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaa
bbaaaaa
cbbccacbabbc
aaaaaaaaaa
baabababbabbababbaba
aaaaaaaaaaaaa
bbabbabbbbaaaaaa
bbaaabaababa
c
bbbaaaabaaaba
aaaaaaaaaaaaaaaaaaaaa
bbbbaaabb
ba
aaaaaaaaaaaaaaaaaaaaaaaa
ccacccc
aaaa
aaaaaaaaaaaaaaaaaa
babaacba
bbbaabbbbaa
aababbbba
aaaaab
bbbbbbbbbaba
bbbbab
aaaaaaaaaaaaaaaaaaaa
aaabaabaa
acabaac
abb
bbabbabaaabbaaabb
aaaaabbaaabaaabaabab
aaaaaaaa
abbabaabaaab
abbabb
aaaaaaaaaaaaaaaaaaaa
aaab
aaaaaaaaaaaa
cac
aa
aaaaaaaaaaaaaaa
a
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aabb
aa
ababbb
abbbbbaabbabba
baaabbbbbbabba
aaaaaaaaaaaaaaaaaaaaaaaaa
babbab
ccbbacb
abcbbacb
aaaaaaaaaaaaaaaaa
aaaaaaaaa
aaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
bababbaababbbabaa
baba
abaaabaaa
bbabbaa
aabaaaabbaab
abababbbabaabaaabba
aaaaaaaaaaaaaaaaaaaaaaaaa
bbaaabaaaabaabbbaa
aaaaaaaaaaaaaaaaaaaaaaaaa
abcbbbabaa
baaaaabbabba
aaaababb
bbabbbaaaabbaab
baabbbbaabbaaaabab
aa
bbaababbab
baaacbc
bbb
aabbaaabaaabaabab
aaaaaaaaaaaaaaaaaaa
baabbbaaba
baab
aaaaaaaaaaaaaaaaaa
abbabaaabbabbbb
abbbaaaaaabaabaaba
aaaaaaaaaaaaaaaaaaaaaaaa
ba
baa
abca
cbccbc
aaaaaaaaaaaa
aaaaaaaaaaaaa
abcbabaccc
aaaaaaabbaab
aaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
bbbabaabbaa
aaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
bbbaababbabbabbababa
aaab
bccbbaabc
bbaab
a
bbbabbba
b
bbbaaabaaababba
bbaabbbbaabbbbaab
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaa
bbababaaabbb
cbabaabacaa
ababababa
abbbbbbcba
babaaab
bbaabaaaaaaaabbb
aaaaaaaaaaaaaa
bbbabbaababab
aaaaaaaaaa
bbabbbbbbbbaba
aaaaaaa
aabbbaba
ccacacaccb
aaaaaaaaaaaaaaaaaaaaaaa
cabbcacbbca
abbbababababbaabaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
bbabaababbbbb
aaaba
baabaaba
aaaaaaaaaaaaaaaa
abbbaabbaabaabbbba
bba
aaabaa
abbabbb
abcac
bab
bbba
a
aaaaaaaaaaaaaaaaaaaaaaa
baaaabbaba
baba
aaaaababaaaa
c
abcc
aaaaaaaabbaaaaabba
aaaaaa
bbaaabaaabbbba
bab
babbababa
baaababaababbab
a
ababbbbbbabbbaaabbaa
bbaaa
bbbabaaaabbababaab
babaabbbabaabbbbb
abababaabaaabbabbba
aaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aba
aaaaaaaaaaaaaaaa
baabbbaabbbaaba
aaaaaaaaaaaaaaaaaaaaaaaaaaa
bab
aaaa
aaa
babab
aaaaaaaa
b
bbbbabbaabbbaababa
bab
aaa
baabbaaaaaba
a
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaa
bbab
bbaabbbbabaabb
abbabaaaaabbb
aaaaaaaaabbaaab
a
bbab
bcababcabbba
bbaaaababbababbba
aaaaaaaaaaaaaaaaaaaaaaaaaa
abaababaabbbbba
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
acaa
bbbc
bcbccabbc
aaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
accca
aaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaa
bbaab
acbcbbcacba
ccbcbac
ab
abaabbaba
abaabbbabaabbbbbaabb
aaaaaaaaaaaaaaa
bbaababaaabbbbbabbaa
bbcba
accb
caaa
bbbbabbabaaabba
aaaaaaaaaaa
aaaaaaaaaaa
baababaabaaba
bbbbbbbbbabbabb
bababbbabaab
baabbbbbaa
bbabbbaabbab
aa
aaaaaaaaaaaaaaaaaaaaaa
aaa
aaaaaaaaaaaaaaaaaaa
bbbaaaaaaaaabbbbaba
aaaaaaaaaaaaaaaaaaaaaaaa
abab
bbaababaabaabaaabba
a
bcabc
aabaabbbbbbab
ababbab
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbaaabbbbaaabbbbbb
bababbabaaababaab
cabaaaaccc
ccbcba
aaaaaaaaaaaaa
aaaaaaaaaaaaaaa
baabbbbbba
bbacc
abcbb
aaaaaaaaaaaaaaaaa
baaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
aabbcbaabab
aabbaba
aac
ba
abaababbab
aaba
cc
bc
aba
aababbabaababa
ccccbcabacac
aaaaaaaa
b
cccaabc
aaaaaaaaa
aaaaaaaaaaaaaaa
bbbac
aababaabaabaaabbab
caab
accbcbb
aaaaaaaaaaaaaa
baaabbaaabbaabbbbaa
babbaaaabaabbbaaab
ababaaaa
bcbb
aaaaaaaaaaaa
bcbaacbb
aaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaabbaabbb
ca
abbb
aaababbb
a
aba
abbaababaaabbbb
baabaaabbabbbababab
abaabbba
aaaaaaaaa
a
bcaa
aaaaaaaaaaaaaaaaa
babcca
bbbabbaabbbaababa
bacacacacbca
aa
aba
aaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbbbabbbbabbbbaa
aabaabb
bcabc
aaccc
aaaaaaaaaaaaaaaaaaa
bbbaaaabbaabbbbbbaaa
aab
aaaabaabbba
cacbaaa
abbaaba
ba
ababaaabbabaaabba
abbbaabbaa
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aa
abbabbababbb
a
bbbaab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
ababa
cbabbcbb
babaa
aaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaa
cbbbbabaaccc
aaaaaaaa
a
abbbbbba
bbaabbbbaaaaaa
aabaabbaaababba
ac
a
aaaaa
abaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
ab
baaabbbb
abaabaaa
aaabaaababbab
aaaaaaaaaaaaaaaaa
aaaaaaaaa
bbaaababaababbaba
aaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
abbbbabaabbabaaaaaa
aabbbaabbbaaa
aaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
ccbbbabaab
baaabababaabbab
abbbabbbbaabababbb
ababbabaaababaaba
baababaaaabb
aaaaaaaaaaaaaaaaaaaa
abbabbabbaba
babbbabbabbbabbabb
aaa
bbbbbabbbabab
baaab
baababbaaab
ababbabbbbbbbbbbba
bb
bbabbaaabbaabaa
baaa
cccaabbbca
acbab
bbb
baaaacaaab
abbaabbbbbbaa
baaa
bbabbbababab
caacbbc
cbab
babababaabaaa
aaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaa
aacaacaccab
aaaaaaaaaaaaaaaaaaaaaaa
a
aaaaaaaaaaaa
bcbbbcbbba
aabaababaababbbb
bbbaabbbbaabbaaaa
aaaaaaaaaaaa
aaaaaaaaaaaaaaa
cc
aabaaababaaaabba
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbbabaab
acabccbca
bb
aaaaaaa
aaaa
aaaaaaaaaa
ba
aaaaaaaaaaaaaaaaaaaaa
abbaaaabbbaa
baaabaaa
aaaa
abbababbbaaab
aaaaaaaaaaaaaaaaa
aaaa
aaaaaaaaaaaaaaaaa
abbbaabb
baa
b
ababaaab
bcacbacbb
b
aaaaaaaaabbbaabb
abaababbaabaab
bab
ba
aaaaaaaaaaa
baaaabab
bb
bbab
ac
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
baabbbbbababbabaaab
aa
b
baaabbb
aaabababbaabaaaba
aabbaaaba
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
abbccaa
abccbcccccc
accbaaabcaa
bbbcabcccbac
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
baaaabaaaaaaabbbaa
aaaaaabbbb
aabbbb
baabbbaab
a
abbbbabababbb
aaaaaaaaaaaaaaaaaaaaaa
ab
aabaabaab
aaabbbaababaaaaabb
bbaaabbaabaabababa
abbaaabaababaaab
bcbccaaacbac
baaaaaaa
babaa
abcccccccba
baabbabbbbbabb
bcbcbb
aaaaaaaaaaaaaaaaaaaaaaaa
bbabbccbb
baaabab
aaaaaaaaaaa
bbababbbabbaaaab
aabbba
acaac
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaa
babbbbbbaaabababaabb
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaa
aaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
abacb
abba
aaaaaaaaaaaaaaa
abbaabb
aaaaa
ababaabbabbababaaaab
ab
cabbbcabccb
aacbcba
bccacccaaba
abbbbbbb
aabbaabbababaaabba
babaaba
a
aaaaaaaaaaaaaaaaaaa
aabbabbababaaaab
babbabbabb
ccbc
aaabababbaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaabbbabbbbaabab
aaaaaaaaaaaa
b
bbbbbabbabbbbb
aaaaaaaaaaaaaaaaaaaaaaaaaaa
a
cacbbcababa
abbbbbaabbabbabab
aaaaaaaaaaaaaaaaaaaaaaaaa
abbbbaabba
ab
aaaabbbaa
abbbabbbb
abaaaabaaaabbaabba
abbbbba
acabcbca
aabab
aaaaaaaaaaa
bbabbbaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
aabaaaabbaabbaababa
caaaaacba
ba
abbaa
aaaaaaaaaaaaaaaaaaaaa
aaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaa
bcaaa
bbbbbbabbabbbaa
aaabaaaa
bcccbbaacbba
aaaaaaaaaaaaaa
bbaababaaabbbbba
babaabbbbbaabba
b
aa
babba
cccbacbacbb
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
abbbabbbabaaaaabba
ba
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaa
cacbcbacb
bab
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbbbccabbcc
baabbaaaaababaa
ccbaccccaa
aaaaaaaaaaaaa
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaa
aaaaaa
aaabbaaabbaa
baaaabb
aaaaaaaaaaaaaaaaaa
abbbab
aaaaaaaaaaaaaaaaaaaaaaaaa
baababaaaaaaabbaaaa
aabbaababaabaab
aabba
caa
aaaaaaabbaa
baaaccacbccb
acbbcaccbcb
ccccbbccba
ccbbbc
aaaaaaaaaaaaaaaaaaaaaaaa
aaabaabaaa
aaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
babaacaaccac
a
cbbcbabb
baaa
abbabbbbabaaaabbaba
bbbabbaaaababbbaaa
bb
abbababbaab
ababbaabbababbbb
cba
aaaaaaaaaaaaaaaaaaaaaa
babbb
bc
aaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaa
abbbbbbaaaa
aa
abbaab
abbaa
cbaabcbcccc
bbababaaaabaaababaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aabaababbababaa
aaaaaaaaaaaaaaaaaaa
aaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
aabbbbaaabababab
baaaabbbaababbaab
babbaab
bbbba
bbabbabbbba
bbbb
babbababbab
aa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
baabaacba
baababbbaba
babbabbbbaa
bbababababba
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaababa
aba
aaaaaaaaaaaaaaaaaaaa
aaaabb
aaaa
aaaaba
cccccbacb
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
baa
aaaa
aaaaaaaaaaaaaa
abbbbb
abbbbaaabab
bbaaaabbaababbaabb
aba
abbaaababbaaaaabaa
bbabaaababaabaabba
bbaaa
babbbbabababbbbba
aababaaabaaaa
aa
aaaaaaaaaaaaaaaaa
aaacbbbb
ababaabaaab
aabbbbaaaaababbaab
aabbbaa
abbabbababaabaaab
aaaaaaaaaaaaaaaaaaaaaaaaaa
abababbbabaa
aaaaaaaaaaaaaaaaaaa
aaa
bababbbbbabbabb
aaaaaaaaaaaaaaaaaaaaa
ababbbaaa
cbbcbcbbc
aaaaaaaaaaaaaaaaaaa
aaabaaaa
aa
ababbbabbbbbbbbbaaa
baabbababbabb
abaaaabbaa
aaa
aababbbb
acacaaaacbc
baaaa
aabaaaaaabbaba
ababbbba
bbbaaaba
baaabb
aabbaaababaababb
aaaaaaaaaa
bccccaacbcc
aaaaaaaaaaaaaaaaaaaaaaaa
aabbababbbbbbbb
aaaaaaaaaaaaaaaaaaaaaaaaaa
cbcaabccac
abbbbabbbbababa
aabbaabbaabbab
abbbbbababbabaaababa
aaab
abbbbaababaaaabba
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaa
aaaa
aaaaaaaaaaaaaaaaaaaaa
aaaa
aaaaaaaaaaaaaaa
cbbaaaab
ab
bbabbbb
aaaa
aaaaaaaaaaaaaaaaaaaaaaa
babbbabbbbbbaa
bbabaaabbaaa
aaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
aabbbbaabbbbaabbaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
ccbabbca
bacccbc
aaaaaaaaaaaaaaaaaaaaa
aabbbbbbababba
aaaaaaaaaa
abbbbbbaababbabb
abb
c
aaaaaaaaaaaaaa
babbccabcccb
aaaaaaaaaaaaaaaaaaaaaaaaa
babbbbab
aa
aaaaaaaaaaaaaaaaaaaaaaaa
aabaabaabababab
aaaaaaaaaaaaaaaaaa
baaaaaaaa
abababababaabab
aaabbbaaab
aaaaaaaaaaaaaaaaaa
baaaaaabbbbbbababab
ab
abbbbbbbabbab
ccaaaaccaacb
aaaaaaaa
baaaaaaaaaaaabab
abb
bbabbaabaababaabbba
bb
baaabbbbbbabaa
ca
a
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbbaaabbbabbaba
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaa
aaaaaaaaaaa
ab
acbbabcbbbc
abbaabaababaabbaab
ababbaababbb
bbaabaabaababa
ab
babbbabbaaaabaabba
bbaaaaabb
bbbabababbbbbabaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
baaaaaaa
aaa
abbaaababa
aaaaaaaaaaa
babaabaaabaaabbaa
aabaaabbbbaab
abbabbb
aaaa
baaaabaaa
abbbbbbabaa
babbbbaa
aaaaaaaaaaaaa
abbb
aaaaaaaaaaaaaaaaaaaaaaaaa
bbabbbabbabbbabbba
babaaab
abbbbbaabbabba
aaaaaaaaaaa
ababbbbbbbbbbbabba
aaaaaaaaaa
aac
aaaaaaaaaaaaaaa
bbaaaaaabaabbba
aaaaaa
abaaaabbaab
aaaaaaaaaaaaaaaa
bbba
aaaaaaaaaaaaaaa
cc
aaaaaa
abbabaabaabab
aaaaaaaaa
bbbcaaaacbbb
aaaaaaaaaaaaaaaaa
baabbbbababababba
caccc
abbbaaabaaababbba
aaaabaaa
bcccaccab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbabcaac
abbabbabbababaabaaab
aaaaaaaaaaaaaaaaaaaaaaaaaa
b
abaaabba
cbccbcbc
a
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaa
aaaaa
bbaaa
aaaababbababba
caabba
ccacbaabc
aaaaaaaa
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaa
abbbaaaababbbbbaba
cacacaac
abaab
baababbabaabbaaaba
abbaabbbabbaabababa
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaa
bbbbbbabbbaaab
baabbaabaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
aa
cbca
bbbbab
bbbabababababab
babbbbb
bb
aaaaaaaaaaaaaaaaaa
aaaaaa
aaaaaaaaaaaa
abaabbabaaabbaa
aaaaabbbb
baaaaaababaaabbbba
aabbbabaaabaabbba
ababbab
aaa
bbababbbabbbbbbb
babaabababb
aaaaaaaaaaaaaaaaaa
bbcba
acc
bbaabbbaaaaabb
bbab
baa
bcabbabaac
aaaaaaaaaaaaaaaaaaaaa
aaa
bacccbbbc
abaabaaabbbabaabbaaa
aabbbbbaaaaaa
baaa
aaaaaaaaaaaaaaaaa
a
aaaabbaaabaaab
baabbbaa
aaaaaaaaaaaa
abbabababaaaaaab
aaaaaaaaaaaaaaaa
aaaaaaaaaaaa
accbb
aabbbbabababa
baba
bbabaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaa
cbabbbcc
bbbbbabaabaabaabaab
baaabbabb
bbaccc
aaaaaaaaaaaaaaaaaaaa
baaacbcc
bababbbaaabaa
aa
abbbbabaabba
aaaaaaaaaaaaa
bbbababbbbabb
aaaaabbaaa
ccbaba
b
a
aabaab
cbcab
babab
baabbaaaaaa
b
bab
aaaaaaaaaaaaaaaaaaaaaaa
baaabaaba
aabaabbaaabab
aaaaa
aababaaaabbabaaba
aaabbbaababaaaaaaa
babbbabbbabaaaaa
bbbabbbaaabbaaababa
abab
aabbaaaababbabbabb
baababbaaabab
abbb
bbbabcb
baab
bba
b
abbab
bbaabba
aabbabbbabbbabbb
babaa
aaaaaaaaaaaaaaaaa
ababaaabbaabbbabb
ab
aaaaaaaaaaaaaaaaaaaa
bbbbbbabaabbaba
abbbabaab
aaaaaaaaaaaaaaaa
bbaaabaaa
b
aa
babaaaabbaabbbb
baaababba
ababaababbab
abbbaababaaabaaaba
bbabaaba
aabbbbacb
bbbbabaab
aabcbbcc
caccb
aaaaaaaaaaaa
aaaaaa
babab
aaaaaaaaaaaa
bab
aa
aaa
aaababa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
babbab
bba
accaacca
baab
ccbccbaabb
aaaaaaaaaaaaaaaa
aaaaaaaa
aaaaaaaaaa
abaaaaabbba
abbabbbb
bbbbababababaabbb
aaaaaaaaaaaaaaaaaaa
aaaaaa
bbbabab
aabaaab
bcc
aabaaab
aaababbababbbabbb
aaaaaaaaaa
baaabaabbaababbbb
bba
abbaabaababaababbbb
babaabbaaaababba
ababbabbababb
acba
bbabc
ccac
aaaaaaaaaaaaaaaaa
cbbbbabab
babbaababbbabaa
aaaaaab
aaaaaaaaaaaaa
aaaaaaaaaaaaa
baababababbababbab
b
baaabbaaabbba
ccb
cba
caaaac
abaaaabbbb
aababbabbabbbbab
cbca
baabaa
ababaaaa
aaaaaaaaaaa
aaaaabbaaaabbb
aaaaaaaaaaaaaaaaaaaaa
bc
aaaa
ccbcaac
aaaaaaaaaaaaaaaaaa
bbbaabababa
cabccbcbabc
bcaababaaaaa
bbaaa
cb
aaaaaaaaaaaaaaaaaaaaa
abbaabaabbaa
aba
bbababbbbabbba
aabaaabaababbaabab
cababbabcaa
aaaaaaaaa
a
aaaaaaaaaaaaaaaaaaaaaaaaaaa
cacbbabbab
a
bbababb
aaaaaaaaa
bbaaacbaa
aaabbaaaba
aaaaaaaaa
aac
abbaabbbbbba
abbaba
bbbabbabb
baaaaabb
aaaaaaaaaaaa
abbbabbbaaaababbbbba
abbbbaaaaaaaaabbb
baaaabbbbaabbbaaaab
aaaaaaaaaaaaaaaaaaaaaa
baaabaaababbabb
aabbbabaaaabbbaba
bcbb
abbbbaaaaaaaabbaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
baacbabbb
aaaaa
aaba
aa
babaaabaabababbba
aaaaaaaaa
aabaaababaabbbab
aaaaaaaaaaaa
aa
abaabaabbabaaaaaa
bccc
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
bbacababac
baa
aaaaaaaaaaaaaaaaaaa
abcccbccbcb
babbaababbbbb
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
bababbbaabbaaabbba
aaaaa
abbbbaaaaba
ababa
aaaba
aababacaca
ababbab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
abaababc
bbb
aaaaaaaaaaaaaaaaaaaaaaaaaa
bbabaaababbbaaa
aaabbbbaaabb
abaaaabcaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aabba
aaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaabbbaba
cbcccba
aaa
bababaabbbbbaa
aabbabaaabbbabab
a
babb
abbbabbaababaaab
abababab
aabbabbbbb
accccccbb
aaabababbaabbbb
ababababbaaaa
bbaccc
abbbaaa
babbab
aaaaaaaaaaaa
aaab
baabbbb
aaabaaaabaaaabbaabba
aaaaaaaaaaaaaaa
abaabba
abbabbbabaaba
aabaababaabbbaaaaa
bbababaab
aaaaaaaaaaa
acccbcb
baaababbac
bbabbbbabbabaa
aaaaaaaaaaa
baaaababbabbabb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
caa
aaaaaaaaaa
bbabbbbbabbab
aaaaaa
aaaaaaaaabb
baaabbaaaaaaa
baaaabbba
abb
aaaaaaaaaaaaaaaaaaaaaa
bbabbbababa
aaaaaaa
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaa
aaa
ababaabaaabbabbbaba
aaaaaaaaaaaaaaaaaaaaa
bbbaabaab
aaaaaaaaaaaaa
bbaaabbaabbbaabbba
aaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaa
cba
aaaaa
abaabaaba
bbaaaaaaabbababaaabb
bbbaa
aaaaaaaaaaaaaaaaaaaaaaa
aaaa
cac
abaaabb
bbbbab
aaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaa
aaaaaaaaaaaaaaa
babaababbaaabb
aaa
bcaababcabac
bbabababaaba
ccb
a
aa
babbaba
aabbabab
acacacaa
cc
aaaaaaaaaaaaa
aaa
aaacbabccccb
acaa
babbabb
aaaaaaaaaaaaaaaaaaaaaaaaa
cacc
cbcbcbca
abbbaababaabbbab
abbbb
bacbbccabc
aaaaababaaaa
cabca
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbabbbbabaaa
ababbbbbaaaba
abbbabb
abababaababaabbbbbab
baabaaaaa
aaaaaaaaaaaaaaaaaaaaa
aababbbaaab
aa
aaaaaaaaaaaaaaa
aaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaa
abbbbaaaaa
baabbaaaababbabba
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
abbbbaaaaaa
aaababbbbbbaaaaaaaba
aaaaaaa
aabbababaaabbbabb
bcaacbabbb
bbabbbbabbbbabb
acbccbacb
cbbbbaabca
baaababbbabaaaa
bacbaccac
bcaaaacc
bbacbacbc
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
abb
aabaaabaa
bbbac
aaaaaaaaaaaa
abbaaababa
cbccaba
abaabb
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
accc
ababaaaaaabaa
aaaaaaaa
bbbbbbbbaaabbab
abaabaaabbabaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
ccbcbabc
aaaaaaa
ccbcb
aaaa
bbc
baa
aaaaaaabbaaaa
abaaabaaaaaaaba
baaaba
bbabaaaaabbbbaaaabab
ababbabaaababaab
aa
bbbabaabbab
aaaa
aaacb
babababbaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
cbaacaccc
aaa
a
abab
abcaaababcb
bbbbbaabbbb
abbaabaa
aa
aaaaaaa
aaaaaaaaaaaaaaaa
bbbbc
bbcbbaab
aaccbcabaaab
aaaaaaaaaaa
aaaaaaaaaaaa
aabaabbabaaaaaabbbb
ccabcca
aaaaaaaaa
aaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aabbab
babaabbbaaaaaaba
baaabbbaaba
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaa
baaabbbabbbbaababa
ab
aaaaaaaaaaaaaaaaaaaaaaaa
bbaaabbaabaabababa
aabbaabbbbbbaaaab
bbbab
aaabba
aaaaa
baabbaababbbbb
babbbabbabaaababab
abaaaabbbababbbb
aaaaaaaaaaaaaaaaa
abbbab
abacabbcb
aababba
abaabaababababb
cbb
babababaabbb
cacabbab
aaaaabbaba
bbacccbaab
aaaaaaa
aacaaabbb
aabaabaaaaaaaababa
babbabbbbabaaaabb
baba
babaa
aaaaa
aa
aa
aaaaaaaaaaaaaaaaaaaaaaa
abaabbbbbaabbabbaba
aaaaaaaaaaaaaaaaaaaaaaaaa
ba
bbcac
aaaaaaaaaaaaaaaaaaaa
abbbaaabbbabbbb
aaaaaa
ac
bbabbcbab
aacba
babaababbaaababbba
aab
baaabbaaabbbba
aaaaaaaaaaaaaaaaaaaaa
aababbaaababbbabaaaa
aaaaaa
aaabaababb
b
aaaaaaaaaaaaaaaaaaaaa
c
bbbabbbbaabaa
acaaaaabba
babaaaabbbabaababba
bacabbaab
ababb
acac
babbabaaaaab
ab
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaa
abababaabbabbabab
a
babab
aaaaaaaa
bcbca
bbbbaabbaa
aaaaaaaaaaaaaaaaaaaaa
bab
accccbacbcab
baaa
babbaaabbaabbbaa
caaa
ba
bbabbbaabba
b
aaaaaaaaaa
bb
aaba
bbabbbabbbaabaababba
abbaaaaabbaa
abbba
aaaaaaaaa
cbac
aabb
aaaaaaaaaaaaaaaaaaaaaa
aa
aaaaaaaaaaaaaaaaaaaaaaaaaa
babb
babaaab
ababbaa
abab
bbbabbabbaaabaa
aaaaaaaaaaaaaaaaaaaaaaa
ababba
abbabbbababbaababbb
aaaaaaaaaaaaaaaaaaaaaaaaa
bbabbb
aaaaaaa
aaaaaaaaaaa
babbaababbaaababbb
a
aaaaaaaaaa
aabbaaabbbbaaabbbbbb
ccca
b
aaaaaaaaaaaa
aaaabb
abc
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaab
caccbcac
bacbcc
aaaaaaaaaaaaaaa
aaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaa
b
ba
cba
babaabaaabbabbbab
aaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaa
babaab
aa
aabbbbaabbaabbaa
aaaaaaaaaaaaaaaaaaaaaaaaa
aabbcac
aaabbaabbaaababaa
aaba
cbcc
aabbbbbaa
babbabbbba
bbbbababbaabbbabbbb
ababbbbbabbbaa
aaaabababaaaaabbabb
aaaaaaaaaaaaaaaaaaaaaaaaaa
b
aaaaa
caab
aaa
bbbbb
cc
bbbaabababbbbabaabb
bb
aaaaaaaaaaaaaaaaaaaaaaaaaaa
c
baabbaa
babbbaaacba
bbbaabbbbaabbbb
aa
babbbaab
aaaaaaa
aaaaaaaaaaaaaaaaaaaaa
a
a
abbbababb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
baaaaabaaabaaabbbbba
baaaaaaabb
aaaaaaaaaaaaaaaaaaaaaaa
baabb
ba
cccbacb
aaa
babbbbbbabbabbab
bababbabaababbbbba
a
bbbbbb
bbabbbababbaaba
aababbbaaabbbabbab
aab
b
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaa
baabaaaba
c
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
aaaaaaababbb
abbaabbbbbbaaaa
abaabbabaaaaaaaabbba
abbaababbaaababbbab
aaaaaaaaaa
aaaaaaaaaaaaaaaaa
ab
aaaaaaaaaaaaa
bcccbbb
baba
abbbabaabbbbbaabba
bcaabaac
cbbcaabaa
aaab
aa
bbbbbbbbbbbbbbb
aaaaaaaaaaaaaaaaaa
baba
aaaaaaaaaaaaaaaaaaaaaa
baaabaab
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaa
bbb
ababaaabbbaaabbab
aaaabbaabbaab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbbbabbabbaaab
bbaaaabb
a
aaaaaaaaaa
bbacbbbcaacb
aaaaaaaaaaaaa
aaaaaaaaaaaa
aaaaaa
aaababbabbabbabab
aaaaaaaaaaaaaaaaaaaaaaaa
cbbcbbcc
a
a
aaaaabbaa
b
ababbaabababbabbbb
aaaaaaaaaaaaaaaaaaaa
aaaaabaaabb
a
aaaaaaaaaa
aabbabaaabbbabab
aabbaa
aaabba
abbbbbbbb
abbababbabb
aaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaa
abbbbbab
aaaaaaaaaaaaaaaaaaaaaaa
bba
babbbabbbabb
cbabacb
aaaaaa
aaaaaa
aaababbbbbbbbbbbbbb
aaaabaaaabaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
ababbbbbbbbb
aabaaabbbbabaab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbabaaab
aaaaaaaaaa
aaaaaaaaa
aaa
baabbbbaaa
bbccccaa
abccccbaaa
aaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaa
bbbbbbaab
baaab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
bbbaabbbaabbaaaaabb
bababbbba
bbbabbabbbaab
aababbabbabbbbabaa
b
aaaaaaaaaaaaaaaaaaa
bcccc
aaaabbaaabaaabaababb
bb
aabbababaabbab
ababbaabbabaaaa
bbbaaaabbabaabaaab
bbbabbabbbbababab
aaaaaaaaaaaaaaaaaaaaaa
aba
abbabaa
aababaabbaabaabab
aaaaaaaaaaaaaaaa
abab
aaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbaabbabbabababaa
aaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
baaccbccccb
a
aabbabaabaaabbb
bbababbababba
bbbaaaaaaaaaba
aaaaaaaaaaaaaaaaa
c
abbabbbbaaaaa
aaaaaaaaaaaaaaaaaaaa
ccc
aaababbbaaabbaabbb
babaa
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaa
aabbbaabbb
aaaa
bb
aaaaaaaaaaaaaaaaaaaaaaaa
abaababbaaababbbabaa
babaaabbbabababaab
cca
aaaaaaaaaaaaa
cccaa
bbabbbb
aaaaaaaaaaaaaaaaaa
baaab
bbaabbbbaaabab
ccbbacab
aabbbbbbaaaabb
aaaaaaa
aaaaaaaaaaaaaaaaaa
ababbaa
abbbaaabaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aabbabaaabbba
abbabbababbabbabaa
bbaabbaabbabbbb
bcbbbaabc
babbaababbbbba
c
abaaaaabbbbaaaa
aaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
caaccacbac
babababbaaaabaaaabaa
bbb
ccb
ab
aaaaaaaaaaaaaaaaaaaaaaaaaaa
a
abbbaabbaa
aaaaaaaaaaaaaaaaaaaaaaa
aabaababba
aaaaaaaa
abababbbbbab
aaaaaaa
aaaabaabaababaabbbbb
aaaaaaaaaaaaaa
aaaaaaaaaaaaaaa
c
aaaaaaaaaaaaa
abb
aabaabbabbbaaaaab
bba
bbabbababaaaab
aaaaaaaaaaaa
caacc
aaaaaaaaaaaaaaaaaaaaaaaa
bbababaa
baabaabbababa
ccacbb
aaaaaaaaaaa
aaaaaaaaaaaaaaa
bbbba
abaabbab
cbcacbca
bbabaaabbaaabbbb
abba
bbbaaabc
baababba
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaabaab
aababaaabaaaaaaab
babaababbabbab
bbaabbaaabaaaaba
baaababaaa
bbabaaaaabaaabbbaaba
babbcbac
baaab
baabaaaaaaaabbbaaa
abababaabbbbabb
cbb
aaabababbaabbbbbbba
babababaa
aaaaaaaaaaaaaaaaaaaa
baabbba
bbbbbabaabaabaabaa
accbcaabaac
bbbbaabb
bababbabbaba
aaababbbaaabaaabbb
b
cab
abcc
aaaaabaabbbab
bbaabbabaaaaa
aaabaaaaaabbbabbabbb
aaaaaaaaaaaaaaaaaaaaaaaaa
abbb
abaabbbaaaaaabaab
aaaaaaaaaaaaaaaaaaaa
cccbaabcbc
aaaaaaaaaaaaaaaaaa
aaaaaaaa
aaaaaaaaaaaaaa
aaaaaaaaaaa
aaaaaaaaaaaaaaa
bbabababbaaaaaaa
aaaaaa
abaaaaaaaabbbaaa
bcc
bbbbbbabababbbb
babbbbbbbbabaaabb
baabbbba
abccbccccbbc
abaababaabb
abababbbab
bacccccacba
bbcbacbaaaba
aaaaaaaaaaaaaaa
baabaaba
b
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
ccabccaaaca
aa
aabbaaab
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
baabaaaba
aaaaaaaaaaaaaaaaaaaaaaa
baabbbabababbbaaa
abcababbccbc
abbbbaaaaaaaaaabbaa
aaa
ccccabaccb
abbababbabb
bbaababaabaabaaabbab
bbbbaabaaaabbbab
bbabbabababaaaaaab
cacbbbbbcaa
bccbb
bbaaaaaaaa
aaaacaaacccc
babababaaaaaababa
aababbaababbabbba
bbabaaabb
ab
bbcbabbabaca
aaaaaaaaaaaaaaaa
baabaaaabbba
abaabccaaaab
babbaaabaaaaa
baaaaabbbaa
babbbababbabbabbaab
a
aaaaaaaaaaaaaaaaaaaaa
aabbbaab
bcbcbbb
b
abbbabbbabbbbba
abbababbab
aaaaaaaa
aabbbbabaabbabab
aaaa
aabaacabc
bbbbaba
ccaccacccacb
baaabbaabbbaabbba
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
bba
cbabbcbbbbc
babaab
a
aaaaaaaaaaaa
babbbabbaaaabaabbab
ab
aaabababbbabbaba
aaaaaaaa
abbbabbbabbbbbab
aaaaaaaaaaaaaaaaaaaaa
abbbb
baabbbbbbababbb
ccbaa
abbbab
babbaba
babbaabaabba
ba
aac
abbaaabbaabbbaabb
bbabbbababaaaaaabaaa
aaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
bba
bbbbaabaaba
ba
aaaa
accaabb
aaaaaaaaaaaaaaaaaaaaaaaaaaa
babaaabaaaaaaabaaa
bbaacaac
bbabbbbbbbbb
baabbbaaaaaabaaba
baabbcaabccc
abaaabb
abaabbbababbaaaaba
babbbaababaaabaaa
ca
babccba
abbbabbbab
cbccb
aaaaaaaaaaaaaaaaaaaaa
b
acbaaab
a
baa
bbaaabab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
ababbab
bbab
abbacab
bba
aaba
bbabbaabaabbaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbaaabbbbbbab
bbaaaa
abbabaaaaaaa
aaaaaa
bababbbaabbaaabbbaa
babbbbbac
aababbaababbabbbaa
aaaaabaa
aaaaaa
bbbaabbaaaaa
babb
aaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaa
abaabbc
bbbaaabbabbba
acaaabcabccb
b
abbccac
aaaaaa
acaaabcb
bcac
acaccacab
baaabbaaaba
aaaaaaaaaaaaa
aabbabab
cccbcbcc
ababa
aaaaaaaaaaaaaaaaaaaaaa
bbabaaaa
bbbb
cbcac
baba
aaaabbabaabaaabb
abbbbbaabbabba
baccaa
aca
cca
cca
aaaaaaaaaaaaaaa
aaaabaa
cccb
babaaab
aaaaa
a
caabc
cbacabaa
aaa
baabaaabbaaabaaaaba
aaabaaababaabbbaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbaaabbba
bbb
bbaaa
babaabbbabbaaa
bbaaababbbbabbbbbb
aaaababbbbbab
baababab
aaaaaaaaaaaaaa
aaaaaaa
ababbabbababbab
aaaaaa
aaaaaaaaaab
aababbbabaa
abaabbab
a
aaaaaaaaaaaaaaa
caabcba
aabbbab
aabaababaabbaabaab
aaaa
c
aaaaaaaaa
babaaaaababaaaaa
aabaabb
a
bbbaabacb
a
bbcbccacca
ac
aaaaaaaaaaaaaaaaaaaaaaa
bba
bb
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
baaababaaaabba
aaaaaaaaaaa
ac
baaaabbbabba
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaa
aaaaaaaaaaaa
cbbcbabbabab
ccc
aaabba
baaabbaaab
bbabcccccccc
abbaaabba
babaaabbaaabbbba
baabbbaaabba
aaabbabaaaaababaaaa
aaababbabbab
aaaaaaaaaaaaaaaaaaaaaa
caaccca
aabbbaaaabbababba
aabaaaabbbabbaaa
baaababbbaaabbaab
aaaaaaaaaaaa
aaaaaaaaaaaaaaaa
aacb
aaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaa
cbcbbbbbc
bcbbcaaacccc
acabbb
bccaacabcba
aaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaa
abaaaabbbaabbbbab
bbbbbbaabaababbabbbb
aabbbbaaabbb
aaaaaaaaaaaaaaaaaaaaaaaaaa
baabbbbbbaaaabbaab
bbbbbabaabb
aabbbbaabbbbaabbaaa
aba
abab
aaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaa
babbaaaa
ccbbb
aaaaaaaaaaaaaaaaaaaaaaaa
abaababaababbbbbaaba
baababaababbbbbbaa
aaaaaaaaaaa
aaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
abbababbaabbbb
b
bcc
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
bbbbabbaa
aaaaaaaaaaaa
abbb
bbbbabbb
abaabbbaaaaababbbab
bbabbbb
abcccc
ba
aaaabbabbbaabbab
baaaba
aaaaaaaaaaaaaaa
aa
aaaaaaaaaaa
aabbbabbbbbbbbbbbbb
aa
baacacb
bbbb
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbabb
bbab
acba
bbbbaaab
aabaabaabaaabb
c
ccbabacbbc
aaaaabbaaaaaabaa
aa
aaaaaaaaaaaaaaa
abbaabbbbaaababa
aaaaaaaaaaaaaaaaaa
ca
a
b
a
aaaaaaaaaaaaaaaaaaaaa
a
aaaaaaaaaaa
bbbaccbbcaba
aaaaaaaaaaaaaa
bccbabbbcbab
bacaabbcc
cac
cccaacabacc
a
aaaaaaaaa
aaaaaa
babaabaaabba
aaaaaaaaaaaaaaa
babbabaaababaabaabb
aabaabaabbaab
acbabbbbc
aaaaaaaaaaaaaaaaaaa
acaaaaaabacb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaa
aaabbaabbaabab
aaaaaaaaaaaaa
baccabbcca
aaabababa
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaa
babababbaaaaaaaba
ababa
aaabbabbabbbbaaa
aab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbabb
babcbbbbccca
cbc
bababababbaaaabaabaa
abba
b
aaaa
aaaaaaaaaa
aaaaaaa
aab
abaaabbaba
baaba
aaabbabaaababbabb
aaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
b
aabbaabaababaa
aaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaa
aaaaaa
abba
aaa
aaaaaaaaaaaaaaaaaaaaa
aaaaaaa
ba
bba
bbabbababbabb
aba
aaccacbcbcab
baabbaabbbaabbbaab
aaabbbabba
ababababababababb
c
bb
babbabbabaaaaaaa
aaaaaaaaaaaaaaaaaaa
abbabbaabbbaa
baabaccb
babaaa
b
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaa
abbbabaabaaabbab
aaaaaaaaaaaaaaaaaaaaaaaaaa
baabaababaabbbbbbb
babb
aabbaaaaababbababab
aaaaaaaaaaaaaaaaaaaaa
abaabbbbbaabb
babb
aaaaa
aa
aaaa
abbabaabababbabb
aaaaa
aa
aaaaaaaaaaaaaaaaa
aab
bbaaaaaaaaabab
acba
aaaaaaaa
abbaabbabbabababaa
aaaaaaaaaaaaa
aaabbbaa
aaaabab
aaaaaaaaaaaaaaaaa
ccabac
bbbbbbbbbbbabaab
aaaaaaaaaaaaaaaa
aaaaaaaaaaa
acccabcaabb
aaaaaaaaaaaaaa
ababbbbbbbbbbaaaa
baaab
a
aaaaaaaaaaaaaaaaaaa
bababb
aaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaa
babbbbbbaaa
aaaaaaa
aaaaabbbbabaaba
aaaaaaaaaaaaa
bbabbbaabbaaab
aaa
aab
aaaaaaaaaa
babbbaabaababbababbb
bbaaabbbabbbbaa
aaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaa
a
a
aaaaaa
abababba
aaaaaaaaaaaaaaaa
aaaaaaaa
aa
aaa
aaaaaaaaaaaaa
aaaabbaaa
aaaab
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaa
baaabbba
babab
baaabababbbabb
a
abbbbabab
baabaabab
aaaaaaaaa
cb
cccbcbcbbbc
aaaa
abbabbb
abbb
ababaaabcbb
a
bbbbababaab
bbaaabbbbaaabbbbbb
aaaaaaabababaaa
babbbababaabbabaa
cacb
aaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
abaabcaac
baccaabac
cbaabc
bbababbbabbbbbbbbba
bbaaababaaabbaab
bbaabbaaaba
baabbabbababba
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaa
babbaababb
cbb
aaaabaaaaaabbab
cc
aaaaaaaaa
babbabbbbbbbabba
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaa
bbabbbaa
aaa
bbbcacbc
aaaa
bcccabccca
bbababbababbab
aaaaaba
aa
aabababbaabb
bbbabbb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bb
a
aba
aaabbbaaba
bbaabbaaababaaabaaba
bbbbaabbbbbaaaaaa
cccbbbbaab
aaabbaaabbbb
ababbbaaabaaab
baabbabaaa
bbabaaabbbbbbbbbbbb
bbcabcc
aaaaacbab
baaab
baaaababbbbbabaabb
babbbbbabbabbbbabab
aa
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaa
aaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
bcc
a
aacbb
ababbaa
aabc
aaaaaaaaa
aaaaaa
aaaccbacbcb
ababbaabba
abbb
aaaaaaaaabbbaabbbaab
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
abababababaab
abcbcabcc
bbabaababaabb
bbaababaaaaa
aab
aaaaaaaaaaaaaaaaaaaaa
a
aaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
acaccaaabaa
bbababa
bacccba
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaa
aaaaaaaaaaaaaa
ababb
ababaababbbbb
caccabcaca
aaaaaaaaaaaaaaaaaaaa
aabbbabbbaaaa
ababbab
babbbababbbbabbbaba
baabbabbbbbabba
babaaabbbbbbaaaba
aaabbbba
cbcacccac
cac
babbbbbabbabbbbabab
abbbabbaaaab
ccabab
bbaabbaa
abaacaac
bbba
bbabaaaababababa
aaaaa
babbb
ab
babaccbcaaab
cbaccbc
aaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaa
cbccccc
ababbaabaab
ababbaabababbabbbbaa
baaabbbabbbb
aa
aababbababbabbababa
a
cbcac
a
bbabaaaa
bababbabaaababaa
bbaaaaaabbbbbbbbaa
cabaaccbc
ababbbabaabaaabbabaa
aaaaaaaaaa
aaaaaaaaaa
bbbabbbbabbbbabbbba
aabbbb
ababababababbaaaabaa
a
aabaaababaaabbbaa
aababbaabbabaaaaab
aaaaaaaaaaaaaaaaaaa
babababa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbbbbbbababaaababaab
abaaaaaabbbabbabbbbb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbbaabbbbabababbbaba
ccbc
c
baaabaabbbabbbba
ccb
aabbbba
bbbbbaa
ba
aaaaaaaaaaaaaaaaaa
a
babbcabbbaca
aabbbaaaaaabbbbbbb
babbbaaabbabaaa
aabaababbababaabaaa
abaaab
abbaabbbab
abbbbabaaaabba
acca
aa
baaabaaababba
baabbba
aaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
baabbbbabc
bbabbbaabb
a
aaaaaaabababaaaaa
cbacaacbab
cacbcaa
bbaaabaaababa
baabaaab
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaa
aaaaaaaaaaa
aaba
bbaaaba
aaaaaaaaaaaaaaa
aababbaabbaba
aaaaaaa
aaabbabaaabbabbbaaa
b
bbbbbbbbbbbb
aaaaaaa
bbaabbbbaaa
aaaaaaaaaaaaaaaaaaaaaaa
aaabbaabaabbbba
aaba
babbbbababbb
ababbabbabbbbabaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aababba
aa
bbbabbabbbbbabaa
b
baabaababbabbbbb
aa
bbbabaabbabaaaaaaaa
aaaaaaaa
aaaaaaaaaaaaaaaa
abbbbbbabbaabbbbaabb
aabaabbabaaaaaabb
bcc
aaaaaaaaaaaaaaaaaaaaaaaaa
baaababaabb
caaaaa
abbbabbaaabba
aaaaaaaaaa
aaccc
ab
ccb
abcbbcabcb
abbabbbabbabbbabbab
bcbaabbbcaac
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
baaabbabaaabbabbbaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
babbaaaababbbaaa
aaaaaa
a
c
babaabaaabaab
b
bbababba
baba
aabaa
aabaaababbb
abbbababb
acacacccaaa
abbabbbba
aaaaaaaaaaaaaaaaaaaaaaaaa
ccabbccbcbc
aaaaaaaabaab
babababab
baaaabaabbbaaabb
bcacb
ababbbbbab
abb
babaaa
aaaaaaaaaaaaaaaaa
aaaabbbaababaaa
babcbccb
baabbababbabbabb
baaaaabbabbbaabab
abaaaabbababaabbab
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
babbbbaaabbba
bbbbbb
ccaaabacccc
bbabbaabbba
aa
a
baaabbabaaaaaba
aababaabbaabaaba
bbaaba
bbbbaabbabbabab
aaaaaaaaaaaaaaa
ababcabbcacb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaa
acacacabba
aaababbabbabbababbb
bbbabbaaabbaabaab
aaaaaaaaaaa
abbaabbbabbbb
acbabbcccaba
baabbbbaaabababababa
baaabcaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
babbbbaab
baacaaaa
cbbba
abaabbababbbbbba
abc
aaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaa
baabbabaaabbaaab
bbabbabab
aaa
accb
aababaabbbaabbbbaaaa
baca
aababaaabbbbbab
aaaaaaa
baabbaa
aaaaaaa
cb
ca
aaaaaaaaaaaaaaaaaaaaaaaaa
cbaacb
caaaaaac
aaaaaaaaaaaaaaaaaa
bbbabaabbbbbaabbabb
aaaaaaaaaaaaa
aabaabaa
bbbabbbababbbbabbba
aab
aaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaa
aaaaaaa
abbbbbbaabaab
ccacbcacacab
bb
babaabba
aaaaaaaaaaaaaaaaaaaaa
abbaaab
aaaaaaaaaaaaaaaaaa
aabaababbba
aabcbcc
bbbaaabbbbbbab
aaa
abbbaaba
a
ab
baaaaaaaab
abcccabcaab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbaabbaa
babbbabbabaaab
aabb
abbbabbbababbbaa
bbbacbbac
bbaaabbbabbaab
aa
aaaaaaa
bbabaabaababaabbba
aaaaaaaaaaaaaaaaaaaaaaaa
bbaabaababbabbbbbbbb
aaabbbabbb
acbccaa
aaaa
aaaaaaaaaaaaaaaaa
acaa
bbbbbaaaabaababaa
bbbaa
cba
babbaabababbabbb
b
bbaabbaaababb
aabbacacabbc
aaaaaaaaaaaaaaaaa
babbbbbabbbaabaababb
abaabbaabaab
aaaabaaaaaaabbbaabbb
aaaaaaaaa
aaaaaaaaaaaaaaaa
abccab
bbab
cacbcca
baabbaaa
aaaaaaaaaaaaa
babaabbbabba
babbabaabaababaa
aaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aab
abbbbbbbbbbbbbaba
bbbbbbb
bbbbbbabbabbabaaaa
aaaaa
aaababaaabbbba
abcccaaabcaa
aaaababbbaaabbbabba
bbbaaa
abaababbabaabbaaabab
bbabbab
aaabb
abbabb
bbbabaabaaabbabaaaaa
aaaaaa
abaaa
ab
aaaaaaaaaaa
aabababa
caaccabb
bbbaaabaaabbbbabaabb
bbabba
abbabbababaab
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaa
babaaaab
abbaaabbbbaaabb
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaabbbbabaababba
aabccacaaab
abab
aa
aabbbbaabbbbaa
bbbabba
abaab
acaacca
bbbabacabac
b
aaaaaaaaa
aaaaaaaaaaaaaaaaaaa
abbabbbbbbbabbabbb
bca
aaaaaaaaaaa
abbbababb
abbaaabaaaaaabbba
aaaaaaaaaa
aa
acbaa
bbbbabaaaabababab
aaaaaaaaaaaaaaaaaaaaaaaaaa
a
aaaaaaaaaaaaaaaaaaaaaaaa
bababababaabbbbabb
bbaaba
acbabac
aaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
bbbaab
aaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
bb
aaab
cbbccaababbc
babb
a
bbcca
bbbbbbb
aaaaaaaaaaaa
aaabbabaaabbaa
aaaaaa
bbbbab
aaaaaaaaaaaaaaaaaaaaaaaa
aaabbabaaabbabbbaaab
aaaaaaaaaaaaaaa
aaba
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
cbaabbbcc
bbaa
baaab
abbabbbaabb
acabb
aaaaaaaaaaaaaaaaaaaaaa
abaaabb
aabbba
aababaa
babbbabb
baababaccbb
b
abbab
aabbaaabaaaaab
baaabababaaaabaaa
aaaaabbaaa
aaaaaaaaaaaaa
bbaa
b
aaaaaaaaaaaaaaa
baaab
aaaaaa
aaabaaab
b
babbbaaabbabbabab
a
aaa
aaacb
aabaababbbabaab
b
a
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbbababbb
baaaaa
bbbaababaaaaa
babbababbabaababb
baababbabbb
babbaaaa
aaa
aaaaaaaaaaaaa
aaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
bba
aaaaaaaaaaaaaaaa
abba
bbbaaabbaaaabbb
aaaaaaaaa
cccbbc
aaaaaaaaaaaaaaaaaa
aaaaaaaaaa
bbaabaababa
aaaaaaaa
bbabab
ba
abbbabaabaababba
b
bbbbbaaaa
babaabbb
baaaaa
bba
aaabababababaababa
ab
aaaab
b
cabacbccbabc
ab
aaaaaaaaaaaaaaaaa
abbb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aa
baaabbbaabaaababa
baccbacbc
aaaaaaaaaaaaa
cacc
abaa
bbabbabbababaabaa
aaaaaaaaaaaaaaaaaaaaa
bbbbaabaaaa
bbaaaabbaabbbbbb
aaaaaaaaaaaaaaaaaa
aaaabcabcabc
aa
aaabaabbabaaa
aaaabababbaabaaaba
bbbaaba
abbaabbbbaaab
bbcbbaabb
aaaaaaaaaaaa
aababbaaba
aababaaaabbaba
aaaaaaaaaaaaaa
abaabbabbbaa
babababaab
bbbbaaabbbbbbab
acbababbcb
ccaabb
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aa
aaababaaba
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aabbb
abbabbbbabaaaa
aaaaaaaaaaaaaaaaaaaaaaa
a
babbbabbbabbb
bcacbbcab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bb
bbbaaaaabaaa
acb
b
aabbbaababaaaa
bbb
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaa
babbaabaabbaaa
aaaaaaaaaaaaaaaaaaaaa
aa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bc
aabbbbababababaabbbb
aaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaa
abbabbbabbba
b
acbacaccacac
a
aaaaaaaaaaaaaaaaaaaaaaaaaa
aa
babbbcb
babaabbaaababaabab
aaaaaa
babaa
aabaaaaaaaaaababbba
a
abacc
bba
bbabaabbabab
cbaaca
aa
bbaaaaabbbbbbabababb
aaababbaababbabbb
b
aaaaaaaaaaaaaaaaaaa
bba
bababbbbabba
aaaaaaaaaaaaaaaaaaaaa
bbaab
baaaaabbbba
aba
baa
cccbabcac
abba
b
caaabaa
aababbaababbabb
baaabba
bcacca
bbab
a
aaaaaaaaaaaa
bbbaaabbabbba
aaaaaaaaaa
aaabaaaaabaabaabaaab
aaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aca
bbbbb
cc
bbb
abbabaaababbbaaabaab
baaabbabaa
aaaaaaaaaaaaaaaaaaa
bbaabcab
aaabbbab
aaaabbbbaba
baaabaabaabaaabbab
bbaababbaaababbbabaa
aaaaaaaaaaaaaaaaaaaaaaaaa
ab
bbbbabab
abaababaabbbaba
baaabbaaababababa
baaabababaabba
bbaabaabbabbbaaaaaa
abccbabaab
abaababb
babcbac
abbbababbbbabb
bcaabbca
ccaab
ba
abbbaaaaaab
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbbaababa
aaccabaac
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaabaaaaaaa
baaaca
abaababbab
ababbababb
aaaaaaaaaa
babc
aaaaaaaaaaaaaaaaaa
bbabbbbbbaabaa
bbbbaabbbbaabb
cbbbcccc
baabb
bcac
baabaabaaabbaaabaa
abaaaabbbba
bbbbabbbbbbabbabbab
baaab
aabbbaaabbab
bbabaababaabbbb
babbaababba
aaaa
bacaccbb
caaabbbcc
cbcbcabb
bbabbabbbbab
abbbabbaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
acccabac
aaaaaaaaaa
aaaaaaaa
abbabbbab
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaa
aaaaabbaaaaabbabbab
aaaaaaaaaaaaa
aababba
bcabcaac
a
aabbabb
cca
aaaaaaaaaaaaaaaaaa
abaaaaaaba
aababbabb
aaaaaaaaaaaaaa
abbabbbabbbab
aabb
bb
babbbbb
bbcbabbacaa
bcc
a
aaaaaaaaaaaaa
ccbbbaaa
aabaabaabbbaabbbaaba
aaaaaaaaaaaaaa
bbbaabbabbbaaaab
aaaaaaaaaaaaaaaaaaaaaa
abbbabba
aabbabbaba
abbbbaaaaabba
aaaaaaaaaaaaaaaaaaaaaaaaaaa
bb
aaa
aaaaaaaaaaaaaaaaa
cbbcabcaaaac
aaab
aaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
babaaaabbba
ccbcbab
aaba
abaaaaabbbaab
aaaaaaabbaabb
aabaaaabaaaabbaa
aaaaaaaaaaaaaaaaaaaaaaa
bbbbb
aa
baaabaaba
abbbabbaa
aaaaaaa
aaaaaaa
babbabaabbaaa
abbbbaab
abbbbbabaaa
ababbbb
aaaaaaaaaaaaaaaaaaaaaa
abababa
babbbbabbaa
a
bbaabaaaa
aabb
babbabababaaaa
bbaba
bbababbbabbba
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaabab
bbababbbaa
bbaa
baa
aababaabaabaa
a
bbabbabbbbbb
aaaaaaabaabbbaaabb
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
bbb
abaaaaaa
aabbbabbaabababab
bababaaab
a
aaaaaaaaaaaaaaaaaaaaaaaaa
bbbbbab
aaaaaaaaaaaaaaaaaaaaaaa
cababba
bb
aaaaaaaaaaaaaaaa
aaabbbbbbb
aaaaa
babbabb
b
aabaababab
baabaababbabbbbbb
baaa
aaaaaaaaaaaaa
cbccabbbbcc
aabb
aa
aaabb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bcabcaabc
cba
aaa
aaabbabaaababbb
baababababb
bababbbabb
aaaaaaaaaaaaaaaaaaa
c
aaaaaaaaaaaaaaaaaaaaaaaaaaa
bbababcacca
bbabbababbabbabaab
aaaaaaaaaaaaaaaaaaaaaaa
bbbbbab
aaaaaaaaaababbababab
ababbaabbabaaaaabb
bbaaaaaaa
cacaacabb
ba
abbbbbbabbabaa
aaaaaaaaaa
bcb
ababbbcbb
b
a
aaaaaaaaaaaaa
aababaabaabbabababaa
bca
aaa
bb
aaabbbbbbbb
babb
aaaaaaaaaaaa
aaaa
ababba
aaaaaaaaaaaa
aabbaab
aabbbabaabbaaaaaaa
aaaaaabbabaaababbabb
baabababaaaab
baabbbbbaabb
ac
cbaaa
bcb
ababaabbbab
aabbbab
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaa
aaaaaaaaaaaa
acaaabcab
ab
abbbbbaaaabb
baaaaabbabbbaabababa
aaaaaaaaaaaa
bab
aaaaaaaaaaaaaaaaaa
caa
bbbb
baababaaabbbbbbaaa
aaaaaaaaaaaaaaaaaa
aabaababaabbbaaa
abaabbbbbbababb
a
babbbbaaaaaaaaabbbba
aaa
a
ccacb
aaaaaaaaa
abbabaabaa
abbb
aaaaa
aaaaaaaa
bab
abaaaaabbbaabab
abbbaaabba
bbbbabcacbcb
aaaa
b
aaaaaaaaa
bbbbaaa
bbbabbaaabbaabaab
aaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
ab
bacb
aabbaaabbaaabbbab
aaaaaaaaaaaaa
aaabbaaabbaa
baaabbaaabb
aaaaaaaaa
bababaaaabbba
babaab
aaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
aaaabbabb
baaabbaabaababaabab
aaaaaaaa
baaaaabbab
aaaaaa
cbac
abaaaabbbabbaaab
aabbaaabbba
aaaaaaaaaaaaaaaaaaaa
abbbbabaabbab
aaaaaaabbaaabba
cbccc
ba
aaaaaaaaaaaaaaaaaaaa
a
aaaaaaaaaaaaa
baabccccaaaa
bbaaaababbab
baaaaaabbbbbbbba
bacc
babbbbabaaaabbababaa
babbaa
aaaaaaa
cccab
baab
aaabaaabaababbbaba
baaaabb
ababaaabba
aab
a
aaaaaaaaaaaaaaaaaaaaaaaaaaa
baababbabbaabbba
aaabbabaaaa
babbbba
baaaaaaabbababaaab
aa
caccc
bbbababbbabba
bbaacaaccabb
aaabbabaaabbbabab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaa
aaab
aabaabbbabbb
bbbbbbbb
baabbabbbaaaabaab
accbcaccbbcc
aabaabbab
aba
bbabbbaabbabbb
aabba
bbbbaababaaaabbaa
acba
aaaaaaaaaaaaa
bab
aaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaa
bbbbbbbbaaaababbb
baabaaabaabbabab
bbbbababbbabba
aaaaaaaaaaaaaaaa
abbaababbaaababbbab
bcaccacacbbc
aaaaaaaaaaaaaaaa
a
aaaaaaaaa
aaaaaa
ababbabaabab
aaaabbabbabbb
ccaaab
aaab
ababbbaaaba
abbbabbbbbba
abbbbbababababababa
aaaaaaaaaaaaa
ccacbacbaac
bb
aaaaaaaaaaaaaaaa
aaaaaaa
bababca
ababbbbabb
bbbccbbaa
aaaaaaaaaa
a
aaaaaaaaaaaaaaaaaaaaa
cbababbabac
baa
aabaaababaaab
aabaaba
aa
baabaaba
aaaa
bbaababbaabb
aabb
abaaaaaabbbabbaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
bbccc
abaabbabb
ccbaaccc
a
aaaaaaaaaaaaaaaaaaaaa
a
bbbabbaaba
abcbcc
a
bbabaababa
abbbaaabaaabbb
b
abababaababaaabab
bbbbbbbbbaaa
aaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
baababaabb
abbbbaaabbbbbbaba
aabbaaabbbabbabbbba
cbbbacacbaab
babbaaaaaaaaaaa
bbaabbbbbbaaaaaab
aaaaaaaaaaaaaaaaa
c
baaabbbbbbabaabbaba
bb
aaaaaaaaaaaaaaaaa
accbabaaa
babbaaabaa
bbbabbabbbbb
aacbaaba
aa
ba
ccbacba
b
aaaaaaaaaaaaaaaaa
ababababbaaaabaaba
aaaaaaaaaaaa
aaaaaaa
b
cbccbaabab
aaabb
bbabaababbaaba
aaaababbabbabbab
aaaaaaaaaaaaa
babbbbbabb
aaaaaaaaaaaaaaaaaa
bababababa
caaabbbca
aab
aaaaaaaa
ababbbbbba
ababababb
aaaaaaaaaaaaaaa
bbaabbbbbbaaaaaabbb
aaaaaaaaa
bccccc
bbababbbabbaaaaba
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
a
caacbabbabab
bba
aaaa
bc
ccacbba
aaaaaaaa
bbaabbaab
ca
aa
bbbabaabbaba
bbbbbabbabbaaaba
baaabb
aaaaaa
bbbabaabab
accbb
a
bc
baabb
aaaaaaaaaaaaaaaaaaaaaaa
babbaabaab
aabbbabababaaba
ccbcbccccb
bbaaabbc
bbbbabbaaaabbaab
aaabaaab
abbba
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaa
babbabaaba
babaaaabbaaaaaa
aaaabbabaabaa
baaababbbabaaa
babbbabaaaaabbabbba
baabb
aaaabaa
ababaaababbbaaabbaa
bbababbbbabbbababb
cbabbbcbbc
bbbbb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaa
a
bbbaabbbbbaaaaaaaaab
ababaabaa
ba
a
aabaaabbaba
a
cabcccabbbca
baaaaaaaabb
bbabaaababa
baababbabbabbababaab
abbccacc
bbabaaabbbbbbabbab
aab
aaaaaaaaaaaaa
abbb
cacabbccacb
babbbaabababab
aaaaaaaaaaaaaaaaaaaaa
bbbbaaaabbaabbaab
aaabbbabbbbaaba
aa
bbaabaabaababa
aaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaa
babbabbb
aaaaaaaaa
bbcca
baabbbbaaabababa
aaaa
aaaaaaaaaaaaaaaaaaaa
a
abaabbbbbbab
babbb
aaaaaaaa
ab
aaaa
babbbabbabb
cca
acac
bbbaaaabab
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
bbababaaabbaba
aaaaaaaaaaaaaaaaaaaaaaaaa
ca
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
b
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaa
aaaaaaaaaaaaa
baabbbb
abaaaaaaaaabb
bbbacabaa
aabbbabbaaaaaa
babbbabbbbbbbbbaa
cbccbacbaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
cccbbccacb
aabbaababaaba
baaaaabaaabbbababb
bbaaaa
bbbabababbbabaabaaab
b
babbbabaaaabbb
acaac
cbbbaaabb
cbcabab
aaabaabbbababaaaaba
bbaa
aaaabbabbb
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaababab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbbaabbbaabbba
aabbbbbaabbabbab
abbaaabaaababaa
babaaabaaab
ababbaaaaabaaaa
abbbabaaaab
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaa
babaabaaabbabbb
baabaababaa
aaaaa
a
aaaaaaaaaaaaaaaaaaaaaa
babbaababbb
aa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaa
aaabbbbb
cbbacbbbbac
abbaabc
acbcc
bbbabaababbabb
aaaaaaaaaaaaaaaaaaaaaa
aaabaaabaab
babbaabaab
aaaaaaaaaaaaaaaaaaaaaaa
aabaabbababbabbabbba
bababbbbbabba
ababbbbabbbabab
bbbabababbbbababbb
bababbaaaabaabaabbaa
ababb
bacb
aaaaaaaaaaaaa
abaaacccccab
ababcabcaac
aaaa
aaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaa
bbababbbabbba
aaaa
aaaaaaaaaaaaaaaaaaaa
ababbaabaa
babaacabbab
aababbabb
aaaaaa
a
bbbabaabab
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
baaababaabaabba
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
babaaababbb
aba
bbbaaaabbab
aab
aaababbbabb
aaaaaaaaa
acbcaaac
abbaaaabbab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaa
abbbbaba
cababaaabacb
abaabbab
babbabbabbababa
bacaa
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaa
aaaaaa
bbbabaababbaaaba
aaaaaaaaaaaaaa
babbbabaabaaabbabaa
cbabccccccb
bbaba
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbabb
aaaaaaaaaaaaaaaaaa
bbbba
aaaaaaaaaaaaaaaa
caa
aabbbab
cb
aaaaaaaaaaaaaaaaaaaaa
aaababbbaab
bbabbaabb
baabbabaaabbaaab
baaaaaab
aababbababab
ba
aaababbaababbaaab
abbbaabbabbbbbbb
cababccab
bbbbbbaaababbbb
babcbcabaac
bbaaabaaabbbba
c
babbbababaabbabaaabb
abbbbbabba
babaaaabbababaabbaba
aaaaaaaaa
babbababbababbabbb
aabbbbbaaaaaaa
aaaaa
caacaba
aaaaaaaaaaaaaaaaaaa
aaaabbba
baaab
abaababaaab
abbcc
abaabababba
aaa
cbbaaabbbcbb
aaaaaa
abbabaabbaaaba
aaaaaaaaaaaaaaaaaaaaa
bbcaabccca
aabbba
aaaaaaaaaaaaaaaa
b
aa
aab
cabcbcacbca
cabbbabbac
ac
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aa
babaaa
bb
acbac
abbbbab
bbbbababbbaabb
c
ccb
b
a
aaaaaaaaaaaaaaaaaaaaaaaaa
abaabbbb
aaabaaabbbbbaba
bbac
b
bbbaaaaaabbbbbba
aaa
cbcbbba
aaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
baabbabbab
acbabaacb
abbabaaabb
ba
aaaaabaaaaa
aabaaaaaaaabbbaaaab
bb
aaabbbaababba
babaabbabaaabb
aaaaaaaaaa
abbaaababababa
abaaabbbbbba
aaaaaaaaaaaaaaaaaaa
abbaabbbbab
bbabababbbbaaabbbaa
aaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
abaabbabaaab
bbabbbaaab
aaaaa
aaaaaaaaaaaaaaaaa
aabab
aaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
abaabbabaaabbb
aabaaabbabbbbabbabaa
aaaaaaaaaaa
aaaaaaaaaaaaaa
aaaaaaaaaaaa
aaabbab
aaaaaaaaaaaaaaaaaaaa
babbaababaababbaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
baabbbaacc
cacabcbcaaca
aabaabbababbbb
cabbccbcb
aaaaaaa
baaabbbabababaab
aaaabbbbbbabab
aaaaaaaaaaaaaaaaaaa
aabbbaaaa
aaaaaa
bababbaaaaaaaa
aaabbaaabaa
bbbbaabbbab
bbbbb
baccb
aaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
abbbbaab
abbab
aaaaaaaaaaaaaaaaaaaaa
cbac
aaaaaaaaaaaaaaaaaaa
babaabbbbbaba
aaabaabbba
aaaaaaaaaaaaaaaaaaaaa
cbbacb
bbbabaabb
bbaa
bcba
babaabaabbabab
abaabbbaabbbaa
aaaaaaaaaaaaaaaaaaaaa
babbb
bbabbbab
baaabbbbbaaaab
abaabaabaabb
a
cbacbbbcaaab
abbaacccaaa
ababa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
babbababbababbbabb
aaaba
aaaaaaaaaaaaa
baaaaab
bab
aaaaaaaaaaaaaaaaaa
babaaabaabab
baaabbbabab
bbbababaabbab
aaaaabababb
bababbbbaabbb
ba
aaaa
bbbbbbbbbbaba
cbbcc
b
aaaaaaaaaaaaaaa
babb
aaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
a
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
abcbcccc
aaaaaabbbabb
abaa
a
aaaaaaaaaaaaaaaa
aaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbbbbbabaab
babbabbababbaababaaa
a
baaaab
bacabbba
bbccaaab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bababaabab
cccacb
aaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
cabcbbbbb
aaabbaabbababaaabbab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
cccb
aaaaaaaababa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaabbaa
aabba
bbbababbabaaababaaba
bbb
aaabbabb
aaaaaaaa
bb
bbbbaaabb
aaaaaaaaaaaaaaaaaaaaaaaa
baabbaaaba
baabbbbbababbabaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aababaabbbaaaaa
aaaaaaaa
aaaaaaaaaaaaaaaaaaaa
abcccaaabac
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaa
a
bbabbababbabb
bbba
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaa
cabcccbcbb
abba
abaaa
bbbabaabbabababbbba
bbabababbbba
abbababb
aabaabaabbaabbbaabb
a
bbbbbabbabbbbab
aaaaaaaaaaa
bba
baaabaab
ababbabbabbaabaabab
bbaaaaaaaaaaabab
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
ccbcbbcbb
cacacac
baaabbbabbbbb
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
b
aababbbbbaaabaaab
bbbaababbaab
aaaaaaaaaaaaaaaaaaaaaaa
aaaab
babbaaaa
aaaaaaaaaaaaaa
baaabaaaabaaa
a
bbbbbbabbbaaabbaaa
aaaaaaaaaaaaaaaaaaa
bbbaabbaaabbbaaa
aa
abbabbbbab
abbbabbbabbbb
aa
aaaaaaaaaaaaaaa
abbaaaaabbabba
abbab
bbaaaaba
aaaaaaaaaaaa
aaaaaaaaaaa
aaabaabbababbbbb
bbbbabbbbbbabbabba
aaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
a
acaaaabacbcb
aaa
aababaababbabbabbbba
babaabbaba
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbababbabab
bbbabababbbabaab
bacabcbbca
abbbabbba
aaaaaaaaaaaaaaaaaaaaa
aaaaaa
aaaaaaaa
aaabababbb
aab
aaa
bccacbcaccaa
ba
aaababaababbab
bbbbaacbbccb
abcbabbbbb
bbbaabbbbababaab
aac
aaaaaa
cbaaccaccb
aa
aabbbaaaaaba
bbbbaaaabbab
bbabbbabbbabbb
cbc
aaaaaaaaaaaaaaaaaaaa
baaababaabbbbbaa
acc
aaabaabbbababbaaaaba
bababbbaabbbbab
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaa
ababbba
aaaaaaaaaaa
a
bbabbababbabbabaaba
aaaaaaaaaaaaaaaaa
b
baaabaab
bbbaab
aaaaaaa
aabcab
bbaabbbbabababbb
aaaaa
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
abababaaba
babababca
abbaaaababbabba
abaa
bbb
ccbb
ccbcacbcabca
babaaababbbaaaaa
bbbbabbbaa
aaaaaaaaa
aaa
c
aaaaaaaaaaaaaaaaaaa
bbabababbbaaaaaaab
abababababababb
aaaaaaaaaaaaaaaa
bca
aaaaaaaaaaaaaaaaaaaaaaa
b
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaa
aa
babcbcca
bcb
bbbaabbab
baacbcaa
cbaab
aaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
bbab
aaabcbb
cc
aabbbab
aaaaaaaaa
bbaabaaabbaabb
aabbbaaaaaabaab
caacbab
bbaaaaaaabbbabaaaabb
caa
a
aababbabababbaa
aaaa
ba
aaaaaaaaaaaaaa
ccbccaaa
aabbbaaaaaaabb
b
ababbaabaabb
aaabbbbabaabbbabba
bb
aaaaaaaaaaaaaaaaaaaaa
babaabaacc
aaaaaaaaaaaaa
babaab
bbcabb
bbbbbbbbbbbbbaabbaa
ababababaababa
aaaaaaaaaaaaaaaaa
bbbaabbaaaaa
c
ab
b
acccbc
ababaabbaba
ababbabbabbbbabaaaab
aaaaaaabababba
bbaabbaabab
aababaaaabbaaaaaa
abbbabbbbbbbbab
aabaa
cacbaa
aaaaaaaaaaaaaaaaaaa
bba
bbababbbaabbba
abbabababbaaa
aaaaaaaaaaaa
cabaaabbbbca
a
baaaa
cccaa
b
ccbbabbc
aaaaaaaaaaaaaa
bbb
aaba
bbbaabbbbaaaaaa
bbabbbababbbbabbba
aaaaaaaaa
bbbbbbbba
aaaaaaaaaaaaaaaaaaaaaaa
aabbbaabbbaabbbaaaaa
abbbaaaabaabbabba
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaabba
abaaaabaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
ababaaabbbbb
abaaabb
aaba
a
aaccbacbca
aabbaaababbabba
babaabbbaaba
aaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaa
ccbccbaccbc
babbababba
b
bbababa
aaaaaaaaa
cacacbcab
abbbbbbabaabbabaaab
bbbbabbbaba
baaabbbbaa
aaaaaaaaaaaaaa
baa
baabbababab
aaaabbaaaabbbaa
a
a
bbababbbaab
aaaaaaaaaaaa
abbaabb
aaaaaaaaaaaa
ababaaaabaaaaaa
ba
aaaaaaaaaaaaaaaaa
bbbbbbabaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaa
babbbbbb
ccbbcaab
aaaabbab
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbac
aaaaaaaaaaaaaaaaaaaaaaaaa
ababbb
bbbbb
bbbbbc
aaaa
bcaaccaa
abbbabbbb
aa
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaa
ababbaa
aaaaaaaaaaaa
aa
ababaaba
baabaabaabaa
bbaaaabaaaba
aaabba
aaaaaaaaaaaaaaaaaaa
ca
aaaaaaaaaaaaaaaaaaaaaaa
bbab
aabbbbaabbbbaabb
acb
aaaaaaaaaaaa
bbabbaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaa
abbbaa
aabaabbb
bcabbbcbaaac
baabaabbbbabbabb
bbabcacccabb
baabbbbabab
aaaaa
bb
a
bbbabbbabaaaaabbbbaa
aaaaaaaaa
bbabba
aaaaaaaaaaaaaaaaaaaa
aabbabbbbbbbabba
aabbbaabbaaaaabb
aababaababbbbba
aaabaabbbabb
aaaaaaaaaaaaaa
bbab
baabbaaababbab
aaaaaaaaaaaaa
aaaaab
aababaab
aaaaaaaa
bbbabbbaaabbaaab
aaaaaaaa
abbbbaabbaaaabab
babbbbbabbb
aaaaaaaaaaaaaaaaaaaaaaa
abbcb
aaaaaaaaa
aaaaaaabba
aaaaaaaa
acbbbca
b
bbaaabbaabbbbaaab
aaaaaaaaaaaaaaaaaaaa
bbaaab
abb
ab
babbabaaabbaaabb
babbaabababba
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaa
aaa
abba
abbababbbabbb
ababbbabbbabaaaa
ccab
a
aaaaaaaaaaaaaaaaaaaaaaaa
ababaabaaabbabbbab
aaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
ababbbbbabbbbb
abbbbb
bccabcab
aaaaaaaaaaaaaaaaaaaaaaaaaa
cbc
babbaaaabaabbbaaabb
bbccccbaabb
ccbca
abaabaaabaabba
aaaaaaaaaaaa
cabaacbaacba
aaaaaaaaaaa
b
abababababbababbab
babbaabaaabaab
aaaaaaaaaaaaaaaaaaaaaaaaaaa
abbaaabbbabbaabba
aaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
aabaabbbaabbbaab
baabbabbababbab
bacbcaaac
aaaaa
acbabcbbcab
babaab
b
baaaaabbaabbaa
baabaababaaba
bcaa
a
aaaaaaaaaaaaaaaaaaa
aaaaaaaaaa
ac
aaaaaaaaaaaaaaaaaaaaaaa
a
babb
c
bba
acb
aabbbaabc
abaaaaaaaaaa
bbabababaa
abba
aababaababaababbb
aaaaaaaaaaaaaaaaaa
aaabbabaa
cbcabaab
aaaaaaa
aaaaaaaaaaaa
bbbbbaabbabbababbabb
aaaa
aaaaaaa
cccabccbca
aaaaaaaa
bababbaabbbbbbbaaab
bc
aaaaaaaaaaaaaaaaaaaaaa
aacbbbccacc
baa
bbabbbbabbbbaaaaaaaa
aaaaabb
bbabbbababaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
ababcbcabbc
aabbbaabbbb
bbcb
aaaaaaaaaaaaaaaaaaaaaaaa
acbaaacc
aaaaa
bbabbaaaabbbaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbbab
babbababaab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
babbbbaabababb
aaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
abaa
caa
babaabbbaaaaa
c
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
abaaaaaa
caabbcccaac
caccbcacbb
aaaaaaaaaaaaaaaaa
aba
aaab
aaaaaaa
bbaaaabbaabba
baaaba
bacab
aaaaaaaaaaaa
abba
abbbababbaababbbbba
aaaaaaaaaaaaaaaaaaaaaaaaaaa
babab
aaaaaaaaaaaaaaaaa
abbcaaaba
abbabaaaaaabbbbbaab
baababbabbbaabb
cbbcac
babbab
aabb
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaabbaaaabbba
aaaaaaa
bbbababbaab
aaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
ababbaba
aabaabaaabbabaaab
bababbaabbbbb
bbbabbab
aaa
aaabbabaaababbabbb
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaabba
abaabbaaababaababb
aa
aaaaaaaaaaaaaaaaaaaaaa
caacaaca
aababaaaabb
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaa
bababbbab
bbbaabaaa
bb
bab
baccbabc
abbaaabbbaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
cc
abaaabaaaabaaaabaa
abbbbbab
aaaaaaaaaa
aabbabbabbbbaaaaaaaa
abbaabababab
aaa
aaaaaaaaaaaaaaaaaaa
bbbbbbbaaababbbb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbabbaaabaaaa
aaaaaaaa
baaababbaaaaabaaaab
abaabbbbbababbabaaab
aaaaaaaaaaaa
aaaaaaaaaaaa
aaaaaaaa
aaaba
abbaabaa
babbbababb
aaa
aaaaaaaaaaa
acbcabac
abaabbabababaabab
bbbbaaaabbaabbaabb
aaaaaaa
bbbaaaaa
cbaaaacac
aaaaaaaaaaaaaaaaa
cbacacbaabbc
aaaaaaaaaaaaaaaa
abababbaaaabaaba
aa
aaaaaaaaaaaa
abbababaaab
a
abbbbbaabbabbababba
bbaa
abbbaaaaababababab
babababababbaaa
bbbbab
aaaaaaaaaaaaa
cbcbbbb
abbabbaaabaaaaaab
accabaccb
acbbccaaacca
baaabbaab
ccaccca
ba
abba
bbabaa
babbabbaaabaaaa
baaababababaabaaa
aaaaaa
bbbbbaaaabbaab
aaabaaaaaabbbabba
abbaabaabaab
acbbbbaabbca
ac
c
baababaaaaaaabb
babbbba
bbabbababbb
abaaab
aaaaaaaaaaaaaaaaa
bbbbbaabbbbbaaaaa
baaa
bccbcacbabac
aaaaaaaaaaaaaaaaaaaaaaaaaa
aabbaaaababba
aaaaaaaaaaaaaaaaaaaa
accccbccc
aaaaaaaaaa
abbabbba
baaaca
aaabbaaabbbbbaaaa
a
bbaabbbbaabba
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaaa
acabb
bababa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaa
aab
bba
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaa
bbabaa
abbaa
abbbabaaaaabbbbaaa
abbabb
aaaaaa
baaaaaabb
a
aaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
ba
aabbbbbbb
aaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
bcabcbcb
bbababababaabbbba
aba
a
bbbaaabaab
aabbbbbbaaaaba
abacaaaa
aaaaaaaaaaaaaaaaaaaaaa
baaaabbaabbaabab
bbbb
aaaaaaaaaaaaaaaa
bbaaabbaaababababaab
abbbbabaab
abaaa
aaabb
aaaabaaaaaaaababa
acbbca
a
aabba
b
cbab
aabaa
ababaabbbbbaabbabb
babaab
abaaaabaaaabbaa
cba
aaaaaaaaaaaaaaaaaaaa
abab
abbababbabbab
cabcca
ca
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
b
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaa
ccb
aaaababaaaaabaaabaa
aaacabcabca
aaaaaaaaaaaaaa
abaaaabaaaaaaa
baaaaaabbaa
babaaababaabab
abbbabbb
bbaabbbaababaaabbb
aa
aaa
b
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bababbabbbbaaaaabba
accbcccb
c
ca
bbaab
aaaaaaa
aaaabbaaabaaabaab
bbaaabbabb
abbaaa
aaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
accac
aaaaaaaaaaaaaaaaaaaaaaaaaa
aabbaaaabbba
aaaaaaaaaaaaaaaaaaaa
a
aaaaaaaaaaaaaaaaaaaaaaaa
babaabbbba
cccbbacc
abaaaabaaaa
aa
a
aaaaaaaaaaaaaaaaaaaaaaaaa
b
aaaaaaaaaaaaaaaaaaaaaaaa
bbabbbabaababbabb
aaaaaaaaaaaaaaaaaaa
aaaaaa
aaaaaabbababaaabbb
c
baaabbabbbababaab
ab
aaaaaaaaaaaaaaa
aaaaaaaa
baabbaaaaabba
ccabaabb
aaaaabbb
aaa
aab
aaaaaaaaaaaaaaaaa
bcacaaccaa
aaaaaaa
aaaaaaa
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
aaaaaaa
bacacac
abcaa
bacbcacbacaa
baababbaaababbbabaa
cacc
aaaaaaaaaaaaaaa
bbabbbbbbaaba
bcbccac
bb
aaaaaaaaaaaaaaa
baa
aaaaabbabbbaba
b
bbbaaaaababbb
aabbabbabab
aaaaaaaaaaaaaaaaaaa
a
aaaaa
aab
aaaaaaaaaaaaaaaaaa
ababababbababbabab
bbbbbbba
aaaaaaaaaaaaa
ab
bbabaa
abbabbbbabba
aaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaa
bbcaacaabac
aaaaaaaaaaa
bbaabaabb
babaaa
aaaabbabaaaaa
caaa
caacc
babbabbb
acbbba
aaaaaaaa
cabc
aaab
abbabaabbaaabab
bbababbabbbbaabbb
aaaaa
aaaacabba
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaabab
babaaa
baabbabbababbabbabaa
aabbaaa
aaaaaaaaaaaaaaaaaaaaa
bbabaabaababaabbba
b
aaaaaaaaaaaaaaaaaaaaaaaa
bbaab
ababaaabbbbbbabbab
cbaabccacacb
aaaaaaa
bcab
aaaaaaaaaaaaaaaaa
baabaa
aaabbabaca
ab
b
ababbcabab
aaaaaaaaaaaaaaaaaaaaaaaaaaa
baabbabaaaaabbb
aaaaaaaaaaaaaa
aabb
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
aaaaaaaa
babaaaab
aaaaaaaaaaaaaaaaaaaaaaaa
accacac
baaaba
aabbaa
aabaabbaabbbaabbbaa
baaabb
ba
a
bbaaabababababaa
abb
aaaaaaaaaaaaa
aaaaaaaa
bbcbbb
bbbbcaca
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
aababbaab
bbbababa
abcbbcc
bababbbab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaababbabaababaa
aaaabbbaababaaba
abbc
aabaababaaabaa
abababaababaab
aaaaaaaaaaaaaa
abaababababbabb
bbaaaabaabbabaaab
aaa
babaaaaababaaaaab
babaaabba
aaaaaaaaaaa
aabbabbbbaba
bbbaab
abbbaabba
aac
acaaaabbb
aaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaa
bbababbbabbbabaaaaa
abbababaa
aaa
babbbaabbabbbaa
aaabbccccbcb
abbbaaaabbaba
babaa
aaaaababaaabbbba
bbabbaa
bbacc
aaaa
aaabaabababbbab
bbbaaaabaabba
babbabb
aaaaaaaaaaaaa
babaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaa
babbaabb
bbaabbabbbbbbbabbabb
aaaaaaaaaaaaaaaaaa
aabbabaaabbbababab
babbbbababbabbb
bb
aaaaabbabb
bbababbbaabb
baaabbbbaaabbb
aaaaaaabababba
aa
baababbabaa
aaaaaaaaaaaaaa
aabbaaabbbaa
aaaaaaa
aaaaaaaaaaaaaaaaa
cbcbaaaba
aaaaaabbbbabaababb
a
aaaaaaaaa
aba
babbabaabaabab
babaaaabbab
bbabaaabba
abacba
babbbabbbabbbab
aaaaaaaaaaaaaaa
a
aaaba
aaa
bbbabbbabbbbbbaaba
aa
abbbb
bbbaabbbababaabb
aaaaaaaaaaaaaaaaaaaaaaaaa
abbabbabbaaaabaaaaaa
a
aaaaaaaaa
aabbbaabbbaabbb
aaaaaaaaaababbba
abbaaba
abaaaaaabbabbbaabba
bbaabbabbabababaaaa
bbaa
aaaaaaaaaaaaaaaaaaaaaa
bbbbb
baabaaaa
bbbabccbbbca
babbabaaaaaaaaaa
babbaababaaa
bbbacabbabba
bababbbaabbaaab
aaaaaaaaaaaaaaaaaaaaaaa
baaaca
abbababbbaaaba
aaaaaaaaaaaaaaaaaaaa
aa
aaaaab
bbab
aaaaaaaaaaa
caccbbbacaab
bcbaacbca
aaaaaaaaaaaaaa
aba
abaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
bbacbab
bbbcbbaaac
b
cabb
bbbaaabaaababbbaaa
abaabbbbbbbbbabaaa
aabaab
abc
a
b
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aababbabba
cab
aaaaaaaaaaaaaaaaa
babbbbbabbab
aa
aaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aabaa
aaaaaabbbbbba
aaaaaaabababaaaaabba
aaaaaa
cab
aaaaaaaaaaaaaaaaaaa
cabccc
b
abbcacba
aaaaaaaaaaaaaaa
aababbbabbba
a
bbabbabaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
aabbbabba
baababaa
aaabbababaabbababa
aaaabbaa
a
aa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
babbaaabbaaba
babbbb
abaabbbababababab
bbaaaaabbaaabaaab
caac
baa
abac
aaaaaaaa
aaaaaa
aabbbabab
aaaaaaaaaaaaaaa
bbbabaabbab
acbbcabab
baabab
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaa
baaabaa
abbbaabbaabaabbbba
baaabababaabbabbaba
abaaaabaabbbaaa
ccaccbabba
aaaaaaaaaaaaa
aababbb
bbaaabbabbbabbbab
ababaabab
abaababbbbbbaab
baabba
aaaaabb
caa
aaaaaaaaaaaaaaaaaaaaaaa
abbbabbbabbbb
babbbabbaaaabaabb
bacabbbba
a
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aa
ac
abbaaaaaaabbaba
abaaabbbabab
aabbbbabaabbbabbaa
aaaaaaaaaa
aab
baaababaabaabb
aaaaaaaaa
abbaababbabbbaabb
aabbbab
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbbaabbbbabab
aaabaababbaaabaaba
bb
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaa
acbcabbbb
abcabcabc
aaaaaaaaaaaaaaa
abcaaacac
ababab
bbabbaabbaabbab
bbba
bcabb
bbaba
baba
aaaaaaaaaaaaaaa
aaaaa
aaaaaaaaaaaaaaaaa
aaaaaaaaaaaa
aaaababaababaababbbb
b
bbabaababbabbaabbb
baaabaaaabaaaabba
bbb
bcaa
cbb
aaaaaaaaaaaaaaaaaaaa
abbaaabbbbbaaaabbaab
aabbaabbbbaaababab
bbbaababbaabbabaaa
babbabbbabbbaabaa
baabaababaabbbaaaaa
aaa
bbbabbbababba
babaaba
aabbabbbaaab
aaaaaaaaaaaaaaaaaaaaaaa
aabbabbbababaa
bacbccaccbca
bbaaaba
baccacaccc
aabbbbbbbb
cca
bbabab
a
aaaaaaaaaaaaa
bbaaaba
babbababbbaaabaaabab
aaaaaaaaaaaaaaaaaaa
caccacbabb
a
aaaaaaaaaaaaaaaaaaa
ab
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aa
bbaacbaabacc
bbbabababaabaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
bbaabbbaabb
b
cbccacb
b
aa
aaaaaaaaaaaaaaaaaaaaaaaa
babb
baba
aaaaaaaaaaaaaa
abbaabbbbbbba
baaabbabb
bbbaacaabab
baabbbaaaaa
bbbbbbbbbbbbbb
bbbabba
ababaabbbbbaab
aaaab
bbaaabaaabbbbaba
aabbb
bb
aaaaaaaaaaaaaaaaaaaaaaa
aaabaaabbbbbabababa
bbbbaaaaabbaaa
bababbabbabaa
baaaaabaaabaaab
aaaaaaaaaaaaaaaaaaaaaa
bababaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bccccbabcab
bababbbabbbbbbbbb
aaaaaaaaaaaaaaaaaaaaaaaaaaa
baaabbbbb
abbb
ba
bababab
cb
bba
babbabbb
abbaabaabbbbabab
bbaaaaaabaaa
aaaaaaaaaaaaaaa
aaaaba
bbbaabaababba
bbbbaabababbbbabaab
abcbbc
aaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaa
bbbbbaaabaaa
bbc
accbabcbbcc
bbabbbaabbabbb
aaaaaaaa
abbababaaa
baaacbbabbbc
ababababaaaaaa
aaaaaaa
aaababaababba
cacbbbcb
bbbbababaababbaaabab
aaaaaaaaaa
baabbbabbbbbbbb
babab
abaaaaaabbaaabbaa
b
aaaaaaaaaaaaaaaaaaaaaaaa
bcbcbabaabc
bbaabbbaa
bbababb
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaa
babbcc
aaaaaaaaaaaaaaa
aaaa
bcbbaca
aaa
aaa
abbbbaaabbbaaa
aaaaaaabba
aaaaaabbb
b
bbbbaa
aaaaaaaaaaaaaaaaaaaaaaaa
aaaababbaaa
cac
babaabbbbababa
aaaaaaaaaaaaaaaaaaaaaaaa
bacabcaac
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
cb
aaaaabaa
bab
aaaaaaaaaaaaaa
acaaabacb
bbaabbaaa
aaba
bbbababa
aabbababaaabbabaaab
acacbc
aabbbaababaaabbbbbab
abaabaaabbbbba
bbababaabba
baabaaabaa
baa
aaaaaaaaaaaaaaaaaaaaaa
aaa
cccb
b
baaaababb
babababaa
babaaa
bba
baaccca
bbbaaaabaabbabbaa
aa
b
aaaccab
aaaaaaaaaaaa
aaaaaaaaaaa
abcbbaa
abaabbaaab
aaabaaaabaaaabaa
abaabaab
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaa
bb
aaaababbababbabb
cbbbb
aaaaaaaaaaaaaaa
ababaabbababa
abbaa
ababbabbbba
aaaaaaaaa
bbbbb
aaabbaabaabab
aaa
aaaaaaaaaaaaaaaaaaaaaaa
abaabaabc
bbbba
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbbbaaabbb
abbbaaabaaabbbbabaab
bbbaabaaaabbbabbaa
abbabaaabba
abaabbabaaab
cacbaacaaab
bbabbabbbbabaa
aababaaaa
aaaaaaaa
cccacaacab
cbacccc
abbb
aaaaaaaaaaaaa
aaaaaaaaaaa
aabbbbbbaaab
abaccac
accacccab
aaaaaaa
aaaaaaaaa
aaaaaaaaaaaaaaaaa
baabaabaaab
aaabbaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aabbaabbbaabbbaab
bcabbcbb
bcaaa
abaaaaaaaaa
aabaab
abbbabaaabaab
aaa
a
ba
aaaaaaaaaaaaaaaaaaaaaaaa
bbbaaababababab
abaababaabbbbbababb
bbaab
cabaccba
a
a
babaaaabbbaaabba
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
ababbaababaaaabba
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaa
abaab
bbaacbbcacbb
aaaaaaaaabb
aaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
ababaabbaa
aaaaa
abbbabbaaaa
aababbabbaa
abbb
aaaaaaaaaaaaaaaaaaaaaaaaaa
bbabab
aaaaaaaaaaaaaaaaaaaaa
b
abaabbabba
aacacaa
bab
cbcbb
aaaa
aaaaa
aaaaaaaa
ccccbaab
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
bbab
aaaaaaaaaaaaaaaaaaaaaaa
abbaaaaa
aaaaaaaa
aaaaaaaaaaaaaaaaa
aababba
bbbbbabababababababa
aabbbabba
cbcacbcccbbb
aaaaaaaaaaaaaaaaaaaaa
bbbaabaabaabaa
bcabacbaacc
babbababbabbabaabaab
bbbbbbbaaa
bbaaaaaabaabaababa
bababaabbabaaabb
aaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aa
bab
aaaaaaaaaaaaaaaaaaaa
aaaabbabbb
aba
bbbbb
aabababababaaba
bb
abbabbabbbaabbaaab
aaaabbaabbaabbaaa
caccaacacac
aaaaaaaaaaa
aabbaba
ab
caaaaacaaa
bbaaabb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbaaabaaaabaa
a
ccbccbacaa
bbbaaabbaaababab
aaaaaaaaaaaaaaaaaaaaa
baabb
cbcabbbccc
aaacc
aaaaaabbbaaaabbababb
bcccca
aabbbc
ababaababbabbabbbba
bbabaaabbaaaaaaa
aaabbaaabbbaaaaa
bbaabaabaaba
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
cbabcaaabc
baabbabababbbbabb
bbbbbbbbb
bbaababaabaabaa
bbabacbabaa
abaabaaa
cabaacabcb
aaacab
abbabbbaabbaaababba
ababbaababbb
ca
ccabacbc
aaaaaaaaaaaaaaaaa
accaaacc
aaaaaaaaaaaaaaaaaaa
aa
aaabba
baaababbababbababba
aaaaaaaaaaaaaa
baaabb
cbabb
aaaaaaaaaaaaaaaaaaaaaa
abbabbbaababa
cba
baacbaaab
abaaababaaaabba
bca
abbaa
aab
aaaabbabbab
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaa
aabbb
bbbaaabaaababbb
c
abaabaaabbbaba
abbaccca
bb
aaa
aaaaaaaaaaaaaaaaaaaaaa
ababaabbbabab
aaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
bbb
accaacbcca
aab
aaaaaaaaaaaaaaa
abbbaaaabbababbaab
abbbaaabbbabbb
bbabc
bbbababaaaaaa
aa
bbbaabaaaaaabbba
aaababbabbbababaa
aaaaaaaaaaaaa
bccc
abbaaabaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aabbbaabbbaaaaaa
bbaababbabb
abbbaabbaabaabbbba
aaaabbabbaaaaba
abaabaabbabababaa
aaaa
babb
aaaaaaaaa
bbabbbbbbba
bacca
caabcbca
bbbbbbbbb
aabbbbbbbaaababbb
bbabbabbababb
abbaaabaa
aaaaaaaaaaaaaaaaaaaaaaa
acaccca
aaa
cabaab
baaaaaabbaaaaababba
baaaabaabbabbaaa
aaaababbbabbb
baabbbaaba
ababaabbbb
a
aaabaaab
aaaaaaaaaaaaaaaaaaaaaaaa
ccbababbba
bba
aaaaaaaaaaaaaa
abaab
aaaaaaaaaaaaaaaaaaaaaaaaaa
bbbaabbab
aaabbb
a
aaaaaaaaaa
bbbaabbabbaaaabbabb
cba
aaaaaaaaaaaaaa
aabb
aaaaaaaaa
abcabccaccac
abababbaabbaabaa
aaaaaaaaaaa
baaabababaaaaba
```

```expected hidden
0
41193
6
2
650383
28720
120032
1
588667
0
65640
589067
114792
1
589467
3
3
589744
13
2
17
1
0
43
114792
5675
2
589939
2
589467
114792
765175
765175
589939
765175
4
589267
588667
589067
8526
7
114792
594136
25
650383
0
0
18
120032
589017
49111
3
3
589317
0
65640
589117
9088
765175
27
5
46
9798
589517
149
0
2
63
5
650383
765175
15
0
0
4
594136
589017
1
765175
589417
0
3
9839
589417
0
21
30939
2
0
0
609190
0
589367
2
2
2
20778
5
0
589828
650383
609190
3
12139
0
588967
588667
30
589678
0
609190
0
3
0
65
589467
1
588767
8526
12
0
588917
588867
589744
0
12812
114792
14
588767
73599
34
0
0
0
36
589939
3
41193
1
2
15751
120
3
588917
1
588817
1
114792
0
0
589744
1
9088
589067
2
1739
2
588817
589569
80
0
589623
1
589467
3
1
0
0
589067
8
114792
588917
0
594136
589217
0
6
2
149
12
5790
589117
13
0
49151
1
3
589744
1
8573
589117
15054
589517
0
650383
589367
765175
588717
20431
650383
110
3
3
588867
20470
0
0
589267
589678
589367
589267
1
44878
5061
43
2
2
588867
1
588867
0
4
33
1
3
650383
5
0
70881
3
589167
6
26139
589217
1
2
588917
114792
41193
0
0
589517
589467
0
9
589623
588867
4
589267
589167
0
15054
0
14450
765175
2273
234825
1
3
588867
589367
4
0
30814
0
67
0
589417
1
589623
1
589828
24
0
588967
0
1
588867
1
9088
9825
589317
2
49151
8968
63
0
73599
15751
765175
588967
11
44878
3
0
0
2
589939
4
73599
15
5
765175
3
5965
2
2
3
589467
588717
65640
589317
1
588767
73599
594136
609190
42949
589744
234825
2
73599
609190
2
765175
588667
589517
28736
2
2
4
765175
28736
0
2
588817
3
588667
0
0
0
589744
588667
0
589017
588717
589828
14450
0
0
114792
22
2
589367
1
0
0
0
1
589569
589569
3
1
4
10
4
650383
589017
609190
589167
0
588917
44862
2
765175
0
2
11950
588717
3
3
0
0
589467
589367
5
0
0
589267
4048
588817
0
71
0
114792
14
20762
0
0
65640
1
0
589744
234825
0
589678
589367
0
1
0
0
589417
1
1
37
0
589517
0
589017
588667
17
0
15751
29
765175
65640
0
1
25
589678
765175
0
589267
0
2
0
650383
65640
609190
588717
2
42
0
0
589167
2
41193
7
0
46
114792
2
12
588967
588717
650383
8
765175
7481
588667
32739
0
1929
589217
588967
0
589744
765175
29
2
2
0
765175
590088
38
588817
588817
114792
26
28
1
589267
589678
2
589517
589167
2
1
589267
589267
0
0
1
3
3
589117
9
1
609190
2
11006
6
0
120032
3
15054
0
0
70881
0
3
15054
4
0
0
8
589623
588967
0
588967
765175
589517
0
3
3
589517
589367
0
1
589117
589067
589623
588667
13
0
120032
589828
594136
589623
114792
589067
6
5082
594136
5
589267
594136
589267
7408
41193
234825
29
0
234825
1
2
73599
114792
589569
20
120032
28736
0
588667
3
650383
234825
51
2
26
588967
589167
0
0
0
0
588617
1
17
110
7394
765175
4
589017
114792
9798
2
1
1
0
84
1929
0
1
0
588917
0
58
589569
2
7496
0
588967
589117
0
588917
589467
589417
588717
0
33400
589367
6923
590088
0
114792
0
0
0
43
3
1731
765175
589167
0
8461
0
4
588817
2
589517
234825
1
588767
765175
0
3
588867
7
114792
22
16
2
53
0
1913
589569
31
588817
2
0
114792
12812
589067
609190
588817
589517
0
2
3835
0
589417
1
3
234825
650383
20575
0
589117
589067
1
114792
588717
589317
0
73599
588717
0
1
0
589467
589317
589067
589417
589939
5715
46
589217
2358
588867
2
2
12825
0
18
0
0
0
0
588917
4
589744
589067
0
765175
0
15054
3
2
120032
3
1
0
589017
8145
0
589467
588967
7
650383
6969
12812
0
1
588767
1
589167
589828
588767
589167
3
1
50
5894
9
55130
11887
650383
588667
0
3
7
3
588767
16
65640
589117
129
594136
3919
0
588917
588667
589417
588917
41193
594136
589417
125
3
1
65640
1
3
5965
3
3
650383
589267
0
9
1
7438
1
588817
2
589167
609190
3
589067
22
0
589167
3835
650383
2
1
9
609190
22
0
4048
2
17
23
5837
3
589623
0
588917
1
588817
0
1
1
3
15054
1
588667
589569
594136
589067
594136
589367
0
114792
5730
594136
588967
2
8
589367
588867
3
588667
0
0
589067
1
589623
1
49151
0
589417
0
588867
5701
650383
588917
2
589217
66
3
7
589217
1
114792
5
0
589744
0
49151
1
120032
2
0
765175
588617
1
588917
589678
589569
114792
0
1
3
0
114792
2
11
1
588667
84
609190
13
589569
1
0
63
594136
3820
2
18
589467
15751
588867
1
67
3
589569
1
589623
0
589367
3
589939
3
589317
15751
589367
0
589939
3
589678
0
589267
0
0
2
3832
0
588667
0
1
588817
234825
33
0
765175
589317
589417
590088
5965
4
0
0
589744
589317
589317
1
0
11689
2
1
589067
589623
3
7
588817
650383
0
5790
4
65
120032
589217
589939
589517
2
22
1
2
11950
609190
2
3
589217
0
0
1
28736
41193
0
589067
609190
0
1
3
15054
589267
765175
4
7406
589517
2
589317
589517
0
2
44878
8
588967
589939
0
1
15
0
589117
0
4
650383
6
589467
5
16
0
234825
765175
9894
0
42949
5
234825
73599
588967
17
3
590088
2
3
4
2
44862
3
4
15751
0
26139
49151
234825
20588
6913
2
1929
589267
2
114792
589117
2
13
589317
21
234825
650383
1
11
5
0
21
0
17
0
0
589517
589939
42949
589517
73599
650383
609190
61
588667
20470
49151
0
26139
0
589317
589744
589623
5
32
1
589167
589939
68
5104
0
5104
2
589623
1
49151
3
1
3
0
0
0
589267
0
1
111
589467
589467
1
234825
3
0
0
0
1
3
0
9881
37
589569
3
589067
0
594136
0
589217
1
0
0
5965
0
589067
3
65640
3
2
0
589678
765175
588767
0
765175
11950
589678
0
15
589678
0
3
12015
20
22
589517
1
0
1
589017
0
1
0
3
588667
0
590088
20762
650383
1
589678
0
589517
650383
1
0
589067
589267
0
41193
589167
0
2
589317
589267
2
590088
4
32739
9088
0
11950
588667
61
588717
0
70881
588817
2
3
0
588767
12825
589367
588667
5
0
609190
1
3
765175
28720
1
30836
4
0
1
4
0
65
20470
589517
15054
61
2
589367
57
2
3
17
589569
0
0
2
589569
3
588617
0
589623
1
589939
29
7
16
49151
589017
8
589828
589117
589017
609190
3
589067
14
589467
0
589217
589367
0
590088
9804
2
7603
588967
594136
0
63
5790
589017
589417
589367
0
609190
0
5
0
765175
650383
11944
37
0
0
589467
609190
0
0
8526
588867
0
0
1
5894
0
3
0
588667
4
2
2299
2
10
589067
10
650383
589367
589367
588667
589623
12
3
588717
589167
8
1
589828
2
0
5668
0
0
2
0
0
0
588617
49151
5072
0
589517
13
0
106
588717
0
2
589744
1
3
588667
0
589828
0
594136
0
41193
5
0
5169
2
3
650383
9
594136
0
7
588767
0
609190
765175
44862
0
5
20
650383
589828
589317
0
0
0
589569
589517
0
0
589678
609190
588617
118
3
3
589117
588667
588717
609190
2
114792
588917
1
2
8148
5855
590088
1
1
1
589267
2358
0
68
2
0
2
0
6
0
589828
0
3
3
44878
1929
590088
650383
650383
588967
3
588867
114792
0
589117
3
589939
0
0
0
1
41193
3
589067
2
589939
8
234825
589067
0
2
0
1
0
12122
0
1
114792
588767
589017
589517
1
765175
42949
589744
0
8
589067
73599
0
15054
0
0
114792
9
234825
589623
120032
20762
1
2
9857
589678
0
20431
589017
650383
588817
28720
67
62
44862
3
588967
12012
1
588867
8034
589828
589569
1
765175
589623
3
0
234825
589517
129
0
588667
15054
0
0
589367
589569
588617
589417
234825
114792
0
3
589267
588967
1795
650383
0
588867
0
1
20762
0
13
13
1
1
0
588817
234825
590088
0
609190
49236
0
1
120032
588767
0
6913
0
2
650383
23
589828
589067
765175
765175
15
588667
0
10
588967
14465
114792
0
609190
1
1
765175
49111
3
1
41193
234825
588767
589678
14
0
588717
589317
589267
5
3
2
1
589623
589267
114792
589467
0
44878
2
0
0
15054
650383
48833
589217
44878
589017
29
588767
589217
70881
1
5
588617
3
20
765175
589623
0
589467
589517
589939
3
588917
0
765175
765175
26
234825
2
589117
4
765175
589623
3
12707
5855
34
9
589167
589367
29
588967
49151
2237
0
589939
589939
1
2
588917
6
3
588667
38
589623
589678
609190
5
0
0
589017
589367
12
11006
588667
589167
0
15
3
3
234825
589167
0
3
120032
2
3
1
2
589017
65640
59
2
589317
44862
589744
588717
2
589217
588667
0
765175
1
11877
1
589267
0
6
589117
0
2
1929
589317
589417
7388
594136
120032
588917
1
3
0
589467
0
5730
589217
11006
3
0
2
589828
589217
62
6
588617
3
3
2
0
2
0
3
589417
588767
588617
0
1
70881
0
114792
588767
765175
12
588967
12
589744
5
589828
1
589417
589367
0
589467
49151
0
49151
0
589517
0
588917
39
2
0
589569
589367
5894
32
0
3
33400
0
38
588767
54
0
3
1
10
1
0
11006
0
1
0
0
23
589117
7434
1
0
28
6
3
234825
0
0
3
4
2
588867
15751
2
589117
0
589217
589744
589417
589569
589367
3
589939
2
0
2
1
25
0
14
9
0
0
589367
9825
234825
588667
0
650383
5756
588717
14
588967
0
0
2
609190
0
9
1
2
2
0
0
34
0
2
2
25
114792
0
589317
3
0
3
4
0
765175
589067
7411
0
234825
1
11890
589744
2
594136
0
65
0
0
588717
49151
0
1795
765175
589517
2
114792
1
589744
1
589067
5894
2
0
2358
11944
2
114792
0
0
2
589017
588867
49151
8
114792
594136
0
588767
0
0
7
2
0
63
1
1
0
0
2252
0
589067
234825
0
765175
41193
31
588617
11950
28736
0
49151
20762
1
588667
3
130
7
589939
1
0
2
24
589939
2
28720
589167
589117
0
1
0
234825
0
589939
0
0
0
6
589467
37
0
32739
589017
30
55130
0
44878
1
3
0
0
0
0
589367
3857
0
67
590088
765175
0
0
609190
1
0
588717
7
70881
5965
3
0
2
28
589417
589828
1
589939
54
5
32
765175
589367
0
58
2
594136
0
589678
1
42
765175
0
765175
0
0
588967
49151
120032
589067
588717
1
589569
0
3
588617
589744
589517
0
0
5855
5724
0
5733
3
3
1
4
589017
0
2
3
2
589517
589317
0
589017
588817
589517
0
0
0
0
589517
589117
1
3
3
588817
2
4
3
65640
44862
589367
588717
589317
29
0
588917
1
3
589569
594136
588817
2
234825
0
588767
589678
588817
589167
5
589517
15751
5701
1
5730
0
114792
1
5169
589367
650383
589569
2
650383
0
55130
588717
16597
28736
0
19
2
0
0
1
650383
589367
3
589217
0
765175
234825
765175
589067
765175
589569
0
589417
0
0
0
0
765175
589678
589939
5
589367
3
1
0
589167
0
588617
589217
2
589467
0
18
588867
589678
1
32739
2
41193
588617
16597
0
0
2
33400
234825
594136
589623
589828
41193
9
11674
1
589367
588867
234825
5
589744
588667
589067
589744
589939
33400
609190
589067
589828
114792
49151
3
65640
0
1
11
8
0
120032
2
589167
2
0
134
234825
588967
588667
589569
2
588817
2
28720
1
589067
4
28720
590088
650383
594136
2
590088
650383
589267
41193
0
0
589744
2
589467
32
62
589267
0
3
589317
589569
0
589417
1
11006
765175
589167
12009
589623
588967
4
589828
1
589467
3
609190
41193
589623
2
2
589017
589467
765175
765175
589939
33
589317
589744
650383
609190
589467
25
4048
588817
589467
25
42949
1
765175
16
29
589678
0
0
594136
63
15751
0
765175
6
3
0
2
0
589828
588667
0
0
0
2
1
5
3
588767
589678
6
0
2
0
589678
3
588867
589267
589417
31
609190
0
594136
0
11877
66
650383
3
7971
588667
120032
765175
65640
13
1
1
0
4
6
14
1
0
0
11006
1
2
650383
588967
589117
589167
589467
589367
588767
0
765175
0
62
0
589678
589939
0
5
15751
1
588817
589167
8
0
1
6
41193
589067
765175
589167
588667
0
74
0
588817
589678
589417
12122
5
0
589117
1
11950
2
1
0
25
0
0
2
4
0
6888
0
15751
2
590088
8145
114792
0
0
589517
589017
0
2
2
3
650383
0
765175
0
765175
30
3
0
0
2
589623
589623
5667
110
1
765175
1
3
589167
30831
588617
1
2
588667
1
0
0
2
0
50
59
114792
589217
765175
0
0
2
1
5171
11
3
0
650383
1
7434
589569
588917
588767
0
11
765175
0
0
0
1
25
589067
589744
589569
20762
61
589367
4
589828
2
234825
48891
589828
5
588967
1
20762
2
3
588617
68
650383
1
234825
3
650383
2
589744
589317
1
0
0
588867
2
0
3
589623
0
114792
0
0
1
0
588617
2
588617
2
589939
765175
0
3
234825
11911
44878
18849
3
15
0
20
588867
0
7
30808
2
0
12
49151
134
589267
6
0
1
1
2
588917
589167
588867
588917
1
49111
0
7
650383
765175
2
2
91
3
589367
0
588617
609190
0
3
3
589569
3
0
3
0
588717
9
0
0
3
0
589017
589367
2
22
609190
0
1
0
1
589828
6913
589828
0
0
588867
0
0
589217
2
589467
9809
2
41193
589267
588767
589417
589828
2
0
120032
35
589067
5782
589217
5
0
3
609190
26
765175
114792
11
0
588667
6888
1
20431
2
0
1
650383
589828
3
588917
3
7
0
594136
589267
0
1
7603
0
2
234825
3
0
589267
1
3
1
589678
589317
0
28736
0
30
589467
3
3
589569
588767
41193
2
49039
1
590088
1
0
1
122
2
8520
5966
8573
2
589939
9089
114792
589569
34
0
3
8563
2
589317
588967
25
3
588867
1
0
44862
650383
3
53
11689
0
0
234825
589678
589167
2
0
589569
15
2
589623
650383
0
2
588817
765175
588917
1
91
0
589517
589067
7481
594136
588867
120032
15054
0
28720
765175
0
49039
589517
3
589939
5790
588917
2
589367
20762
588617
0
20415
11006
8
0
589017
63
7496
1746
2265
0
234825
20588
0
1
16
589467
20415
234825
589367
11006
589939
5079
234825
2
765175
609190
0
2
234825
765175
588717
15
149
5
1
6
29
609190
589467
589517
588867
49151
589317
33400
1
589678
0
589217
589623
10
589744
12024
114792
0
234825
22
29
149
49151
3
114792
4048
234825
0
114792
589267
15751
588667
650383
1
0
589467
0
20778
1
589067
3
2
589217
0
650383
2
2
45
3
0
589517
9
3
589417
3
17
3
0
0
588767
650383
15
588617
7606
3
588967
765175
2236
0
588617
120032
1
0
234825
6
70881
588917
588767
589517
2
589067
650383
588617
0
1
589517
589067
589467
3
234825
0
765175
588817
650383
0
3
589939
1929
0
765175
0
49151
2
0
650383
1
2
234825
589167
49151
1
589067
14450
3
65640
41193
0
33400
234825
0
2
5786
0
28736
765175
589517
1
589623
0
589467
588767
0
49236
0
70881
1
12
589167
0
30
4
0
1
588867
114792
37
2
2
0
2
0
38
0
5
0
0
114792
5
588717
13
0
588667
5
0
14
11889
589623
0
589217
2
5
0
14465
0
1
1
1
11006
2
1
3
594136
0
0
0
6
20
588767
588917
0
589623
589744
14
589117
589017
2
589467
68
0
765175
47
0
589217
4
22
589417
2
20431
120032
65
0
0
765175
589467
0
0
589417
1
589017
29
10
3
588767
120032
609190
589267
0
15054
589623
589167
5
0
20762
4
9
2
588967
49236
650383
17
20
589828
589828
2
22
2
54
589017
30865
2
765175
6
20431
2
12139
4
588617
31
13
20415
41193
3
765175
2
1
589067
588767
70881
53
1
13
765175
588867
66
588967
0
120032
589317
9
590088
8526
234825
9
3
15054
589467
0
20431
650383
5966
588667
0
0
609190
1
4
15
589167
0
588767
0
3
588967
66
2
3
46
0
114792
2
589623
0
0
234825
765175
589467
2
0
609190
120032
9
28720
589517
594136
12012
589517
6919
1
1
1
4
0
0
0
3
58
589067
589517
589517
0
114792
0
1
589517
73599
589217
0
55130
0
589217
3
2
765175
0
609190
765175
0
589678
5
15751
590088
589744
73599
4
17
0
594136
234825
589678
57
3
589417
588817
114792
0
1
589467
5715
5718
589678
1
1795
589167
589267
11
3
589744
6
589939
0
3
5
589117
5
1
0
114792
589117
765175
589467
0
6
0
0
3
105
589828
0
26139
2
46
6
41193
765175
588767
2
3
5719
2
650383
0
2
0
1
588667
589317
15054
3
48996
1
0
14
65640
3
12825
1
0
589467
73599
589517
589017
2
3
2
589317
1
0
589317
765175
589678
589939
2
2
0
15054
8
2
0
589467
0
120032
589317
589828
0
8
0
589623
765175
589067
0
41193
1
9852
650383
9825
594136
4
20431
0
588667
589167
0
10
0
765175
589067
765175
4
0
765175
5
3
234825
2
10
589623
588717
16
3
1
0
5
1
589267
0
2
120032
589267
0
7
3
0
650383
114792
0
234825
589267
2
589517
589828
234825
0
5966
1
4
589467
9
589217
30791
0
41193
589744
9
21
589367
1
589678
0
2
589117
588617
588767
765175
0
49151
594136
0
0
589744
6870
0
650383
6
3
5837
589939
5
0
765175
0
14465
588967
4
3
0
0
0
5079
9857
589067
588967
589678
7
1
1
2
1
14465
3857
2
3
0
49236
588667
589467
765175
0
20
114792
765175
3
765175
0
7
6
0
0
1
41193
589467
15751
0
1
589067
0
2
650383
0
589167
589467
36
589678
0
3
594136
589117
765175
2
8145
589744
114792
594136
3
0
0
6
588717
589067
3
588867
0
588817
588767
234825
588667
589367
589467
61
0
0
2
2
0
588667
0
5
1
130
1
234825
2
0
0
0
1
20415
7
588967
7
588667
7379
3
1
2
1
3
588917
589569
3
15
590088
765175
589017
3
650383
588617
589317
24
0
0
0
2
589017
8
4
588967
1
3
3
2
1
12122
0
589467
0
0
594136
589467
588767
589939
4
594136
589117
6
0
22
589939
765175
5
588717
588667
3
588617
7
65640
5
41193
3
589678
0
1
588617
609190
31
0
32
3
0
589067
589417
589939
1
589417
2
0
12139
588667
8573
589217
5894
589317
0
58
0
589067
1
14
2
27
3
114792
1
2
0
0
0
4
0
2
7
2
589678
3
3
590088
0
589167
37
11006
5
0
2
609190
0
589939
2
589067
0
7496
589317
234825
650383
41193
0
0
0
588617
650383
134
120032
0
5724
2
0
0
234825
765175
588867
24
0
0
234825
1
609190
0
589267
589267
6
0
15
114792
2
0
120032
3
4
589623
2
3
589167
2
1
589367
588767
6
7
590088
589267
1913
589939
588817
2
2
589569
589417
589517
61
589117
1
588717
0
0
3
0
589828
3
2
589167
15
589939
2
9
4
49236
0
590088
588917
589067
22
20588
589067
0
589167
3
9
589067
0
20
20415
0
2
1
589067
8145
2273
0
3
765175
0
0
32739
588617
1
9088
589467
38
73599
589217
1
4
4
6
2
114792
594136
8
0
234825
589367
28720
589417
588667
765175
588967
588817
0
4
20778
765175
589317
594136
588717
2
1
765175
3899
0
0
588667
9
0
589367
589167
0
3
588667
0
12
588717
20
12825
3
70881
26
589744
120032
8
588917
11
3
588667
4
589744
589117
0
588867
589017
765175
3
15751
588767
594136
0
33400
9089
2
4
11922
1
765175
2
589569
49151
29
0
2
588917
588867
0
0
1
588767
588767
234825
2
4
588967
4048
29
589417
3
765175
3
589167
1
650383
11
3
650383
589367
3
20588
30
589517
589569
3
1
589417
588667
765175
0
609190
3
13
589067
589417
588717
11877
1
0
2254
589067
589939
589744
3
41193
609190
0
114792
5
0
0
2
0
589939
0
650383
1
1
2234
0
589117
1
0
1
1
588717
589317
56
589569
765175
3
589267
234825
29
7481
589828
0
1
590088
589117
588967
588867
13
0
3
20778
70881
0
0
1
12
589678
609190
0
589167
0
8
589317
0
588967
234825
588967
589017
650383
0
0
8
0
0
589828
588767
28736
0
0
58
589678
1
4
0
1
0
765175
3
594136
114792
589417
0
1
234825
1
3
120032
589067
0
589467
1795
0
2
3
589267
2
0
114792
234825
0
7
3
4
7
1
1
18849
0
589167
49151
1
3
589517
0
765175
4048
0
234825
0
589417
70881
20762
1
2
589678
34
588967
1
3
588817
69
2
588617
588667
2
63
20762
765175
0
2
3
589517
589117
0
11890
234825
74
589678
0
2
5
6
589417
41193
4
3
765175
765175
4
589517
6923
589517
1
114792
589267
9
588767
589417
38
0
28
589117
588617
0
588867
110
49236
0
594136
0
16
650383
588817
594136
62
589517
650383
1710
9782
0
5855
589167
0
588967
28736
3
0
589517
2
588817
589017
7499
20
0
1
0
5
590088
120032
765175
3
589678
8563
589117
2
0
2
3
589417
28736
2
589467
149
1711
589744
3
589744
3
5
588967
0
589678
24
589744
0
234825
3
589117
5835
49151
114792
1
2
589117
589467
609190
33400
6
4
0
765175
588917
3
589623
588817
1
125
0
588817
0
1
0
0
3
589517
0
589569
234825
1
3
588767
0
589367
588817
1
3
0
590088
0
1795
234825
0
4
0
765175
589167
589623
0
588967
765175
28720
0
49151
0
0
27
7
33400
1
589217
19
0
589828
589517
3
594136
589828
0
589744
0
0
589017
0
41193
2
83
2
588817
0
5
0
588917
0
590088
2
588667
8148
4
588667
1
589167
589417
589267
20778
0
4
0
588617
589067
53
0
0
589267
65640
15054
589828
0
5169
0
589517
33400
2
588767
42949
589267
0
0
2
0
20470
20431
588867
2
589828
4
589017
589167
11909
1
1
28
609190
1
588817
5855
3
650383
589017
0
7
588767
589417
19
8
120032
73599
0
3
588917
0
1
29
589623
2
2
609190
589167
0
588617
4
589744
1
3
589517
589517
589744
9088
20
9
609190
589569
0
2
0
589828
43
0
589267
0
589317
2
650383
589517
8
765175
3
20415
0
2
5790
589467
0
3
0
0
20
0
114792
33400
115
3
2
589939
2
2
1
0
0
0
2
5719
9
5171
589267
1
15054
0
588817
4
589117
0
589623
31
0
0
765175
3
588917
589939
0
30939
588717
588917
589744
41193
49151
588767
589317
588917
589117
115
12812
3
8573
589939
15
765175
589678
589067
114792
18
589828
588817
0
2
65640
765175
5
1
0
589017
2
55130
589317
2
10
9089
5966
0
0
765175
12825
234825
0
18849
1
1795
2
0
589117
44862
6
0
0
588867
588817
589267
234825
589317
589317
589017
589317
0
1
0
589417
3
2
3
2270
1
650383
609190
234825
588667
3
0
0
0
14450
589828
3
6
5843
589744
588767
0
588817
4
589117
765175
588917
3
0
3815
650383
765175
588867
234825
588917
2
589167
589939
3
0
2
114792
589367
589744
0
0
43
609190
41193
589267
0
589828
589828
589067
589267
589828
0
0
0
2
0
589367
2
0
120032
589367
41193
1
234825
1
10
589167
765175
590088
41193
589217
2
43
589467
114792
115
3
589217
589067
589744
0
589569
8
134
1
0
0
36
0
589744
0
15054
2
1
590088
0
589067
588767
589678
588717
42
134
3
5788
589067
3
234825
588917
14450
1
0
589828
0
589267
9881
0
114792
234825
0
588767
2
589417
20431
588717
589167
589744
25
588917
0
5169
12707
1
5837
114792
765175
3
49151
589467
589744
0
0
588617
589067
16
40
0
19
588667
1
1
0
2
2
589417
1
1
609190
1
20
589569
2
7481
16
0
0
589569
588717
589117
3
21
609190
1
0
3
1929
1
43
0
594136
4
4
8526
589467
14
589117
28
2
589217
3
1
120032
8
4
3
4
650383
2
589417
3
589828
589267
0
1
765175
589678
65640
3
7
14
0
2233
589367
765175
9088
609190
2
650383
5894
1
588867
1
765175
589678
7378
2
46
0
2
20415
589017
49236
16
0
3
3
0
2
588967
0
4
589117
650383
149
28736
589569
0
0
589417
65640
3918
588767
0
0
234825
0
2
2
9894
0
765175
234825
588717
14
0
589267
4
650383
589417
588767
18849
3
0
589939
0
589167
0
234825
0
589367
2
765175
13
588617
588917
18
1711
2
41
765175
650383
588717
4
5784
1
3
0
41193
0
589744
589939
14
589367
9
0
1793
588817
589517
5111
2
0
1
0
589467
45
1
1690
2
6970
83
0
588967
3
2
0
765175
588667
650383
0
1
4
3
589623
41193
3
589678
2
58
588717
3
1
120032
588767
589939
0
0
589367
0
30925
3
15751
0
12139
44878
589367
590088
589267
589517
1
234825
2
2
70881
0
0
589117
0
3
3
1
3
609190
3
1731
2
588967
3
0
61
0
16
0
12024
765175
589467
61
3
589167
0
765175
589167
114792
588967
588617
650383
0
3
588717
588817
7385
234825
0
234825
650383
588917
28720
44878
589417
0
15
0
6
48851
53
2
4048
3
7606
120032
588967
0
3
3
1
589017
31
588667
0
2
588767
13
15751
114792
30871
0
49151
36
1
1
589367
3919
5
1
0
589217
589367
2
0
0
3
589744
13
0
3
589828
6
0
2
589623
2
42949
1
234825
588917
0
7392
11950
588767
594136
0
589367
594136
0
609190
609190
1
24
33
234825
104
588917
1
0
1
588917
0
588667
0
24
73599
589417
0
18
20762
40
3
0
1
1
9
11
41193
589017
609190
0
234825
18
23
134
49151
0
3
650383
234825
0
589517
589569
0
9
3809
9811
589317
589417
120032
1
0
589367
2
12812
4
589678
49236
4
609190
588967
0
5894
588617
588667
4
3
3
9
6
0
4
19
589744
0
0
15751
589467
589569
1
0
0
589828
589678
589267
6
5794
588767
2
0
0
27
9894
2
609190
765175
114792
588917
3
3
14450
0
765175
765175
1
588667
1
589067
589117
11689
0
29
589267
588717
588917
8
590088
6
6
15751
588817
12024
589067
234825
5
0
73599
0
594136
590088
589744
0
588767
588917
28736
588967
37
589744
589267
68
2
18
0
589067
2
0
3
14
2
2
589678
588667
650383
73599
589117
7
65640
49236
3
120032
1
0
0
589569
71
114792
0
5774
588617
3
765175
0
2
589067
14465
0
0
1
0
0
3
2
2
3
589317
589167
0
1
48962
2
0
28
0
0
3
3
0
0
589267
0
589167
650383
5855
1
589417
5837
0
589017
1
0
0
1
0
12812
41193
3
589117
588967
588667
594136
7606
2
0
1
0
120032
609190
589017
1
589417
588817
70881
0
41193
589367
2
3
0
2
650383
1
1
589467
0
7
588717
1
5
2
1
2
594136
28720
589678
7
0
0
48962
0
4
17
588967
0
609190
0
1
3
2
6
12
765175
5079
588917
0
49151
589417
11689
588817
8
111
765175
589623
1
0
589417
20431
589678
0
1
589569
1
```

```stdin
323
ba 2496
baaa 2258
a 10796
a 1231
a 14994
a 1895
baaaabbbbabaabb 2
aaaabbabb 1
aabba 2164
a 12670
aab 1725
ba 1097
babbbaabbabbaa 3
abbababbbaaaaaaaaabbbbababaaaaabbaaabbb 3
babb 160
baaaa 378
babaaabababaaabbbba 2
abbbbbbbab 2
ab 966
a 14949
a 7275
a 4421
a 10629
aabbbb 3
bbbbaabbbbbaabbbaababbba 2
baa 2196
babab 140
a 8387
aabaabababbbabaaabbbaaabaaaaabb 1
ababbabbbab 1
bbbbb 474
baabbbbbbabbaabbbaaa 1
aba 473
abaaababbbaabaaaa 2
bba 1075
bbbbbbaaaaaaababbabaaaabbbaabbbbb 1
bb 894
bbbaaaaabaabaaabbbabbbabb 1
bbbabbababbaababbabaaaaaaaabbba 3
abbaabbabbabbaabbaabbaabbbaabaab 2
ba 2904
a 10861
aabaaaaaaaaaaaaaaabaa 3
abbbabbaabaabbaaaabbaaaabab 1
abbbbbbaabbbabbbaaaababababaaaabbaba 1
a 614
a 19977
a 162
bbababaabaaaaabbbaaabbaaaababb 2
ababbabbbaabbaa 1
bbbbbaabba 3
bbabbbaababb 3
aaabbaabababaabbbabaababbbbbb 1
bbbbbabbbabbabaaabaabbaabba 2
bbbbabbbaaababaaaaababbabbabbaaaba 2
a 14130
baababbbabbbabbabbaaabbbbbabaaababbaaaba 2
ab 2711
b 2111
aa 237
abab 268
bbbaaaaaabbbababaaba 2
baabaabababa 3
a 13986
bbbaababbaababbababbbbbbabaaaab 3
a 16746
baaa 2022
bbabbbabababaaaaabaaaabaaaabaaba 2
aaa 106
baa 103
bbbabaabbaabbaaaaaabaaa 3
ba 2733
aaabaaaaaabaabaabb 3
aabaabbabbbababbbbb 2
a 3417
bba 1174
bbabbbabbbbaabaaabbbbaaaabaa 3
bbbaaabbbbaabbbabba 2
baa 1958
baabbbabbaabbbaabaabaaaabbbabbaa 1
a 8437
bbabbbbaaaabaababbaabbbaabababaab 1
baabbabbaabaaaba 3
bbbab 1144
a 16936
ba 832
baaaaabbbbaabba 1
bbbababbaaa 2
aaaaaababaaabaaaaabbaabbaaabbbbbbaabab 2
bbabbaaaabaaaaaabaabbbaababb 1
ab 1603
babbabbbababaabbbbabbbabbbbabbbbbaaaabb 3
aabbbbbaaaaabbabaabbabbbbbaaaabb 1
bbbbabaaabaabbbababaabababbabbbab 3
a 10316
abba 522
bbbabbbabbaabbbba 3
abbbabaabababaaaaaabbbabbbbbaaabbbabbb 3
aaa 1866
abbabbaa 3
babbaaa 1
bbbaa 1638
ba 1299
babbbbaabaabbaaaabbbbbbab 1
a 12907
aabb 2967
bbbbabaaaaabaabbbaaaabbaababbbbaaaaa 3
abba 450
bbbabbabbaabaaabbabaaaaabbab 1
bbaaaabbabbaabaabbaa 2
aaabaaabbbb 1
a 17979
aabb 644
a 7466
a 2003
ababaaabaabbbbbaaba 2
a 17018
bbabbaabaabbbaaabab 1
abbababba 1
bbbababaaababababbbaaababaaa 3
a 4925
bbababaaaaaaaaa 3
aaaabaabbbaaaaa 3
babab 2554
aaaabbbbabbbbbaaababbababbbbb 2
bb 1201
ababb 688
aaabbabbaaabbbabbaba 2
bbbbbbbbbaabbaabaabbabaaabbb 3
abbabaaabbabbbbbbab 2
aababbaaabbbbbabbababaab 2
aaabbabaa 2
a 10223
baaabaaaaaababbaabb 1
abaaaaabbbb 1
abbbab 3
baabbbbbbbabaabaa 3
aaaabaabb 1
bbaaabbaaabbbbbabaaaaa 2
baaaababaabb 3
a 19932
abbaa 493
bbbabaab 1
bbab 628
aabaaaabbaaaabaaabaabbbbaaabbbbbaaa 1
ababbabbaaabbbaabba 1
a 7375
a 4704
bbbabbbbaaaabbaa 2
aabbbba 2
abaaaabbbabaabbbbbabbbbbbbbaabbabbab 3
a 10238
bbaaaabbaabbaaa 1
bb 2237
bba 1663
baaaaabbbbbbbbabbbabbaabbbaa 1
b 487
abaaabbbbababbbab 3
babaaa 2
abbbbaabbbaabbababa 2
baaabbbbaabaaabaaa 3
b 1865
a 16428
bbabababbaaabbbabbbaaabaaba 1
bab 1298
bbbbbbb 1
baabababbbaabaabaabbaaabbbaaaababbbaabb 3
bbb 601
abb 653
baabaaabbbaabaabaabaaaaaabababbabbaababa 1
b 2485
ababab 1
aabaaaaaabbabbbbabaabaababbbbaabaa 1
aaabbbabbbabababaab 2
baaabbabb 3
abaabaabbabaaabbabaabaabbbbaabaaaaababa 1
abaabbabaababbbaabaabaabbabaabaa 1
ba 714
aabaa 627
a 16124
bbab 2685
bbaabbabaaaba 3
aaababaaaabababaaaaabaaabaabaabaaaabbb 3
aaaabbbbbabbaabaabb 1
baaababbbaaabbbaaaabbba 1
bb 994
abbb 1175
babbbbbbbabbabaaaaababbabbbabbba 2
abaab 563
babaa 2940
aabababbaabbaabaabaabbbaaabaababbbab 3
a 16569
a 17259
aaaabb 1
bbaab 472
aaaabbaabaaabbba 3
aaaab 2211
aaabaabaaabb 1
abbbabbbababaaaaaabbbbabbbbbaabbbabaaba 2
aaaaaabaabba 1
a 7768
ababababaaaabaaaaaaaab 3
bbbbaabbabbbababbbbaaa 3
bbaaaabbaababbbbbaaaabbaaaabaababaabaaa 3
abbab 2262
bbba 2186
bab 1274
a 10637
a 2879
a 1513
aaaaabaaaaaabbaababbaaaaaaaa 2
abaaaabaaabaaaabbb 3
bbbbababbabb 3
abbbbbaa 2
aaaababbbbbbaabaabbabaabbb 1
aaaababbbbbbabaaabaabaaabaabaaabbbbaba 3
a 7785
a 14628
babbbbabaa 3
aabababbaaaababbbabbbabababababaaabb 3
abbaabbbbbbbbbbabaabbaabababbbabbbaaabb 2
ba 2040
ba 165
abbaa 1586
aababaaaabbbbaaabbaaabb 3
bbbbabbbbbbaaabaabaabbabbbbbaaaaaabaaaa 2
a 2611
abbabbbabab 2
abbbbabbabababaabbaa 2
aaaab 1521
bbbaabaabbbabbbabababaa 1
a 16087
aa 1395
baabaaabbabbaababbbabbbbaabb 2
abbbbbaaaaabababaa 3
aabaaabbababbbaaa 1
bababaaaaaa 1
aabbbabaabaaba 1
baa 2145
a 19261
baaababaaabbbaaaa 2
aaaabababbbbaaababaabaaabbbaabaaabbababb 1
abbaaabbabba 2
ababaa 1
abbbababbababaabaaababbbaaabb 3
bb 580
aabb 2961
bbbabbaabbaa 1
b 2793
abb 531
aaaaaabbabaaaaaabbaaaaababbbbbbaabaabba 2
babaa 1943
a 2990
abab 735
bababba 1
a 12287
abaa 1308
ababbabbbaababaaaabbbbbaaaabaababaaa 1
a 10270
aaba 1095
babaabaabaabbaabaa 3
a 11080
baabbbabbbb 3
aabbabaaabbabbaabaaabaabb 1
aaabaaaaabbbbbabbb 2
abba 2748
babbbbbaabbaaababaaabababaaabbaabab 2
abbbabab 1
bbb 1418
a 2293
baaaaabaaababaaaabbaaaabbabba 1
abbbbaa 1
babaabbbbaaabaabaaabbababbaababbab 3
bbaaabbbabba 1
b 1816
aaaa 2827
babbabababababbbbabbaabaaaaabaaa 2
abbbaa 2
bbbabbbbaabbabbaaabbbbbbab 1
bbabbbbbbbaabbbabbbababaabba 3
bbbbbbbababbaabbbaabaaababaabbaaabb 2
abbabbbaabaababababababaa 1
aaabbabababbbabababaaaaabbbbbbbbbaab 1
abababbaab 3
a 14600
baaa 2266
a 9465
bbab 1954
bab 821
a 11885
babbbbabbbbbbaaaaabbb 2
baaaaababbbbbaabb 3
aababbbbbabbbaabbbababbabbabbbabb 2
abaabaabaabaaaa 2
bbbabaabbbb 2
a 17681
baababbbaabbaababaabb 2
aabab 1688
aabb 190
bbbbbababaaaabbbbbaabaaaabababaaaa 3
ababb 2
b 1802
bbaa 129
aaabbabaabbbbbbabbbbbbbaaaaabbbabaabbaba 3
abaaaabbbabbbaaaaabba 2
ba 1828
a 14798
bbbbaabbaaaaaaaabbaaabaabaa 1
aabbaabaaaabbbabaaab 1
baaaaaaaabb 1
bbaabbaabbaaab 1
abbbababaabaababab 1
a 10358
b 697
aabbbaababbabaabbbaaba 3
a 2200
a 3372
aabaababbbbaaaababbb 2
a 7799
baaababbbbabbbabbbaaaaababaabbabbbababb 3
aabaababaaaababba 2
bab 945
a 2
3000
cacb
baaaaaab
aaaaaa
bbaa
abbabbbaababbbbabb
aabaaabbbabbb
aaaaaaaaaaaa
aaaaaaaaaaaaa
bbabacabbac
aaaaaaaaaaaaaaa
aaaaaaaaaaaaaa
ab
abbbababaababbba
aaa
baaba
bbbbbbaabbbb
aaaaaaaa
babbbabbbbabbb
bbb
baabbabaaababb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaa
bbbcca
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aab
abbbbababaaaaabbaaab
aaaa
aaab
aabbaa
babbab
abbbaac
b
baa
aaa
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaa
aaaaaaaaaaaa
abbbababbaaabb
bbababababaaaaaaaaaa
bcab
bbbbaaaabaabbabb
aaaaaabbbb
baa
aaaa
baaabcacbbbb
aaaaaaaaaaaaaaaaaaaaaaaaaa
aa
babbbaaabb
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaa
baaabbabbab
ababbaaabbaaba
aaaaaaaaaaaaaaaaaaa
aaaaaaaaaa
acca
bbbbbaaa
cbacac
aaaaaa
aaaaaaaaa
cbabbccbc
aaaaaaaaaaaaaaaaaaaaaaaaaa
baaabaaaabaaaa
a
cbbbacbba
babbabaaba
bab
ab
baababbaa
aaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaabbaaabbbabba
bbbaabababbb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aababbbbaaaaab
a
aacabacabac
aaaa
baabbabbbab
abbbabbaabbbaab
abcbaabacb
aaaaaaaaaaaaaaa
bbabbbabbbbbab
aaab
bbabbbba
baaaaabaaabaaba
aaaabaacb
bbabbbbbaaabbba
aaaa
aaaaaaaaaaaaa
aaaabaaababbbaabaa
cbaccbbbcb
bbbbabbbbbbbbaabba
babbb
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaabbbabaabba
abbaaabbaa
aaaaa
bbbbb
bbababaabaaaaab
aaaa
aaaabbaabba
aaaaaaaaaaaaaaaaaaaaaaaaaaa
abaabbbbbaabaaaabba
aabbabb
ccaca
bbaa
baba
bbaaaaaa
abbababbbaaaaaaaaab
a
aaaaaaaaaaaaaa
aaaaabaaaa
aaaaaaaa
aaabbaa
aaaaaa
ababbabba
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
abb
baabbbaaaaaaaaabaabb
abbbabbbbbaa
bbbabaaaa
bbabbbaaababaaa
aaaaa
abbbbba
aaaaaaaaaaaaaaa
aaaaaaaaaaabaaabbbab
ab
baabbbabaabababaaaa
a
aaabababbaabbaabaaba
aabbbabbabbba
aaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaa
aabcc
a
aaabbabab
bba
aabaabaabaaaa
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaa
abaaaacaca
bbcccc
aaa
bbaabaabaabbbaaabaa
aaaaaaaaaaaaaa
abababaaaaa
aabbbbbbbabaabaaa
ccbaacbaacb
aaaaaaaaaaaaaaaaaaaaaaaa
aaaabaabbbaaaaaaaaa
bbbbbbaabbaa
aaaaaaaaaaaaaaaaa
a
aaaabbabbaa
b
cccbb
aaaaaaaaaaaaaaaaaaaaaaaaaaa
bbbaaabbbbaabaa
baaababaaaa
cc
aaaaaaaaaaaaaaaaaa
bb
bbaabab
aaaaaa
bbba
aaaaaaaaaaaabaaaab
aaaaaaaaaaaa
a
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
a
cbcbaacacbc
bbaabbaaaaaabaaabb
b
a
acaa
aaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
bbaabaaaaababaabaab
babbbbbbabaaaabbb
abbbaaaabaabaa
bbbb
aaaaaaaaaaaaaaaaaa
aaacacac
ab
aaaaaaaaaaaaaaaaaaa
acbaacbac
aaa
ccabbaa
aaaaaaaaaaaaaaaaaaa
a
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaa
aaaaaaaaaaaaaaaaa
bbbbababaaaaabbaaa
aabb
aaaaaaaaaaaa
aaaaaaaaaaaaaa
aabbabbbababbb
aababbababbbbbbb
baabaaaabbbabbaaaaa
cbabba
ab
ccbacacc
baabaaaabbaaaaba
bbb
aaaaaaaaaaaaaaaaaaa
abbabba
abbabbb
b
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aabaabaab
aaaabbabbaabaabbba
bababaaabbb
aaaaaaa
abbbbaabaaaab
babbabbba
aaaaaa
bbabbcbbb
abaaaabbabaaa
aaaaabb
bbbabaabaaaaa
bbbbbbbbbbaabbbbbbab
ccbcbaabbbac
aaaaaaaaa
babaabababaaaaaabbba
baaababaa
bbbabaaaaabaabbbaa
aaaccbb
caba
a
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
caaaccacacca
aaabbababaaaaaaaaabb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
ababbbaabaabaabbaaab
bbccc
cc
ac
aaaaaaaaa
bbbbbbbbbb
aaaaabaabbbaababbab
bba
aaaaaaaaaaaaaaaaaaaaa
bbbba
b
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aa
ababba
baaaa
aaaaaaaaaaaaaaaaaa
aaaa
aaa
bababaaaaabaaabaab
aaaaaaaaaaaaaaaaaaaaaa
bbabbbbbbbbaabbabb
abaabaabbbaaab
aaaaaaaaaaaaaaaaa
bbccacbacb
bbb
bbabbaaa
aaaaaabaa
aaaaaaaa
aabbabcb
abbbaaabbbba
aaabaa
ba
bbabbba
aaaaaaaaaaaaaaaaa
aaaaaaa
ababbbbb
aaabbaabbbbbaaaaab
bbabaaaaabaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaa
bcab
babbabbaabbaabbaa
aaaaaaaaaaaaaaaa
bbababaabababba
aabcbbbac
bb
aaaaaaaaaaaaaaaa
babbbbaaaaabbbbabaaa
baabbbb
aaaabaaaba
cbbaa
aabbaaaababba
bb
bbb
abbbbbaaaababbabb
ba
aaaaa
aaabbbabbbabab
aabbbabaa
babab
babbaabbbaabbb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
b
aaa
abbaaab
aaaaabaabaa
aaaaaaaaaaaaaaaaa
bacbabbabbcc
aabbabbabbab
aaaaaaaaaaaaaaaaaaaa
aabbaabaabba
aaaaaaaaaaaaaaaaaaaaaaaa
a
aaaaaaaaaa
abab
bbbabbababbbbb
bab
bcccbb
bbcbacacbbc
baaba
aabca
aaaaaabababba
b
abbabbb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
a
aaaaaaaaaaaaaa
bb
abab
aaaaaaaaaaa
c
cccac
bbbbbaa
ababaabaaaaaabb
aaaaaaaaa
baaabbbaaaababbba
bca
aaaaaaaaaaaaaaaaa
aabbb
ccaccccacbb
abcaa
aaabbbaaaaabba
bbabbbabbbab
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
abaabababbab
babb
aaaaaaa
aa
baab
cabb
a
aaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
abbabbbbbaaaabbbbbba
aaaaaaa
bbbaa
babaaabb
abaababbbaabaab
cacccaabaaa
aba
baabbaaabbabbb
bbabaaaba
bacb
caaccabacbaa
baaaabaaaaab
bbababababaaaa
aaaaaaaaaaaaaaaaaaaa
abaaaaababbabb
aaaaaaaaaaa
aaaaaaaaaaaaaaaaa
abaaabbbaa
bcbacacaabb
bbbbbbbab
aaaaaaaaba
aa
aabb
bbb
a
abbbabbbbbaa
babbbaa
bbbabbbab
bcbaba
bc
abbbbbaba
aaaaaaaaaaaaaaaaaaaaaaaaa
bbbbccac
bbbbbbababb
b
abaabbaaabaaaaaab
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaababaaabaab
babab
bbabba
aabaaababbbaabaaaaab
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaaa
babbab
ccbbcbbc
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaa
aabbbaabbaabbabb
babbb
aaaaaaaaaaaaaaaaaaaaaa
bbbbbaabaaaa
acac
abbbbbabbb
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
baabb
abbabbbabbbb
bababaabaababb
aabbababaaaaaaaaabb
aaaaaaaaaaaa
aababbababbbbbbab
aabbbaabababbbaabaa
bbbaabbabbb
aaaaaaaaaaaaaaaaaaaa
aabbabaaabbabaa
ba
bbbbbbbbbbbbbbaaa
aabaccccba
baa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
acccbcbcacbc
aaaaaabaabbbaababbab
aaaaaaaaaaaaaaaaaaaaaaa
baba
baabba
aaaaaaaaaa
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbaabbab
aabab
ab
abababaaaaabaaaaba
aaaaaaaaaaaaaaaaaa
aaaaaaaaaaaa
aabbabbbaaabb
babaaaaaaaabbbabbba
bbabaabbbbbabbbbb
aaabbabbaabaabbb
aaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
ccbc
aababbabababbabbab
aabaaaaaaaaaa
abab
cacbabcacccc
aaaaaaaaa
a
cbababaaacbc
cabacabbacac
bacac
aaaabaaaaaa
aab
bababaabbaabbabbaab
bbc
caacccaacabb
bbbbaaaaaaab
bbaaaaabaaabbbb
aaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
baaabacacc
aaa
ababbbaabb
baaba
caa
bbaabaabbabaa
aaaa
aaaaaaaaaaaaaaaaaaaa
abbaaababa
aabaaaababaaaa
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbbabbbbaabbbbbaabb
baabbabaaabbabaabaab
aaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaa
bbaabaabaabbaba
aaaaaababbaabb
acacaccccabc
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
baccacccabab
babba
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
abaaaaabaaaabaaaab
ca
ababaabbabbaa
ccbcabb
aaaaaaaaa
aa
cacbab
cbbaab
aaaaaaaaaa
aaaab
baaaabbbbbabbaabaa
aaaaaaaaaaaa
cc
aaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
bbbcbacc
aaaaaaaaaaaaaaa
cbccccbcaba
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
baab
baabab
aaaaaababaaabaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaabbbbabaaaaabaabb
bbabbabb
aa
aaaaa
aaaaaaaaaaaa
bb
baaaaaabaabaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
ca
abaaba
bbcbabaabbac
abaabbb
bbabbbabbbbabbbb
aabbbabaabbbbbabb
b
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
babb
ccbab
bbbb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aa
baaaaaacbcca
ca
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaa
bbbaababbbabbaa
ba
ababaa
abbbabbba
aaaaaaaaaaaaa
abb
bababbba
aaabbbab
cacbbb
bba
aaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaa
bbbbbbbababb
aabbb
aaaaaaaaaaaaaaaaaaaaaa
aaa
bababaabababbabbba
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
caaaa
bb
abbbabaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
babba
aaaaaaaaa
aaabbbabbab
aaaaaaaaaaaaaaaaaa
b
bbacaabca
bba
aaaaaaaaa
aaaaaaaaaaa
abaa
aaaaaaaaa
ababbbbaaaaaa
baaababaaabbbaba
c
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaa
abaababaabbabaababa
baaabaab
abaabaa
aaaabbbbaba
aaaaaaaaaaaaaaaaa
babbaabbbbbbbabaabaa
aaabaa
cbbbbbbabca
cbcbca
aaabaaaaabbab
aaaaa
aaaaaaaaaaaaaa
baaabbbba
aaa
baaabbbbbaaaababbabb
aaaaaaaaaaaaaaaaaaaaaa
cccb
aaaa
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
bcba
aaaaaaaaa
aaa
aababbababb
baaabbbababbaaaaa
a
c
acc
bbbbbabbb
ccabca
baaababaaaab
baaaaaabaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbaabbbbbbbabaa
aabaaaaaababbaabb
aaaaaaaa
aabbaccaaa
aaaaabbbb
bbbbbbbaab
aaaaaaaaaaaaaaa
a
accaaab
aaa
cacabcb
abaabaaaabbbaaaba
abbaabb
baabbb
accaaccababb
aabbbbaabaaa
aaaa
aaaaaaaaaaaaaaa
aaaaa
aabaaabaa
aabaaabcb
cb
aaabaaa
aabaabaaaabbbaa
baacbbbc
aaaaaaaaaaaa
babbaab
aaababababbba
bbbbbabaaa
aaaa
aa
abbbbaaabbaaabbbbbab
ccbbbacbc
ba
bbabbaabaaababaabbab
caaacaacc
baaccabbcacc
bbbac
aaaa
bbaabaa
baaaaaabbbabbbbba
caaba
aaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
bcabcc
aabbbbb
baa
bbbabb
aaaababbb
caabcaacca
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaa
aaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aabba
babbbbbaabbbabaaba
bbababcbccbc
bbabaaabab
aaa
aaaaaaaaaaaa
bbbaaaaabbbbab
bbaabababababb
aabbbaaaaabbaabaaa
aaaaaa
b
aaaaaaaaaaaa
abbabbabaabaabbabaaa
cabbbbcab
aaaaaaaaaaaaaaaaaaaaaa
aba
bbabbc
baabaaabbbbaaaa
ac
aaaaaaaaaaaaa
bbabbbababaaabababa
abb
baa
aa
aaaaaaaaaaaaaaaaaaaaaaaaa
abaaaabbbab
bbbaabbb
bbbaaaabb
abaabb
baabababaaaaaabbbab
aaab
aaaaaaaaaaa
babbbaabaabaa
a
baaaabaababbbabbbab
aabbbabaabbaabbaaaa
bcccbbbca
aaaabb
babbbaabbabba
aaabbaabbaaabbbbbbb
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaa
aaaaaaaa
abbaabaabbaab
bbaaaabbaabbbbb
aaaaaaaaaaaaaaaa
b
babbaabbabaaab
aacbc
aababbabb
aaabbbabbbab
aaaaaaaa
abcacc
aab
baaaaa
a
ccbabbb
aaaaaaa
accccaaacc
aaaaaaaaaaaaa
babbbabb
babaabaaa
babbba
ccabbc
babaaabaaaaabbaabb
aaaabbaabba
ababaaabaabbbbbaab
baaa
bcabb
aaaaaaaaaaaaaaaa
bbbbbabbaa
bbabb
aaaaaaaaaaaaaaaaaaaaaaaaaa
abbabbaa
aaaaaaaaaaaa
ababbbaabb
aaaaaaa
abaabaaabbabbbabb
ccbaacbacb
aaabbbbaaaabaabbabb
aaaaabbaaabbbbabbb
aaaabb
aaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
bbbabaaaaba
abbac
abbaab
abbbabbababbbaaaaa
aaaaaa
babbbbbbabaaaabaa
abbb
abaaabaabbaabba
bbbaabaaaaababaabaab
abcaaabbab
aba
bbbbbababbbbbb
babaaaaabaaabaabaab
abbbabbabaa
bccbcabc
aaaaaaa
aaaaaaaaaa
aaba
bbbabaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
babbbabbaabb
abbbbb
aaaaaaaaaaaaaaa
aa
baabbacabc
b
bbccccb
b
aa
baccabc
acaccbab
aaaaaaaaaaaaaaaa
aabba
ccbcbba
aaaaaaaaaaa
bac
caaaaa
babbbbc
aabbaaabbbaaaabab
cbbabcc
aaaaaaaa
ccbbaca
bcacabbb
aabbabbba
baabbbbabbb
aaaaaaaaaaaaaa
a
bbb
baaaaaaaaaaaa
aabbaa
abbbaaaababababa
aa
bbb
aaaaaaaaaaaaaaaaaaaa
bb
bbaabbabbabbaabbaab
abbaabaabbab
baaccbbaac
aaaaa
abbabbaa
bbaaaabbaaabbaa
bb
aaaaabaab
abbbaaa
aababbbaabbbaababa
bbbbbbb
aaaaaaaaaaaaaaaaaaa
abbabaabaabbbba
aaaaaaaaaaaaaaaaaaaaaaaaaaa
babaaaabbabaaaaaaa
aaaaaaaaaa
bbabbaa
a
aabb
abbbabaabbbbbabbb
baaaaababbabbab
a
ccaabaacab
ababaaaaab
aaaaaaaaaaaaaaaaaaaaaaa
bbabbaabaabbaabbaaaa
bbbbbbabaaba
a
b
abbacbbabaa
aaaaaaaaabbab
abbaabaabaabbba
baaba
cbaccbbcccb
a
aaa
bbababaa
a
aaaaabbbbabbbbba
aaacc
aaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaa
ababa
bbabacc
aaaaaaaaaaaaaa
aaaacaaba
aba
babaaababaa
babbaabbbbaabbbabaab
baaaab
ababba
aaa
bbabbabaaaabbabb
aaaaaaaaaaaaaaaaaaaaaaaaaa
babbbaabbabaaababb
aaaaaa
aaabbbbabbbbbaabbba
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
bababaaabbb
aaaaaaaaaaaaaaaaaaaaaaaaa
cacaacccab
aaaaaaaaaaa
bb
a
abcbbbabb
a
aaaaaaaabbb
abaaabbbbaaaaabbaa
baabbaabbabbbbb
ababaaaabababbaab
aaaaaaa
cabaabaaccab
ababaaabbbbab
acbc
ccacbbaa
b
ababaaaaabaaab
bbabbaabaa
abaabaabbaaabbb
baaa
ab
bab
baabaaab
cbcbcaabbca
abbabbbababaabbbba
aababbababbbbba
aaaaaaaaaaaaaaaaaaaa
ababaabbabbaabaaaba
ba
aaaaababbabbbabbbaa
acc
bbabbab
aaaaaaaaaaaaaaaaaaaaaaaa
bbaabaabbabb
bbaaabbabbabbab
baabaa
aaaaaaaaaaaaaaa
aabaaaabbbbaba
babbabbaaabbbbbabaaa
ba
aaaaaaaaaaaaaaaa
aaaaaa
aaaaaaaaaaaaaaaaaaaaaa
abbaababbaaabbbaa
aa
abaabbbaaa
bababbabaaabbabbbbbb
aaaaaaaaa
aaaaaa
bbabbbabbbab
aabcccbba
aaaaaaaaaaaaaaa
aaaaabaabbbaaa
ccabc
abaabbaabbabbbbabb
bcbabcacbab
bcaacacbc
abababbababbaba
bbababa
aa
aaaa
baabababbaabba
bbaccbaccc
baaab
ab
acbbacac
bbbababaaababababbb
bbaabbabbbbbaabbabb
bba
ccabc
aaaaaaaaaaaaaaaaaaaa
ababaabaabab
baabac
babaaaabb
babbbaa
cbacccbbbbcc
aaba
bbbbbb
aaaaaaaaaaaaaaaa
babba
ababbabaaaa
aaaaaaa
aaa
aaaaaaaaaaaaaaa
baba
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
babbabaaaabbbaabbbb
bbbaaaaabaa
aaaaaaaaa
baaaaabbabaaaaaba
bbbbbaaabbbabbbabbb
bcbccbac
bbababbbabbabaaab
abb
aaaaaaaaaaaaaaaaaaaaaaaaa
c
bbbbabbabaaaaaba
cbcabaac
aaaaaaaaabbaba
aaaaaa
bababbb
aaaaaaaaaaaaaaaaaaa
aababaabaabababab
accbb
aaaaaaaaa
abacaba
aaaaaaaaaaaaaa
abbaaa
abbaababbbaabbabbaa
babbbbbaaabbbabbb
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaa
aaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
bababaabaaabbab
aaaaaaaaaaaa
ab
baa
bbbb
aab
aaaaaaaaaaaaaaa
cbba
bcaccbbcc
babbbabab
a
aaaabbabb
aaaaaaaaaaaaaaaaaaaaaaaaa
bb
ababcabcbba
a
ab
ab
bbabaa
aaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
babbabaaababaaaabb
aaaaaaaaaaaaaaaaaaaaa
baaabbaa
ababbbbabbb
aaaccbb
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaa
caaaacbabb
aaaa
cbbcccacaaa
abab
aaaaaaa
abbabbaa
aaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaa
babaabbbabbbabb
aaa
aaab
bbaabb
abaabaabbbabaabbaab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
baaaabba
a
bbaa
abbbababaabbbbabbba
aaaaaaa
abaabaabbabaaab
aaa
baaaaba
baaaaabaa
aaaaaaaaaaaaaaaaa
aaaaa
aaaaaaaaaaaaaaaaaa
a
baaaaabaabbbaaaabb
aabbab
aabaa
cab
aaaaaaaaaaaaaaaaaaaaaa
aaacaacacaba
baaabbaba
bbbcbb
aaabbbbab
aaaaaaaaaaaaaaa
bbbaaaababbbaabbba
abbababaabaaaaabb
babbabaaabaabbaabbab
bbaaaabbaabbbabbbba
aaaaaaaaaaaaaaaaaaaaaaaa
aaaabaabac
cccaacbcbb
abaaba
aabccaabcaa
aababa
aaaaaaaaa
aaa
babbbaaababaaaa
abbabab
aaaa
aaaaaaaaaaaaaaaaa
aab
aaaaaaaaaaaaa
aaabaabaabaaaabbbaa
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaa
bca
aaaaaaaaaaaaaaaaaaaaaaaaaa
babbbaaaaaaaaab
bbbbbbabaaaabbbbaa
bcbabbaabb
baabbbccaba
bbaababbaabab
aaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
bbbbaab
cbabccbaabab
bbbaaabbbabbbabbbaba
aaaa
aaaa
aaaaaaaaaaaaaaa
aabababbabbabbbbb
bbababa
abbba
abaabaabbbbaabaaaa
aaaaaaaaaaaa
baaaab
cbabaacabccb
bbabaaaaababbab
b
abbbbababaaaaa
b
abbabbabbabbabb
bababbbbbbbbb
aaaaaaaaaaaaaaa
ccba
abaabaaabbc
b
bcbababbab
aabbab
aaaaaaaaaaaaaa
aaaaaaaaaaaaaaaa
aaa
aabaabbaabbaaaabb
abcaabcbab
aaaaaaaaaa
b
aaabbaaabbbabba
aaaaaaaaaaaaaaaaaaa
abbbbababaaaaab
aaaaaaaaaaaaaaaaa
ccabacbabcab
aaaaa
aaaaaaaaaa
babbbabbbbbabaaaba
aabbbba
bbba
aabbabbabbaabba
baa
aababababaa
abbbbaabab
babaaabbabbb
baabaaaabbaab
aaaaaaaaaaaaaaaaaaaaaaa
aaa
abababaabbaaab
bbababbbaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
cbcbbccb
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aabaabbbabbbababaa
aaaaaabaabaab
aaaaaaa
aaa
bacabaab
aaaaaaaaaaaaaaaaaaaaaaaaaa
bbaa
aaabbbaabbaa
abbaabbb
aaaaaaaaaaaaaaaaaaaaaaaaaaa
abbbaabaaaabbaaba
abbbbbbbabbabaa
baaaaabaaaaba
abbbabaabbbb
bbaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
ccbcaca
babbabccca
aabbbaa
aaaaa
baabaaabbbaaaaabbaa
accbbbbacbaa
aabbba
aaaaaaaaa
aaaaaaaaaaaa
b
baaaaabc
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaa
acbacbb
bbaaaabbabbaabbaaab
bb
aaaa
cb
bbaaaaaabaaa
cbbabbc
abacaaccacb
b
abaabaa
aaaaaa
ca
aabbbbabbbbba
aaabbbbaabaaabaaab
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaa
aaaaaaaaa
acacccacabc
ba
bbaabaabaabbbaaa
ac
aaaaaaaaaaaaaaaaaaaaaaaaaaa
babaaabababaaabb
bbbaabbbbbbbaba
baabbabbababaaa
bba
aabbabbbaba
aaaaabb
ccbabacaca
aabbbbaabbbabbabaab
aabbaabbaaabbbbbbbb
aaaaaaaaaaaaaaaa
bbabbabbbababaabb
aaaaaaaaaaaaaaaaaaa
aaaaa
bbbaababbbbabbbaabab
aaaaaaaaaaaaaaa
aacabcb
aaaaaaaaaaaaaaaaaaaaaaaa
babccbcbbb
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaabaabababbba
bbcbc
abbaaabbbabbbaaa
babbbbbbbbbaabbaabaa
ab
aabaabaaaabbbaa
aaaaaaaaaaaa
bbabbabaaba
aabcaabc
ccaaacbaba
ababbaaac
abaabbbaaabbbbaabbb
babbbababab
abaabaabbbbaabaaaa
babbab
bbaabbabbababaaaabb
abbbbbbabaaaaabaabbb
baaaabbb
ba
cccc
cbbbcacbbcbb
abbbbaabb
aabaa
aabb
abbb
babaaababbaabbabaaa
abbbaa
bbaaaabaabaabaabaaab
bbbbbbabaa
abaab
b
bbbcccba
aaa
ab
aaaa
aaaaaaaaaaaaaaaaaaa
bb
bbacccca
babb
aaacaba
aba
a
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
bbabbbabbbaba
a
bab
aaaaaa
aabaababababa
baa
bbbabbbb
aaaaaaaaaa
ccb
baaabbbbaabb
aa
aba
aabbaaaa
abaabaabbaaabbb
cbaacbcacabc
aaaaaaaaaaaaaaaaaaaa
bbaaccc
aaaaaaaaaaaaaaaaaaaaaa
aaaabaaabbbba
abbbbaabaaab
ccabaa
aaaabaabb
aabaa
baccaacacbba
aaaaaaaaaaaaaaaaaaaaaaaa
aabbbabaabbaabb
aaaaaaabbabab
bbbaaa
babaaaaab
ba
abbbbababaaaaabbaaab
bbaabaabaabbbaaabaa
bbbbabbabbabbbaab
aaaaaaaaaaaaaaaaaaaaaaa
abbbbab
acacccaa
aabaaabababaaaabaaaa
aaaaaaaaaaaaaaaaaaa
abbababca
cacccaaaca
abaabbaaabbbaaaa
bacbaccbbb
aabbababbabbbabbbb
aaaaaaaaaaaaaaaaaaaaa
caa
bbbba
accccccbbb
aaaaaaaa
bacbcab
aaaaaaaaaaaaaaaaaaaaaaaaaaa
abaabbbbaa
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
ba
aaaaaaaaaaaaa
aaaababaabbbaaaa
bbabbbab
cbbbaaaccac
baaaaabaaaabaaaa
aaaaaaaaaaaaaaaaaaa
aaaaaaaaaa
bbaabbaabbabbbabbb
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aa
bbb
b
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
cbcbaccabaca
aaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
babbbabbbbbb
aa
abbaaabbaaab
babbabba
aaabbbabbbabb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaa
aaaaaaaaa
bb
aababa
aaa
aaabba
acbbbc
b
aaaaaaaaaaaaa
bababa
acaccbcaac
bbbaaaababb
aaabba
bbbabababaabaaa
aaaa
aaaa
abaabaab
babaabab
abaabbaabb
ababaacbca
aaaaaaaaa
abb
aab
aababa
abbabaaababa
bbabbab
a
bbaabbaabbabbbabbabb
aaaaaaaaaaaa
aaaaaaaa
bba
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaa
abca
abbaabb
aaaaaaaaaaaa
aaaaaaaa
babaa
baa
bbabaaa
bc
aaaaaa
aa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaa
ba
aaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaba
aaabbcc
babbaabbbaabbb
aabbacaa
acabc
aaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaa
bcbababcaaca
ababa
babbabbabbbb
accbb
abaabbaa
baabbaa
bbbbbbaababaaaaaabab
bcbbbaba
babbb
ababaabbbbabbb
abbab
cabac
abaa
bbab
a
aaaabbbabba
aabbabb
bb
acbc
a
abbaabbbaabaab
bbbbbbaabbbab
aaaaaaaaa
aababba
aaabaaaab
aaaa
bbabbbbbaaaabbbbbba
bbbbbbbabbabbabbbaab
abaababbbaba
aaaabaabaabbaab
c
aabaaaabbbabaabb
cbcb
babbbbaaaab
aaaaaaaaaaaaaaaaaaaaaaa
baba
aaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
cacacc
acccbcbca
bbaabaa
aacabaaaa
abaabaaaabbbabbaaaa
abbbabaabab
b
bbbaaa
bcbacbcaaacb
babaabaabbbbaabaaaaa
aaaabb
acbbbaaccb
abbbaa
aaaaaaaaaaaaaaaaaaa
aaccacb
babbababbbaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaa
aaaaa
abaaabb
caacaccb
bccbbaaac
aaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaa
aaaaaaaaaaaaaaaa
a
babaababaababa
abcacaa
baaac
cbabaacbca
aaaaaaaaaaaaaaaaaaaa
ab
aaaaaaa
abbababbaba
bababaabababbabbbab
cacbcba
aaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaa
a
bababbababbaaabbab
bcbabbbbba
aabaaa
aaabbbabbaaaaabbab
baabbaaaabb
bbaacbcabcaa
abacbbbbcab
aabbabbabaaabbaaaa
aaaaaaaaaaaa
abcacc
aaabaaabbbabaabbaa
abaa
abbabbbaaba
abbbbbb
aaaaaabaaaaaaaaaaaa
bbbaabaaabbbbaaaab
bcba
aaaaaaaaaaa
baababaabbabaab
aaaaaaaaaaaaaaaaaaaaaaaa
baaabbaaa
cb
baaa
abbbabbba
baabbaaabbabbbaaabb
babaababab
abbbbbbaabbbabbbaaaa
aaaaaa
ababaa
bbabaaaaabaabbbaa
c
bcbababcbbcc
aaaaaaaaaaaaaaaaaa
ccaa
aaaaaaaaaaaaaaaa
baabbbbaabbbaabbabab
cca
baabaaabbbbaaaaba
aaababaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
babaccabb
bababbabab
abbaabcbacab
babb
bbabbaabaaababbbabbb
aa
bbaabbaaba
bacaaabc
aaaaaaaaaaaaaaaaa
cccaca
acbabb
aaaaaaaaaaaaaaaaaaaaaaaaa
b
bba
aaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaa
abaabac
baabababaaabaaaab
aaaaa
bbbabcaaa
aaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaa
aa
aaaaaaaa
bb
aaabababaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
caaabbaaacba
ababbababbabab
aaaaa
ab
abaabaabaabababbaba
acacc
abababaabaaaaaabba
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aacacaab
bbbb
aaaaaaaaaaaaaaaaaaaaaaaa
aaaabaaaab
ccb
abaaabaabbbababaa
bcbccaccbcb
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
abb
aaaaaaaaaaaaaa
babaaaaaabbbbabbb
aabaabbaaabbba
bababaaabbb
bbabaab
cacacb
aaaaaaaaaaaaaaaaaaaaaaaaaaa
abbaaabbbbbabaaaaaba
aa
ccbaacc
aacbbb
babbbbbbbb
aaaaaaaaaaaaaaaa
bbabbbababbaaa
aaaaaaaaaaaaaaaa
aaaaabaabbbaa
bbaabbbabaabaaa
caa
abb
babbbaaab
bcabcbaa
aabaabbabbbababbbb
cacbaa
aaaaa
baabaaaabbb
a
aaaaaaaaaaaaaaaaaaaaaa
aabaabbababaaaaaab
abbaaabbbbb
aaabaacaaabc
aa
aaaaaaaaa
c
bba
abaaabbbbababbbabb
bbbbbbbbba
aaaaaaaaaaa
ab
aaaaaaaaaaaaaaaaaaaa
bbabbabbabbabbbab
babaaabaaabaaa
aaabbbbabbbbbaa
aaaaaaaaaaaaaaaaaaaaaa
ababbabbbababaaabab
acabcc
bbabbba
aaaaaaaaaaa
aaaaaaaa
a
a
aabbab
cbacabcaccb
aaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
cbcaccacaab
abbbbabb
b
aaaaabbab
ababaaaaaaaaaaaaaab
aaaaaabaaabbba
bbabba
a
bababaaaabbba
abababbababbabbba
ba
aaaaaaaaaaaaaaa
aaa
bccaccbbbb
aabaaa
abaa
aaaaaaaaaaaa
aaabbbabb
bbaaabb
bbbabbbabbbabbbbab
bbbba
abbaabbaabaabaabbba
abababaaabbb
accccaabb
ba
b
ababaaaaaaaaabba
aaaaaaaaaaaaa
aabbaaabbbaa
aabacba
aaaabababaaa
aaaaaaaaaaaaaaaaaaaaa
abaaabbabaaaa
aaaabbaabbaabbab
aaaaaaaaaaa
babbab
aaaababaabbaaaabbaaa
aaaa
abbbbc
aaabaabbbaaaabbaabab
a
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaa
ba
abbbbbaabbbabaabaabb
bbbcbaaa
aaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
bccabc
aaabababab
abaaaaaabbbab
baabbbbabbbabb
aaaaaaaaaaaaaaaaaaa
a
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaa
bbbb
baaab
baaaaabbbbabaaaaab
aaabbbaaababaaaabab
aabababbbbbbaabbba
babbaababbb
aaaaaaaaaaaaaaaaaaaaaa
bbbaa
ccac
abababaabaab
abbbbabbbbbaaababb
aabb
bab
babbaab
aaaaaaaaaaa
bbba
ccaacbaacaac
aaaaaaaaaaaaaaa
bac
aaaaabbaabbaaa
abbbaabab
aaabbaabaaabbbaaaaab
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
cabacbcacc
bbaababbbaabbab
abbbaa
aaaaaaaaaaaaaaaaaa
cccbc
aaa
a
baababaaaaaababaaaba
bbaaaaab
aaaabab
aaaaaaaaaaaaaa
aabaababab
aaaaaaaaaaa
acccbcbabbca
babaabaabbbbaaba
abbb
aabbba
aaaaaaaaaaaaaaaaaa
aaabaababb
ab
b
aabbbaaabbabababbaa
abbaaabbbabbabaa
aaaaaaaaaaaaa
b
bbbbb
cabca
aaaaaaaaaa
bb
aaaaaaaaaaaa
aaabbaaaababb
bccacab
aacb
bbbabaaaba
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaa
aaaaaaaaabaaaabaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbab
aaaaaaaaaaaaaaaaaaaa
baaaaabbab
aaaaaaaaaaa
abcbbcc
cbbbbca
aaaaaaaaaaaaaaaaaaaaaaaaa
cb
aa
aaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaa
babacbcab
aaaaaaaaaaaaaaaaaaaaaa
abccab
c
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbbaba
aacc
babab
a
aaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
a
abbabbabbaaababb
aaaaaaabbababaaaaaaa
aaaaaaaaaa
abaab
aabaabaabaaaa
bbabaabbaaaabbabbaa
babbbababaabbb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aabaabbaab
abbabaa
bb
aa
bababaabababba
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaabbbaaababaaaabab
bb
bbabbaa
aabbbaaaa
aaaaaaaaaaaa
aaaaaaaaaaaaaaa
abbabbaababba
aaaaaaa
babbbabbbaaa
bcb
abaaaaabba
aaaaaaaaa
aabbb
bbabbbbbaaa
aaaaaaaaaaaaaaaaaaaa
bbbbba
bcacbaacaa
aa
aaaaaaaaaaaaaaaaaa
babababaaa
aababbbabbaaaabaaaaa
aaaaaaaaaaaaaaaaaa
baaaa
aaaaaaaaaa
aaa
bbbabbabaaabaabb
aaabaabbb
bbabbbbbaaa
bbbaabbcc
bbaaa
caccaa
bbbabaaababab
bbbbaa
aaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaa
bbababbbaa
aaaaaaa
aaaaaaaaaaa
baaa
aaaaaaaaaaaaaaaaaa
aabbb
baababbbabaaaaaaaaaa
aaaaaaaaaaaa
bbab
aababbbabbba
aaaa
aaaabbbab
cccccbabb
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbbbaababbaababba
aaaaaaaaaaaaaa
bbabbaabbb
cbbbbaac
baab
baabaabbabbbababb
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaa
a
aaaa
a
aaaaaaaaaaaa
aaaabbb
cbbbbbaa
aababbaabbab
bbbaaababaaaabab
aaaaaaaaaaaaaaaaa
aabbababaaaa
abbaabbaabbbbbbaba
caaccbaa
aaaaaaaaaaaaaaaaa
a
bbbaabaabb
baabaabba
aaaaaaaaaaaaaaaaaaaaa
ab
baaabbba
bbabbbab
bcccaacc
aaaa
ababaaaaababbabb
aaaaaa
ccca
aaaaaaaaa
bbbbaabaaabbbba
bbbbaaaaabbaabbaabb
aaaa
abaabaabbabaa
abaabaabababaaabaaaa
aaabbbbaab
bbbbbaaaabbbabba
bbaaabbaabababaabb
bbba
bbbbbabbababba
aabaabaaba
bb
a
aaaaaaaaaaaaaaaaaaaaaaaaa
ba
abbaabbbaaba
baaaabbbbabbbbba
aa
bba
baabaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bcbabaaccc
aaaaaaaaaaaa
abbbaa
aaaaaaaaaa
aaaa
bbbb
ba
aaaabaaaabaaba
abaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbbaaaa
aaaaaab
abaaaaaaaaaaaaaa
cbccb
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaa
aaabbabbbbab
abbaaabbbabbbaa
aaaaaaa
aaaaaaaaaaaaaa
ccabbbaaca
aaaaaaaaaaaaaaa
babaaaaabbaaabbb
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
acabcccbbcb
bbbbaaaa
a
bbbbbbb
baab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaa
abaabaaaaabbb
abbabbaabaaabbabaaaa
ccaaaccc
ac
aaaa
aaabbbabaabbbb
abc
cbb
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
bbbaabbabb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
cbaacacbbbc
baababab
acbbabb
bbbaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
baabaab
aaccbc
aaaaaaaaaaaaaaaa
abbabbbbbaaaabbbbbba
bbbbbcac
baababbaba
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbaa
abbbbbaaaababbabba
aaaaaaaaaaaaaaaaa
ac
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
b
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbabbbb
bbababbababbaaabb
aaaaaaaaaaaaaa
abbbcbbacc
bbaaa
aaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbcabcababcc
aaabaabababb
aaaaaaaaaa
aa
aaaaaaaaaaaaaa
bbaaaaabbbba
aaaaaaaaaaaaaaaaaaaaaaa
baaba
baaaaaaababab
bbbabaabb
bbabababaaaaabaaa
babbbabbbbbbbbbbbb
aaaaaaaaaaaaaaaa
babbbabbbbabbbbbaa
babaaaabbbbaababbaab
bcbaaccbcba
aaaaaaaaaaa
bcbbcbcbaca
abababaaaaabbbbaab
aaaaa
aaaaaaaaaaaaa
bb
aa
aabbabbaabaaaba
aabbabbbbbaab
abbabaaabbbbbbb
bbbbbabbb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
bccca
ccabcacabcab
abbaababbbba
cccaacbbbbcb
aaaa
bbaaaaaaabababab
bbabbabaaca
aaaaaaaaaaaaaa
bbcb
bababaaabbb
aaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
bbbaaababaaa
caa
aaaaaaaaaaaaaaaaaa
aabbabbbbba
aaaaaaaaaaaaaaaaaaaaaaaaaa
abaccacc
aaaaaaaaaaaaaa
acc
cccbacaaa
aaababbba
aa
b
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
a
aaa
a
aabaaaabbaaaa
bbabbbababbbbb
b
bbaabaaacbab
aaaaaa
aaaa
bbabaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
cba
aaaaaaaaaaaa
aaaaaaaaaaaaaaaa
ababbabbabbbb
aaaaaaaaaaaaaaaaaaaaaaaaa
cabbccb
baababbbabaa
aabbb
acb
bbbbb
aababbaabbabbab
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
baababaabaaba
aaaaaaaa
aaaaaaaa
aaaaaaaaaaaaa
bbabbbaaababaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
abbaabaabbbaaaba
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
abbbabaabababa
aba
aaaaaaaaaaaaaaaaaaaaaaa
c
baa
aaaaaaaaaaa
babbbbbbbbbaab
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaabcbab
aaaaaaaa
aaabb
bbabaabaccab
aaaaaaaaaaaaaa
bccabaacbccb
aababbabbab
aaaaa
aabbcba
aaaaaaaaa
aaaaaaaaaaaaaaaaaaa
aabbbaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
aabbabaababa
cabbcc
bbbaaa
aaaaaaaaaaaaaaaaaaaaaa
babbaababbababb
a
bbbbaabbbaabab
a
aaaaaaaaaaaaaaaaaaaaaaaa
babbaabbbbabbbab
bbaabab
aaaaaaaaaaaaaaa
ababbbaabaabaa
bccacabaaab
baabbbbabbbabbbb
abbabbaa
aaaaaaaaaaa
ababaaaaababbabbabb
babababbbaaababaaa
aabbaabbaabbbbbba
cc
baa
aaaaaaaaaaaaaa
aba
bbabcaa
baaaaabbabbbbaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
babbbbab
abaaaaabaabbbaaa
aaaaaaaaaa
abab
ba
cbab
bb
aa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aa
abbaab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbba
bbbaaaaaaaaabaab
baaaaaaba
bbcbcacbaccc
aaaaaaa
bc
aabbb
aaaababbabbaaabb
babbb
bbaaaab
cacbbcabcc
ba
aaaaaaaaaaaaaa
babbbbabaaababababa
bbbbaa
aaabbababaaaaa
ababaaaa
aaaaaaaaaaaaaaa
aaaaaaaaaaaa
aababbbabaabababba
aaaaaaaa
aaaaaaaaab
baaaabababbaabbaab
aaabbbabbbbbaaabbba
abaaabbbaaaaab
bbbaababbbbabbbaa
babbbba
bbababaa
abbabbaaaba
bbccbcbbc
bbcbbcbabcba
bbaaababaaa
aaababaaab
aaaaaaaaaaaaaaaaa
acbbcbacca
aaaaaaaa
bbcbabbaab
aaaaaaa
ab
aabaabbaaa
aaaaaaa
aabaaaababaabb
aaa
aaaaaaaaaaaaaaaaaaaa
bbbaaaabaabaaba
aaaaaaa
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaa
a
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaa
aaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
bbbbaababaaaaaabab
bbabababaaaaabaaaaba
aaa
aaaaaaaaa
baabbbbbaab
abbbaabb
aabbbabbabaaaabb
bacacbc
babababbbaaabab
aaababab
abaaaabbbbaabbba
aaaaaaaaaaaaaaaaaaaaaaaaaa
bbabbaaabbbaabbaa
bbbaabababb
bbaba
abbabbbbbaaaabb
acbaa
baabbbba
ca
aaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
babbbbbaabbabbabbb
aaaaaaaaaaaaaaaaaaaaaa
ccacacccbbab
bababaabaaabbb
aaaaaaaaaaaaa
aabbcaccabb
abbabba
aaaaabbababaaaaaaa
aabbbaabababb
ccabacaacbc
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaa
baaab
b
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaa
bbbbabbbbba
aaaaaaaaaaaaaaaaaaaaaaaaaa
bbabbabbbbbbbb
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
babbacab
bbb
ab
aaaaaaaaaaaaaaaaaaa
aabbbaababbbabaaba
bbbbaaaaaaababab
bcbbb
a
baaabbba
bbaaabaaaaba
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaa
bbaaababaaa
bbaabbaabaabaabb
a
ba
aaaaaaaaaaaaaaaaaaaa
baabaab
abbbbbaaaba
aaaabbbabbb
aaaaaaaa
cc
aaaaaaaaaaaaaaaa
bbbbababba
bccbacaacaab
aaa
aaab
aaaaaa
abbbbbaaaabbbbb
bababbaabbaab
aaaaabaabbbbaaabbaa
aaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
abaab
cc
bbbbbaba
bbbabaaaaa
bbaabbbabbab
baaabbabbb
baaabbbaaaababbba
a
baaab
bbababbbababbbabb
baabbaab
aaaaaaaaaaaaaaaaaaaaaaaa
cbbaac
bbababbbbbbabaaa
aaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaa
cbbbccb
aaaaaaaaaaaaaaaaaaa
aab
aaabbbabaabb
abaacabb
abbbbbabbb
aaaaaaaaaaaaaaaaaaaa
bbababaaaabbbaba
cb
babbbbaaaabbaaaabb
aaaaaaaaaaaaaaaa
ba
abcc
aaaaaaaaa
aaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
aaa
abaaaabbbbaba
babaabbbaaaabab
cbcab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbaaaabbaabab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
bababaabaababbaa
bacaaacbbca
aabaababbbabaa
aababbaaabbbaabbba
bbabbabaaaa
bab
aaaaaaaaaaaaaaaaa
abbbaabbbaababababab
bbbbbabbababa
abaabbbbaabbbaabba
a
bbbaabababbbaabaa
aaaaaa
ba
aaaaaaaaaa
bbaaaa
cbbcccaac
babaabababaaaaaab
baaaabaaaa
bbbabaab
baaaaa
ababababbbaaa
baca
aaaaaaaaaaaaaaaaaaaaaaaaaa
bbabbbabbaabbb
baabcc
aaaaaaaaaaaaaaaaaaaa
a
abababaabba
aaaaaaaaaaaaaaaaaaaaaaaaa
aaabbba
bbaa
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaa
babbbabbabaaa
abaaaabaaaab
babbbaaaabbabbaabaa
aaaaa
babbaa
aabbbbbaaaaa
baaaba
bbabaabbaaa
aabbb
aaa
acba
aaaaaaaaaaaaaaaaaaaaaaaaaaa
bbaababbaababb
aaaaaaaaaaaaaaaaaaa
bb
aaababbbabbbbab
abbb
baaababbbaabaaaabbab
aabababbaabbaabaa
aaaaaaaaaa
babbab
caabac
bbbbccaa
aaaaaaaaaaaaaaaaaaaaa
aabcaac
babbbaab
bab
aaaaaaa
bbbabbbbbaaaabbbabb
aaaaaaaaaaaaaaaaaaaaaaaaa
cccbc
aaaaaaaaaaaaaaaaa
aaa
bab
aabba
cabaabbbb
cabaac
cbaca
bbba
aaaaaa
aabaa
ccbbcbc
abcccbb
aabaaaaabbababbabbba
aaaaaaaaaaaaaaaaaaaa
bbbabbbabbbabbaabb
bbabaaaba
bbabbbbbbaaaaaaab
bbaaaabbaabba
babbbababaabbbbabb
bababcac
bb
a
bbaabbab
aabcacccbab
aaaaaaa
ccbbacc
aaaaaaaaaaaaaaaa
aaabb
aabbaab
aaaaaaaaaaaaaaaaa
aaaaaaaa
bbabbbababaabb
aaaaaaaaaaaaaa
ca
abbaaaabababbbb
abaabbb
ca
abaaabb
aaaaaaaaaaaaaaaaaaaaaaaaaaa
abbaabbbabaabbbab
baabab
aabaa
babbbba
acbacbcbcaa
aaaaaaaaaaaaaaaaaaaaaa
baaaabbbbbbabaaa
abbbaaba
aaabab
caca
aabbbbabaabbbaaaabb
a
aba
bbaaa
aa
abbabababbaaabbba
baabbabababaaabbbba
aaaa
aaaaaaaaaaaaaaaaaa
bbbbaabbbbbaa
abbaabbaabbaabbba
babb
abbbabbbbaaaabba
aaaaaaaaaaaa
aa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
aab
aaaaaaaaaaaaa
aabbbaca
aaaaaaa
babbbababbbbbaa
bbaabababb
bababaab
abaabba
bbababaa
aaaaaaaaaaaaaaaa
abbb
aaaaaaaa
bbbacbaaac
aaaab
aaaaaaaaaaaaaaaaaaaaaaa
aabababba
a
baa
aaabbabbaaba
aaaaaaaaaaaaaaaaaaaa
abbbabbbb
aaaaaaaaaaaaaaaaaaaaaaaaaaa
bbbb
abbcbcbbcab
cbabbcbb
aaabaaaaabb
aaabb
baba
cbc
aaa
aaaaaaaaaa
aaa
bbaabaabbbaa
baaabbabbabbabbabbba
abccaacbabb
aaaaaaaaaa
baaaabbaaa
abacaabcb
aabbabbaaabba
aaaaab
aaaaaaaaaaaaaaaaaaaaaaaaaaaaa
a
cbcaccabaaba
bbaabbaabaabbabaaab
aaaaaaaaaa
aaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
abbbbab
abaaaaababbabbbabbba
abcbc
aaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
abaaabaabaabaaaabbb
aaa
aaaa
bbacba
aaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaa
abaabbbaaaabb
a
aaaaaaaaaaaaa
aaaaaa
bbbbabaa
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
b
bbaaabbababb
aaaaaaaaaaaaaaaaaaa
bbbbbbabaaa
aaabababaaaa
ba
a
abbbba
caabbbbcba
aaaaaaaaaaaaaaaaaaaaa
cccaccc
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaa
abaa
aaaaaa
ab
abaaaaabab
baaaba
bbaaaaaabaa
bbbabbaab
baabbbbabbbabbbabbaa
abbabbbbb
aabbabbbbbbababbaba
aaaaa
bbbabbabaaa
b
bbabba
aabbbababaaabababab
a
aa
aaaaaaaaaaaaaaaaa
bb
aaaaaaaaaaaaaaa
aabaaaabaaaa
aa
cccacbcac
aaaaaaaaa
aaaaaaabbbbaabbbb
aaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaa
b
aababbababbbbbbabaaa
babaabbab
c
aaaaaaaaaaaaaaaaa
cbcccabcbab
aabacbcabca
bbaaa
abaaa
aaaaaaaaaaa
aaaaaaaaaaaaa
aaaaaaa
baabbaabbabbaabaaa
aaaaaaaaaaaa
aaaabbbab
bbbbabaaaabaaabaaab
accaac
b
bbbbbbbbaab
a
baaa
aaaaaaaaaaaaaaaaaaaaaa
aaaaaaaa
aaaaaaaaaaaaaaaaaaaa
bbaabbbaba
baaaaabaabbbaaa
bbabaabbbbbabbb
aaaaaaaaaaaaaa
baaaabbbbbabbaaba
bbaababb
b
aba
ccbabcab
aaaaaaaaaaaaaaaaaaaaa
a
ccc
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
bbbbababb
bbbbabaaaabbb
aaaaaa
aaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
aacaaabcbbc
cbaacac
aabaaaabbbbabaab
accccabbcccc
aa
aaaaaaaaaaaa
baa
ab
aaaaaaaaaaaaaaaaaaaaaaaa
baaaaa
bbababaaaaabbaaabb
aaba
bbaabbb
bbbaaabbbc
aaaaa
bbbb
babcabaa
babbcbaa
a
aaa
aaaaaaaaaaaaaaaaaaaaaaa
bbbbaaaabbbabb
ba
bbc
babbbabbab
aaaaaaaaaaaaaaaa
aabaaaa
babaaababababaaaaabb
bababbbaabbabb
ab
bbbaaaabbaabb
abba
bbbbaa
abb
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
ba
aaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aa
aab
aaaaaaaaaaaaaaaaaaaaaaaa
acbaa
aaaaaaaaaa
bababbabb
baabababaaaaaa
bbababbbbbbabaaaabb
aaaaaaaaaaaaaaaaaaaaaa
babbbbbbbbaab
baab
ba
aaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
abbaaabbaaaaaab
abcb
aaaaaaaaaaaaaaaaa
aaaaaaaaaaaaa
bababaabbbbabb
aabbbaaaaabababba
aabaaa
bbabaaabab
bccabcb
bbabbbbabbb
cbcba
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
bba
aaaaaaaa
babbaabbbba
bbbaaababbababb
bbaabbbaababab
aaaabbbbaa
ba
bbababaaabbbb
abbbbaab
abbbb
bbbbaaa
abababaaaaaaaa
aabaabbaaabbbaaa
aaa
aaba
aabbbbbbb
babccccaba
abb
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
bbbababbabaaabb
baaababababaaaaabb
babbaaabbbb
bbaabbabababaaabbbba
aaaabcb
abaaacaaabca
aaaaaaaa
bbbb
cbcbaababbb
aaaaaaaaaaaaa
aaaaaaaaaaaaaaa
abaaabbabaaaaa
cb
acaba
cabbcbcabbcb
abbbbbbabaaabaabbbab
caaca
aaaaaaaa
baabbaabbbaabaabbab
a
babbbbabbbaab
abbaabaa
aaaaaaaaaaaa
aaaabbababaaaaaaa
babababaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaa
bbcbbbabbaa
aaa
aaab
aaabbbaaaababbbaab
aaaaaaaaaaaaaaaaaaaaaaaaaa
aaaabaabaaaaaaaaa
aaaaaaaaaaaaaaaaaaa
baabaababb
aaaaaaaaaaaaaaaaaaaa
bababbaabbaaba
abbbab
a
bbbcb
babaababbbaabaabaabb
aaaa
bababbbbbbaba
baaaa
aa
aaaabaabaaa
aaaaaaaaabbbbab
aaaaaaaaaaaaaaaaaa
ba
aabaaabaca
babbcabb
aaaaaaaa
aaaaa
abcababbccbc
aaaaaaaaaaaaaaa
aaa
baaa
aaa
ccbbb
bbabbbaaaababababaaa
cbabccc
aaaaa
aaaabbabbbaaaabb
baabcbababa
bcacc
bacbb
abcbaacbcb
aaaaaaaaaaaaa
bbbaa
aabaaaaabb
cbbcccbaabcc
cca
bbaabbabb
ababbaab
aaaaabbbbaabbbbaa
bcabca
ab
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaa
babbbaa
a
abbbbbbbbbaa
baabaab
aaaaaaaaaaaaaa
bbabbbabbbabbaabbbba
bbccba
aaaaaa
baaab
baca
bbbbbbba
aaaaaaa
aaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaa
aabaaba
baaa
baaaaa
aaccaca
aaaa
accb
bbabbbbbbb
abbabbabaaaaabbbbb
aaaaa
aabbabbaaabbabbaabab
baba
abbaaab
babaaaaabbaaab
aaaaaaaaa
bcbc
bcacbacbcac
baaa
baabaaabbbbaaaaba
ababbb
bbbbaaaabba
abaabaac
aaabbab
ba
bababbabbbabbbbbaba
aaaa
bbbc
aab
bcbbcbbb
a
abbabbbbabaabaa
ccbaabbcac
aacabcbabca
a
aaaaaaaaaaaaaaaaaaaaaaaaaaa
aabbaabbaaaaaabaaa
abbabbbabbbabbaab
aaaaaaaaaaaaaaaaaaaaaaa
bbbbbbbabbabaaaaa
aaa
abab
bbaaabbbababba
ccbabb
baabaaababaabbabb
aaaaaaaaaa
bbabbbabbab
aaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaa
abbccbaaba
aa
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
cacccccbabcc
baabaaababbbabbbbabb
bb
abbaabaabbb
aaaaaaaaaaaaaaaaaaaaaaaaaaa
abbaaaa
bb
abbaabaaababaa
aaaaaaaaaaaaaaaa
accabb
a
aaaaabaaabbbbaaaaabb
aaaaaaaaaaaaaaaaaaaaa
abbabbaaabbabab
baaabcaa
bbabba
baa
aaaaaaaaaaaaaaaaaaaaaaa
babb
ab
acacacaabbbb
aaaaaaaaaaaaaaa
aaa
c
aaaaa
aaccabcca
aaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaa
cabacbab
abbbabaabaaaaaaaba
bababbaab
caaabaacccc
aaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
accbabab
aaaaaaaaaaaa
baaaaabaaab
baab
abbbcaaac
aaaaaaaaaaaaa
bacbccaccaac
aaaaaaaaaaaaaaaaaaaaaaa
baaaaaaaaaa
aaaaaabbbabbbb
abbbabbbb
aaaaaaaaaaaaaaaaaaaaaaaa
bbaaabaababbba
bb
aaaccabcbbcc
aaaaaaa
cbccbcbccbbc
aaabaababbbabaaba
aabbbbaab
aaaaaaaaaaaaaaaaaa
bbabbabab
aa
cacaacb
c
aabaaba
aabbbaaababaaaababa
aabaaaabbbaaab
aabaabaabaab
aaaaaaaaaaa
aaaaaaaaaaaaaaaa
aaaaaaa
a
aabbbabbabaaaabba
ba
babaaaaabaabababbba
aaaababa
abbabbbab
babaaaabb
bbbbbabbabaaaaabab
aaaabaabbbaa
aaaaaaaaaa
babaaabababaaabbbbaa
b
bababaaabbbbababa
a
abab
babaabbabbb
babbbaabb
aaaaaa
aaaaaaaaaaa
abbaabbabbbbabbbaaab
abaabcca
aaaaaaaa
aaaaaaaaaaaaa
bbababaaabbb
aa
aabbbbbbbab
bcb
b
bbabbbabbabaaaba
bbaabbbabaabaa
aaaaaaaaaaaaaaaaaaaaaaaa
aaabababbbbbbaabbba
aabaabaabba
bbabcbccc
aaaaaaaaaaaaaaa
aaa
aa
abaaaabaaaabaab
aaaaaaaaaaaaa
abbbabaaba
b
bbcbbbab
aaabbababa
baba
aaabbab
aaaaaaaaaaaa
accbaaaabc
baaba
aaaaaaaaaaaaaaaaaaaaaaa
bbbbbbbbbbb
aaa
aaaaa
bbbaa
aaaaaaaaaaa
aabbb
babaabbaaaabbabbaa
babaaabbbbababb
bababbbab
aaaaaaaaaabaaaaba
bbbbbbbbabba
baabbabbabbbaababbbb
babaabbbb
aaabaabaa
bababaaaabbb
aaaaaaaaaaaaaaaaaaaaaaaaa
acbc
bbbbaabaa
bbcba
abaaaaabbabaaaaab
aaabcbaabc
aaaaaaaaaaaaaabaaa
aaaaaaaaaaaaaaaaa
ababbbaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaa
aabbaaaabba
abaabbbaaaaaaaaabaab
aaaaaaaaaaaaaaaaaaa
aaaaaaa
ababbaaabbbb
aaaaaaaaaaaaaa
babbbaaaabbabbaaba
bbaaaab
aaaa
aaa
bbbabbbaababbbb
bbabbb
abaabbbabbbababa
aaabbbaaabb
aaaaaaaaaaaaaaaaaaaaaaaaaa
aab
baabbbaaabababbab
abb
bcacc
aaaaaaa
abbabbab
babbababa
a
cc
aaaaaa
aabaab
aa
bbbbbabbabaaaaaba
cacaab
bbbbbbaabbaabaabb
abbababbaababbabaaaa
aaaa
aba
aaa
bbbbbbababb
bbbbbaababbbabb
aa
bcbabbccbb
cbabc
a
baaaabababb
aaaaaa
aaaaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaa
abbaabaaaba
aaaaaaaa
baaaabaaa
cabbccbbaca
a
aaaababababaaaa
baabcabbbaa
bbc
cbab
bbcbcba
aaaaaaaaaaaaaaaaaaaa
aabb
aaaaaaaaaaaaaaaaaa
babbbbaaaabaabab
baaaabaaaaa
aaaaaaaaaaaaaa
a
babbbb
c
abaabb
aaaaaaaaaaaaaaaaaaa
bbaaaabaaabaabbbba
abab
bbbabbbababbb
baabba
abbbbaac
caaab
aaaaaaaaaaaaaaaaaaaaa
bbbbaabbbabaabaaaaaa
abbaabbaabaabaa
aabbbbbbbbbbbb
abaaaabbbbaabbba
abbba
aaaaaaaaaaaaaaaaaaaaaa
abbaaba
aaaaaaaaaaaa
abbabb
abaababbaabba
abbbabbb
acbba
bbabacaca
baaaabbbbabbbb
aaaaaaaaaaaa
aaaaaaaaaaaaaaaaaaaaaaaaaaaa
abcaccb
babaaaaab
aaaccaca
abaabab
aabaabbbababaabab
bbbabaabaab
c
cabbbaaacccc
aaaaaaaaaaaaaaaaaaaaaaaaa
bababaaaaabaaa
bbccc
acbbabcacca
```

```expected hidden
0
29
618698
17424
1
2
618279
618226
0
618122
618173
109446
1
642342
15986
2
618519
5
48487
2
617399
618871
0
617495
47365
3
623902
18440
14959
15161
0
200845
47366
642342
617687
618871
618279
1
0
0
2
11
47366
623902
0
617591
689708
10
617879
618071
617975
2
1
617927
618385
0
37
0
618698
618447
0
617591
1
799155
0
3
62081
109446
11
618519
617495
2
3
617399
2
799155
0
623902
13
2
0
618122
3
18440
1162
3
0
3
623902
618226
1
0
3
10205
617831
618519
617543
5
4244
618871
34510
2
623902
7
617543
0
72
0
17424
36624
40
3
799155
618173
16
618519
4296
618698
14
618071
617447
42911
2
5
18
2
618871
66
618122
1
109446
1
799155
1
3
618122
617399
617783
0
799155
15
42911
7
617831
618519
0
0
642342
3
618173
19
1
0
617687
2
5
618023
799155
7
200845
0
617543
1
7
0
617975
91398
63
618698
12580
3
618279
799155
617495
799155
0
2
200845
799155
0
617975
617831
1
2
1
35907
617975
0
109446
617927
0
642342
0
617927
799155
617447
618447
618023
3
17454
618279
618173
7
2
1
0
109446
0
1
48487
617927
9473
68
200845
617735
617399
8614
1
7
618594
1
22
618698
0
1
80
2
1
0
618447
3
19
3
0
0
799155
617591
617495
0
2
617399
3
0
0
0
618447
34188
1
42911
617831
1397
200845
617543
689708
5733
5031
617975
623902
642342
3
617783
3
3
618023
0
48487
15
39
618519
0
2
13808
109447
8883
618023
618594
31
1
1
617447
618332
0
2
618071
3
0
91398
618071
2
44
20
0
1
91398
48487
1
109447
618871
2
19
29235
1
617399
617399
200845
642342
4289
8
618023
0
2
617879
4
617687
799155
618385
36593
1
62081
0
0
15986
0
1
200845
68
617447
799155
618173
91398
36593
618332
0
0
80
1
618447
3
0
618023
2375
0
0
2
8783
618071
617831
5
25457
618594
689708
28925
0
799155
618594
617639
1
618594
2374
27
1
0
66535
1
14
0
0
0
0
617879
4
618332
618023
10
0
23
39
689708
17454
48487
799155
5
60
8818
0
0
8
617639
0
8
200845
2
618071
617735
1
29235
9519
1
617831
618447
15161
0
617735
617687
618871
1
10205
617783
4
0
8
618071
617543
618519
617687
12939
6
1
2
618279
3
2
7
617879
1
109447
5
0
47366
617543
0
1
617735
36624
10722
618385
617879
617399
11
7358
109446
2
617975
618279
2
2
3
1
618871
617591
0
0
15
36593
0
618447
799155
0
0
0
13
47365
1
0
0
1
1
618023
617639
0
642342
8
15986
0
4
623902
617879
3
1
617735
617399
1
1
618385
617783
1
1
0
617639
618071
618023
0
15252
617495
2
0
2
0
618447
689708
0
0
618385
5031
1
618279
0
618122
618023
0
618122
0
617495
28925
7241
2
617639
2
9439
689708
618871
618279
91398
3
617495
0
15852
0
53
4
3
200845
617495
25457
0
35907
617447
689708
0
0
617879
618332
1
109447
7274
8814
618226
42911
23
46
0
42911
617927
618173
5
2375
617783
642342
3
617399
0
91398
6
617495
618594
617399
15252
618447
8
617975
200845
0
42911
618447
618332
29942
618447
2
2
0
617735
618447
1
31
8674
7
618023
1
13808
0
0
1
618871
618173
22
642342
1
617783
0
623902
617831
617495
0
618447
642342
8
1
799155
0
0
16
0
4
11
617399
1
1
618519
0
21
16
618122
799155
0
642342
0
2
10648
2217
0
5
623902
618122
618871
8960
0
0
13744
3
0
618279
59
3
16
623902
689708
1
0
109447
2
0
0
0
623902
71
3
0
642342
617591
617639
0
64
47366
10071
20
0
617639
618519
618447
617495
15079
2
0
5
642342
618279
3
0
2
618698
200845
618279
1
0
617783
66535
0
3
0
618226
1
42911
47366
689708
617639
10
2141
17
116
3
18440
618332
4
799155
0
3
0
149
3
1
617879
618226
618519
1
1
618071
200845
2
0
11
7
618519
0
47365
173
799155
0
618594
0
618226
8830
16
8938
0
2
7
2
18440
0
618071
3
19612
617591
35
618279
8
618594
1
0
2
1
149
618023
617543
4
0
10717
2
618698
1
12580
2
1
0
66535
1
3
7
0
618594
618385
29911
18
617543
6
143
618122
689708
0
200845
0
200845
689708
0
0
618071
15079
0
618332
0
0
0
3
0
618519
0
0
23
5
618173
799155
48487
53
14959
1
689708
48487
617879
91398
2
4
0
618871
35
0
91398
22
69
2
34290
617927
1
617543
1
618385
51
799155
17454
3
2
799155
0
14
617735
1
4
799155
200845
0
12
3
15986
0
799155
642342
42
799155
2
0
618226
617543
618519
30748
0
618173
0
66535
1
1
4858
5733
642342
1
617591
1
618698
2
617591
618023
7
617639
0
618332
91398
799155
0
799155
15
0
1
1
618594
0
3
0
0
200845
3
12
3
18440
109446
62081
42
0
3
1
617879
2
109447
1
0
9468
617687
2
0
8745
618122
1
2
109447
618071
618698
617783
1
689708
16
1
618447
618698
8783
0
618122
6
0
1
0
0
2
67
689708
623902
2
0
13409
109446
0
3
2
42911
0
617879
5
0
21
60
0
29911
34367
618071
15252
4
618594
642342
618122
36624
617447
1
2
618447
0
2
0
1
42911
617639
0
2
0
5
618698
48
617927
1
0
618447
0
618173
4333
2
3
617543
623902
618871
617591
1
618279
109446
47366
35907
47365
618122
0
0
39
799155
15
617639
91398
0
799155
109446
109446
115
617975
618023
1
617831
4258
7
0
617879
618279
0
623902
0
36593
618594
35
618447
617495
618698
1
642342
18440
12823
1
617399
28
799155
17424
3
618594
1
642342
4789
17
618023
618871
617975
799155
3
120
22553
0
617783
0
9
0
23
618122
2
1
2
1
617687
0
0
15852
0
7248
618447
642342
3
5688
623902
618023
47365
618226
3
617639
618519
0
617591
3
2
0
0
3
618447
617687
76
0
2
623902
623902
618122
0
67
11183
1
618279
4858
0
2
200845
3
200845
9398
6
618122
0
0
200845
0
120
618173
618071
642342
1
0
618385
200845
2
617927
3
618023
0
618871
618385
2
66
12580
2
47366
4
3
2
2
617735
642342
3
3
617831
0
617495
1
5
618594
642342
0
617591
17424
2
23
617543
1
2
4
4
68
617495
0
0
2173
618871
2
0
2245
618447
618279
200845
0
617879
617735
0
1
91398
623902
0
6
0
0
200845
8674
618698
0
4
3
617735
618279
618447
0
109447
3
0
617543
4
1
2
42911
13
80
0
1
1
618071
3
617927
618871
2
618122
0
617687
0
617687
1
0
1
1
109446
3
618279
3
0
0
0
1
11
1
15161
2
1
41
109447
0
0
19
22553
17454
12580
2
2233
0
17
15968
200845
0
642342
109446
623902
617927
91398
0
25457
0
66535
799155
617591
617831
6
799155
62081
618698
5
47366
1187
618385
0
5
689708
66535
34
3
0
617879
0
617783
1
6
0
13
22553
0
617687
3
5
134
27
109447
3
3
0
617735
1193
0
0
617927
0
0
3
0
1
617831
0
1397
0
618519
0
617543
8
617639
618023
109447
618226
2
8853
0
3
617927
618385
1
617495
689708
48487
200845
617495
0
617927
617447
617447
2
689708
4238
9437
5
617399
618519
618447
91398
7248
642342
4357
0
200845
618226
23500
0
7
4357
2
623902
623902
8635
7145
8
0
618447
42911
47365
7248
1
9468
799155
1
618279
618519
42911
617591
618226
0
10648
618279
618519
7389
47366
62
0
618698
689708
617399
642342
109447
618226
617543
30
0
1
0
0
618071
617975
0
30748
3
0
34
10663
1
0
10205
3
15281
0
29942
25487
799155
3
72
91398
0
799155
3
4
618447
46
4748
623902
1
0
3
1
0
2
0
5
617735
36624
618023
617591
0
0
71
0
1
6
200845
134
0
1
149
0
2233
617927
0
2
617735
618871
62
0
0
618332
617687
618226
618071
799155
7125
0
0
0
617879
109446
618594
5636
3
0
618447
617735
618226
799155
1
0
13821
0
4
0
0
0
618279
0
2
29942
4
77
2
3
0
618332
1
617687
4250
0
18440
8814
1
8
1
618698
7274
3
0
0
617975
0
618071
1
0
3
19
617543
0
5644
0
25457
1
689708
9
0
618023
0
0
617639
200845
42911
617783
618226
0
0
618871
0
618122
618023
618122
689708
618519
91398
14
617543
0
5635
618871
109446
1
0
1
617879
617543
0
35907
617687
4743
0
3
0
617495
42911
618173
2
3
7
52
0
617543
1
689708
0
0
14
618071
1
618071
7
1
0
42911
20
0
2
0
618871
9
799155
617783
0
12
0
689708
618447
0
42911
1
25
618332
109446
617879
1
1
4
617783
1
0
8883
618332
618519
799155
799155
120
0
618871
617639
0
1173
200845
22
0
3
9519
799155
2
1
109447
618122
642342
0
13821
29942
618279
26
4304
1
1397
3
5
0
109447
200845
2
618226
3
0
9
617831
2
0
618332
15161
0
623902
0
3
799155
617447
623902
617591
617783
109447
1
0
618023
617687
0
11
3
5
617927
799155
617735
618279
35907
13409
2
2
1
5
617783
2374
0
3
2
17454
62081
59
618332
12580
0
618122
0
2
16
3
617495
0
2
2233
617975
0
642342
799155
1
28
67
618173
10
618332
0
1
12580
2245
617975
8
109446
200845
0
1
618226
200845
34510
0
618385
91398
618279
2
0
0
8
617447
642342
3
617495
15281
617879
7
618332
0
0
617639
0
689708
617975
617783
0
617783
0
0
617495
135
0
29235
799155
618332
617399
617639
799155
1
3
618385
15968
7
1
3
617447
7
52
91398
689708
3
617447
2
91398
51
23
618279
618122
1
618594
6
0
10
618447
2375
13
617879
143
0
689708
617975
20
1
617975
5031
618385
642342
2
16
13
0
4467
0
0
141
617927
617927
618122
6
618594
618332
18440
617975
2375
1
618279
25487
5
623902
26
0
617495
2
618173
10
0
28925
2
617879
617783
799155
623902
799155
618279
79
0
4
2
618023
3
1
0
618023
799155
7
28
617831
109446
37
8853
0
623902
2
618698
0
618447
3
0
623902
3
0
18
2
1
12580
1
8594
91398
799155
617639
109447
6
2
689708
42911
8745
617399
0
618279
2233
618385
623902
35907
109447
2
13973
617447
37
104
35
0
617687
618173
1
1
618594
618173
0
618122
3
617735
617639
0
44
799155
34290
28925
617447
623902
2
1
0
0
623902
4
0
0
617879
617591
15
617447
0
33
0
2374
617543
8668
0
618071
1
0
10
617447
17424
1
618023
0
617399
200845
617495
617495
1210
1
618173
0
4467
623902
617399
0
2
618385
689708
618173
4
617735
15986
0
16
2
1
618071
3
2
0
618332
0
1
618871
618226
91398
689708
4
2
2
16
617447
617975
617591
0
0
3
0
623902
0
0
618173
0
7
618226
617927
7
0
617975
7
617591
0
618173
0
0
16
689708
200845
617495
799155
642342
799155
1
3
200845
0
618698
623902
38
617687
0
618279
618071
1
617639
0
4
2375
0
34510
1
617831
617591
4
618519
618519
618226
2
617687
2
617591
618023
3
66535
617735
0
47366
618332
2
617543
0
618519
4515
0
618173
0
4
618871
0
618447
617927
2173
617495
618023
1
0
134
617783
3
799155
3
799155
617687
2
63
618122
4
0
3
35
618332
2
3
1
0
47366
618173
66535
0
0
617399
1165
3
618385
36593
109447
0
91398
689708
617399
689708
10717
617399
12580
2
15
0
618594
0
2375
1
10205
57
0
109447
618173
0
141
3
60
618122
618279
2
618519
62
1
3
3
2
1188
42
2
0
0
9
10
618023
0
618519
0
618594
109446
11
618594
1
642342
617879
1
618594
617735
617447
642342
799155
617591
618698
618226
618023
1
2
642342
618447
5
2126
1
0
3
33
1
617591
1
3
5875
1
0
16
0
617879
617831
1
617783
0
1
618226
0
9473
3
2
0
617543
618871
13409
200845
617735
618447
7
617591
2
617495
0
48487
109446
617927
1
0
0
799155
37
0
617495
617831
9
3
799155
109447
617879
8668
2
10
618519
0
618071
7
0
642342
18440
618698
1
3
1
618173
617399
15968
0
36
12
2
8
3
799155
13409
1
10628
617687
0
3
617927
617687
618332
0
617927
47365
9
0
8
617879
2
0
1
618071
109447
0
618447
618023
617687
642342
1
3
0
617399
6
617399
1
0
3
1
7
62081
618023
1
2
1
799155
3
618698
109447
618385
125
0
3
4741
34
173
3
0
617591
4
0
617879
799155
5
617639
72
17424
617735
617975
3
4731
1
618871
91
4
9043
1
2375
642342
0
617543
3
617927
91398
1
12580
1
3
618385
15161
0
0
617831
0
26
62081
618594
2
617639
0
618023
642342
62081
15079
0
0
0
12580
618698
22553
0
0
1
617879
2
14
1
1
3
0
91398
799155
30
0
618594
0
618071
4515
10658
618023
618519
6
618173
0
1
53
0
62
617543
1
7241
22553
1188
0
617783
2
38
117
0
1
799155
66535
4467
689708
1
1
623902
617975
2
2
25457
2
618279
689708
617447
47365
618226
0
618594
2
9
32
63
42
618071
12580
618519
0
5031
617735
14
799155
47366
8
617879
26
617543
35907
0
0
5
4515
36624
0
642342
618385
642342
2
0
0
618385
7
0
3
173
617447
799155
0
3
618385
618173
617495
1193
2
0
618122
618023
3
642342
623902
0
618447
617783
4
799155
618226
618698
35
617639
617639
617591
200845
1
617927
10
8
109447
799155
1254
0
617831
0
617639
618698
29942
618698
109446
8
9043
6
14
2
19
1
618871
7
200845
9519
2
799155
689708
618023
91398
618122
4734
689708
0
618447
1
618385
617783
200845
3
13
0
618023
0
0
4467
13973
618332
618226
618594
1
618279
26
0
0
200845
13
799155
18440
617783
618519
617879
6
3
3
618173
1
39
200845
66535
0
617831
799155
0
617735
618023
11
2
618698
618871
617687
0
0
1
0
689708
618279
47366
109446
617687
173
3
29911
2164
0
618871
35907
0
0
799155
642342
617735
2
109447
0
10
618071
4808
0
1
109446
2
30331
141
42911
617399
109447
618447
617543
689708
47365
617687
0
618385
19
5
2
617783
3
28925
109447
617783
617639
617927
0
0
618023
618226
3
1
13821
5
0
1149
0
617735
617495
42911
618519
4
2
4
14
109447
2
33
1397
65
7
3
642342
29911
23
0
42911
617495
1
0
5
1
0
0
618519
35907
0
618226
618122
2
0
0
0
1
0
618519
1
799155
2
29
618279
3
4
617927
617975
0
642342
18440
3
617591
1
617927
4
617879
3
8950
799155
0
1
623902
3
5031
689708
3
3
617975
109447
0
0
618519
618871
0
618122
642342
18440
642342
0
1
0
618871
1
0
0
0
0
618226
2374
8
0
0
22
23
1
0
109446
617735
617975
60
799155
3
8668
618173
3
0
618698
13409
0
47
618594
617831
617783
8670
18440
173
0
623902
0
15
1
618871
1
36624
4289
4
618447
0
0
18440
3
112
6
0
61
109447
2
623902
0
47365
0
799155
1
0
0
799155
617543
3
1
617735
2
642342
36593
1
0
2
618385
9
618332
617495
618023
618122
0
689708
617399
0
1
91398
2
617543
44
91398
2
618071
0
799155
0
617831
1
0
9519
47366
617735
25457
109446
0
618122
642342
0
618871
0
618594
617687
0
1
15
0
617735
618173
617639
617591
0
618279
7
28925
0
618226
0
617735
53
4
26
617687
3
91398
0
618594
0
2
23
617975
12
689708
0
0
8670
2
3
8585
618332
618071
618594
799155
1
109447
0
35
35
21
2
8
618385
1
200845
1
799155
36593
5
12
618698
618332
1
0
618519
618226
2
689708
7
0
200845
2
2
617687
1
13
0
618122
642342
689708
2
618226
11
200845
0
7
36624
61
618279
0
15986
617735
34167
642342
618871
2374
618332
2375
1
3
10
2
3
1
15
26
8
617639
0
20
0
0
0
14
618023
4
617591
8
2
617927
618594
2
618173
1
57
623902
642342
1
10093
2
3
617591
47365
1
42911
0
618594
9438
14
799155
0
618698
8732
689708
2
0
3
3
623902
66535
642342
8
1
689708
0
0
799155
3
618698
618173
617783
4
618519
4748
0
799155
2
0
0
0
0
617879
17454
617975
1
9
618173
799155
1267
0
116
617927
1
36593
2
10722
0
0
617831
1
3
10
1
11183
617783
69
618279
9541
1
8840
0
0
3
618279
617495
0
27
0
7178
3
6
0
0
617639
5
0
0
```
:::

:::exercise Rotation search {hard}
Count the positions `i` of the text `t` such that `t[i .. i + |p|)` is a **rotation** of the pattern `p` (a cyclic
shift, including `p` itself).

**Input:** `t` in compressed form, then `p` in compressed form (lowercase, `1 ≤ |p| ≤ 10⁵`, `1 ≤ |t| ≤ 10⁶`).
**Output:** one integer.

**Example:** in `t = abcabcab` with `p = cab`, the windows are `abc`, `bca`, `cab`, `abc`, `bca`, `cab`: every one
is a rotation of `cab`, so the answer is `6`. With `p = acb` it would be `0`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

std::string readCompressed() {
    int k;
    std::cin >> k;
    std::string s, piece;
    long long count;
    while (k--) {
        std::cin >> piece >> count;
        while (count--) s += piece;
    }
    return s;
}

int main() {
    std::string t = readCompressed();
    std::string p = readCompressed();
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

std::string readCompressed() {
    int k;
    std::cin >> k;
    std::string s, piece;
    long long count;
    while (k--) {
        std::cin >> piece >> count;
        while (count--) s += piece;
    }
    return s;
}

constexpr std::uint64_t MOD = (1ULL << 61) - 1;

std::uint64_t mul(std::uint64_t a, std::uint64_t b) {
    unsigned __int128 x = static_cast<unsigned __int128>(a) * b;
    std::uint64_t r = static_cast<std::uint64_t>(x & MOD) + static_cast<std::uint64_t>(x >> 61);
    if (r >= MOD) r -= MOD;
    if (r >= MOD) r -= MOD;
    return r;
}

struct Hasher {
    std::vector<std::uint64_t> h, pw;
    Hasher(const std::string& s, std::uint64_t base) : h(s.size() + 1, 0), pw(s.size() + 1, 1) {
        for (std::size_t i = 0; i < s.size(); ++i) {
            h[i + 1] = (mul(h[i], base) + static_cast<unsigned char>(s[i])) % MOD;
            pw[i + 1] = mul(pw[i], base);
        }
    }
    std::uint64_t get(std::size_t l, std::size_t r) const { return (h[r] + MOD - mul(h[l], pw[r - l])) % MOD; }
};

int main() {
    std::string t = readCompressed();
    std::string p = readCompressed();
    const std::size_t m = p.size();
    if (m > t.size()) {
        std::cout << 0 << '\n';
        return 0;
    }
    const std::uint64_t B = 1'000'003;
    Hasher hp(p + p, B), ht(t, B);
    std::vector<std::uint64_t> rotations;
    for (std::size_t i = 0; i < m; ++i) rotations.push_back(hp.get(i, i + m));   // every rotation of p
    std::sort(rotations.begin(), rotations.end());
    rotations.erase(std::unique(rotations.begin(), rotations.end()), rotations.end());
    long long count = 0;
    for (std::size_t i = 0; i + m <= t.size(); ++i)
        count += std::binary_search(rotations.begin(), rotations.end(), ht.get(i, i + m));
    std::cout << count << '\n';
}
```

```hint
The rotations of `p` are exactly the substrings of length `|p|` of `p + p` starting at `0 … |p| − 1`. Hash them all.
```

```hint
Then slide a window of length `|p|` over `t` and look each window's hash up in the (sorted, deduplicated) set of
rotation hashes. With prefix hashes, each window is `O(1)` plus the lookup.
```

```hint
Checking each window with `(p + p).find(window)` is `O(|t| · |p|)`. Use a large modulus (`2⁶¹ − 1`): with
`10⁶` windows and `10⁵` rotations, a `10⁹` modulus would make false matches likely.
```

```stdin
1
abcabcab 1
1
cab 1
```

```expected
6
```

```stdin
1
abcabcab 1
1
acb 1
```

```expected hidden
0
```

```stdin
1
ab 1
1
abc 1
```

```expected hidden
0
```

```stdin
1
a 10
1
a 3
```

```expected hidden
8
```

```stdin
106
bbb 1
aaabbb 7130
ab 1
aaabbb 1202
aaa 1
aabbb 1
aaabbb 6031
ab 1
aaabbb 2301
a 1
bb 1
aaabbb 6449
ab 1
aaabbb 1883
aaab 1
aaabbb 2779
b 1
aaabbb 110
ab 1
aaabbb 8222
aaabb 1
babaabaaaabaababaabaabba 1
aaabbb 1678
abbb 1
aaabbb 6050
ab 1
aaabbb 2282
aa 1
bb 1
aaabbb 3322
ab 1
aaabbb 5010
aaab 1
aaabbb 1
aaabbb 5762
ab 1
aaabbb 2570
bb 1
aaabbb 5064
ab 1
aaabbb 3268
aaab 1
aabbaaababaaabab 1
b 1
aaabbb 3973
ab 1
aaabbb 4359
aaabb 1
babaaaababbaabaabaabab 1
b 1
aaabbb 4501
ab 1
aaabbb 3831
aaabb 1
b 1
aaabbb 5148
ab 1
aaabbb 3184
aaabb 1
abbb 1
aaabbb 6442
ab 1
aaabbb 1890
aa 1
aaabbb 3615
aabbb 1
aaabbb 5236
ab 1
aaabbb 3096
a 1
abbb 1
aaabbb 4735
ab 1
aaabbb 3597
aa 1
bbaa 1
bb 1
aaabbb 2169
ab 1
aaabbb 6163
aaab 1
bbbaababaaabaabaaabbaaabbabb 1
abbb 1
aaabbb 7463
ab 1
aaabbb 869
aa 1
bbbbaabbbbbbbabbba 1
abbb 1
aaabbb 3339
ab 1
aaabbb 4993
aa 1
baaabaaaaabbaaaabbaaaabb 1
ba 1
aaabbb 1174
abbb 1
aaabbb 4146
ab 1
aaabbb 4186
aa 1
abbbbbaabbbaba 1
aaaaababbbba 1
aaabbb 1275
aaabbb 934
aaabbb 3189
2
aaabbb 8333
ab 1
```

```expected hidden
46803
```

```stdin
600
abaabb 23
abaabb 2786
abaabb 1639
abaabb 1
abaabb 131
a 1
abaabb 34
abaabb 1085
abaabb 1
abaabb 62
a 1
abaabb 103
abaabb 1
abaabb 49
a 1
abaabb 116
abb 1
abaabb 57
a 1
abaabb 108
aba 1
baabb 1
abaabb 31
a 1
abaabb 134
a 1
b 1
abaabb 156
a 1
abaabb 9
abaab 1
b 1
abaabb 24
a 1
abaabb 141
abaab 1
b 1
abaabb 57
a 1
abaabb 108
abaab 1
bb 1
abaabb 8
a 1
abaabb 157
abaa 1
abb 1
abaabb 163
a 1
abaabb 2
aba 1
baabbbbbbaaaaaaaabbbbbabbbab 1
babbaaabbbbbabba 1
abaabb 1
abaabb 59
a 1
abaabb 106
abaabb 1756
aabb 1
abaabb 96
a 1
abaabb 69
ab 1
bbaaababbaaa 1
aabb 1
abaabb 139
a 1
abaabb 26
ab 1
abaabb 2859
bbaaaaaaababaaba 1
bbbbbabbbbababbbbaaaabab 1
babbaaaaaabbabbabbbaaaaaa 1
b 1
abaabb 82
a 1
abaabb 83
abaab 1
abaabb 2914
abaabb 2474
abaabb 3455
bbabbaaaabb 1
baabb 1
abaabb 33
a 1
abaabb 132
a 1
abaabb 100
abaabb 1441
abaabb 3346
abaabb 2173
baabb 1
abaabb 164
a 1
abaabb 1
a 1
bb 1
abaabb 12
a 1
abaabb 153
abaa 1
abababbbba 1
b 1
abaabb 54
a 1
abaabb 111
abaab 1
aabb 1
abaabb 33
a 1
abaabb 132
ab 1
aabbaaabbaabbbbbababbabbaaa 1
bbbbbabababbbbaaaabbbaabaaaaab 1
bb 1
abaabb 142
a 1
abaabb 23
abaa 1
abaabb 1088
abaabb 2937
abaabb 1776
aabb 1
abaabb 148
a 1
abaabb 17
ab 1
bbabab 1
abaabb 1861
abaabb 3679
abaabb 3837
abaabb 1487
aabb 1
abaabb 112
a 1
abaabb 53
ab 1
aa 1
abaabb 1507
bb 1
abaabb 153
a 1
abaabb 12
abaa 1
abaabb 85
b 1
abaabb 140
a 1
abaabb 25
abaab 1
abaabb 1218
abaabb 3850
b 1
a 1
abaabb 165
abaab 1
aaaaabaabbbabbbbbbaaaab 1
bbabbbbababbaababa 1
aaaabbbbaaa 1
abaabb 1938
abb 1
abaabb 148
a 1
abaabb 17
aba 1
bb 1
abaabb 107
a 1
abaabb 58
abaa 1
bbbabbabb 1
aabb 1
abaabb 122
a 1
abaabb 43
ab 1
bb 1
abaabb 22
a 1
abaabb 143
abaa 1
abb 1
abaabb 153
a 1
abaabb 12
aba 1
b 1
abaabb 89
a 1
abaabb 76
abaab 1
bbbbbabababab 1
abaabb 2628
bb 1
abaabb 131
a 1
abaabb 34
abaa 1
aabb 1
abaabb 122
a 1
abaabb 43
ab 1
abaabb 430
abaabb 158
bb 1
abaabb 116
a 1
abaabb 49
abaa 1
bbbbbbabaabaaabbbbaaaaababa 1
baabbbabaabaaaaaabbbaaabaaa 1
abaabb 2212
baabb 1
abaabb 113
a 1
abaabb 52
a 1
baabb 1
abaabb 115
a 1
abaabb 50
a 1
b 1
abaabb 95
a 1
abaabb 70
abaab 1
aabb 1
abaabb 76
a 1
abaabb 89
ab 1
abaabb 2581
ba 1
abb 1
abaabb 137
a 1
abaabb 28
aba 1
abaabb 1
abaabb 1
a 1
abaabb 164
abaabb 3652
bbbaabbababaaa 1
abaabb 1
abaabb 28
a 1
abaabb 137
abaabb 1
abaabb 165
a 1
abaabb 2495
abaabb 3071
bbbbaaabbbbabbaabba 1
baab 1
abaabb 1
abaabb 25
a 1
abaabb 140
baabb 1
abaabb 102
a 1
abaabb 63
a 1
ab 1
abb 1
abaabb 113
a 1
abaabb 52
aba 1
baaaabbaaabbbabaabaa 1
abb 1
abaabb 15
a 1
abaabb 150
aba 1
bbaababaaabbbabaaabaabbaaaa 1
baabb 1
abaabb 107
a 1
abaabb 58
a 1
abaabb 1672
abb 1
abaabb 98
a 1
abaabb 67
aba 1
ababb 1
aabb 1
abaabb 31
a 1
abaabb 134
ab 1
abb 1
abaabb 157
a 1
abaabb 8
aba 1
abaabb 703
aabbbba 1
abaabb 3445
abaabb 1922
abaabb 519
abb 1
abaabb 21
a 1
abaabb 144
aba 1
abaabb 1
abaabb 20
a 1
abaabb 145
abaabb 2315
abbaa 1
abb 1
abaabb 80
a 1
abaabb 85
aba 1
bbbaabaaabaababbbbababbababab 1
abaabb 1955
baabb 1
abaabb 115
a 1
abaabb 50
a 1
bbbbabbbaaaaaabbaabbb 1
abbbbaabbbb 1
abaabb 1170
b 1
abaabb 49
a 1
abaabb 116
abaab 1
abb 1
abaabb 5
a 1
abaabb 160
aba 1
abbabaaaaabbbababba 1
abaabb 2657
abaabb 543
abaabb 1
abaabb 75
a 1
abaabb 90
abaabb 2540
abbabbbbaabbb 1
abaabb 833
bbaaabbaabbaabbbbaababab 1
abbaaaaabbbbbaaabababab 1
abaabb 3477
abaabb 2903
abaabb 2600
bb 1
abaabb 8
a 1
abaabb 157
abaa 1
a 1
b 1
abaabb 70
a 1
abaabb 95
abaab 1
abaabb 1
abaabb 114
a 1
abaabb 51
babbaabbaabaaaa 1
abb 1
abaabb 7
a 1
abaabb 158
aba 1
abaabb 1
abaabb 107
a 1
abaabb 58
abaabb 64
baabb 1
abaabb 105
a 1
abaabb 60
a 1
abaabb 1582
abaabb 201
ababbbba 1
abaabb 860
abaabb 2427
b 1
abaabb 131
a 1
abaabb 34
abaab 1
baaabaaba 1
abaabbabaaaaababbbbbaaaaaa 1
abaabb 2353
aabb 1
abaabb 34
a 1
abaabb 131
ab 1
abaabb 58
ba 1
ababababbbbbbbab 1
abb 1
abaabb 115
a 1
abaabb 50
aba 1
babbbabbbbbbaaabbbaaaaabbaba 1
bb 1
abaabb 85
a 1
abaabb 80
abaa 1
aabbabaababab 1
aaabaabaab 1
abaabb 1
a 1
abaabb 165
abaabb 2372
bbbabaaaabbbbabbbbbbaababbbb 1
abaabb 1692
bb 1
abaabb 94
a 1
abaabb 71
abaa 1
b 1
abaabb 77
a 1
abaabb 88
abaab 1
abaabb 3395
abaabb 2912
aaaabaabbba 1
bb 1
abaabb 32
a 1
abaabb 133
abaa 1
aabb 1
abaabb 159
a 1
abaabb 6
ab 1
baabbbabbaaaba 1
abaabb 1
abaabb 58
a 1
abaabb 107
abaabb 1
abaabb 12
a 1
abaabb 153
abb 1
abaabb 149
a 1
abaabb 16
aba 1
abaabb 3727
baabb 1
abaabb 26
a 1
abaabb 139
a 1
bbbaababbababa 1
a 1
abaabb 1841
b 1
abaabb 51
a 1
abaabb 114
abaab 1
abaabb 3497
abaabb 2238
abaabbbbbbbbabababb 1
b 1
abaabb 83
a 1
abaabb 82
abaab 1
abb 1
abaabb 94
a 1
abaabb 71
aba 1
abbbbabbbbbaaabaabbbaba 1
b 1
abaabb 36
a 1
abaabb 129
abaab 1
bb 1
abaabb 30
a 1
abaabb 135
abaa 1
abaab 1
baaaabbbbbababbbaabbaababb 1
bb 1
abaabb 1
abaabb 14
a 1
abaabb 151
abaabb 74
aabb 1
abaabb 10
a 1
abaabb 155
ab 1
abaabb 3796
bb 1
abaabb 66
a 1
abaabb 99
abaa 1
abaabb 3708
bb 1
abaabb 30
a 1
abaabb 135
abaa 1
abaabb 1
abaabb 9
a 1
abaabb 156
baababbbbbbb 1
abaabb 2038
abaabb 3244
baabbbbaa 1
abaabb 2316
aabb 1
abaabb 78
a 1
abaabb 87
ab 1
bb 1
abaabb 117
a 1
abaabb 48
abaa 1
bb 1
abaabb 132
a 1
abaabb 33
abaa 1
b 1
abaabb 24
a 1
abaabb 141
abaab 1
baabb 1
abaabb 101
a 1
abaabb 64
a 1
bb 1
a 1
abaabb 165
abaa 1
abaabb 169
aababababaaaaaaaababbbaaa 1
abaabb 1
abaabb 103
a 1
abaabb 62
abb 1
abaabb 69
a 1
abaabb 96
aba 1
bbbb 1
ababababbbbaabbabb 1
bb 1
abaabb 162
a 1
abaabb 3
abaa 1
bbbbaaaaabaabbaabbaabbbabbbb 1
baaaaaaaaabbababba 1
abaabb 3496
aabb 1
abaabb 58
a 1
abaabb 107
ab 1
abaabb 1
abaabb 76
a 1
abaabb 89
abaabb 3161
aabaabbbabbbabbbaab 1
aabbbaaaaabbbbababbbbaaababb 1
abaabb 1363
2
abaabb 166
a 1
```

```expected hidden
155633
```
:::

:::exercise The k-th substring {hard}
List all **distinct** non-empty substrings of `s` in lexicographic order and take the `k`-th one (1-based). Since
it can be very long, print its **length** and the 1-based position of its **leftmost** occurrence in `s`.

**Input:** `s` in compressed form (lowercase, `1 ≤ |s| ≤ 10⁵`), then `k` (guaranteed to be at most the number of
distinct substrings, which can exceed `2³¹`).
**Output:** two integers separated by a space.

**Example:** the distinct substrings of `aba` in order are `a`, `ab`, `aba`, `b`, `ba`: for `k = 4` the answer is `b`, which first occurs at position 2: print `1 2`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

std::string readCompressed() {
    int k;
    std::cin >> k;
    std::string s, piece;
    long long count;
    while (k--) {
        std::cin >> piece >> count;
        while (count--) s += piece;
    }
    return s;
}

int main() {
    std::string s = readCompressed();
    long long k;
    std::cin >> k;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

std::string readCompressed() {
    int k;
    std::cin >> k;
    std::string s, piece;
    long long count;
    while (k--) {
        std::cin >> piece >> count;
        while (count--) s += piece;
    }
    return s;
}

int main() {
    std::string s = readCompressed();
    long long k;
    std::cin >> k;
    const int n = static_cast<int>(s.size());
    std::vector<int> sa(n), rank(n), tmp(n);
    for (int i = 0; i < n; ++i) sa[i] = i, rank[i] = s[i];
    for (int len = 1;; len *= 2) {
        auto key = [&](int i) { return std::pair(rank[i], i + len < n ? rank[i + len] : -1); };
        std::sort(sa.begin(), sa.end(), [&](int a, int b) { return key(a) < key(b); });
        tmp[sa[0]] = 0;
        for (int i = 1; i < n; ++i) tmp[sa[i]] = tmp[sa[i - 1]] + (key(sa[i - 1]) < key(sa[i]) ? 1 : 0);
        rank = tmp;
        if (rank[sa[n - 1]] == n - 1 || len >= n) break;
    }
    std::vector<int> lcp(n, 0);   // lcp[r] = LCP of the suffixes at ranks r - 1 and r (lcp[0] = 0)
    for (int i = 0, h = 0; i < n; ++i) {
        if (rank[i] == 0) {
            h = 0;
            continue;
        }
        int j = sa[rank[i] - 1];
        while (i + h < n && j + h < n && s[i + h] == s[j + h]) ++h;
        lcp[rank[i]] = h;
        if (h > 0) --h;
    }
    for (int r = 0; r < n; ++r) {
        long long fresh = (n - sa[r]) - lcp[r];   // prefixes of this suffix not seen with the previous one
        if (k <= fresh) {
            const int len = lcp[r] + static_cast<int>(k);
            // the suffixes that start with this substring: rank r and the following ranks with lcp >= len
            int first = sa[r];
            for (int e = r + 1; e < n && lcp[e] >= len; ++e) first = std::min(first, sa[e]);
            std::cout << len << ' ' << first + 1 << '\n';
            return 0;
        }
        k -= fresh;
    }
}
```

```hint
In suffix-array order, the prefixes of suffix `sa[r]` that were not already prefixes of the previous suffix are those
longer than `lcp[r]` (its LCP with the previous suffix), and they come in increasing order of length. Every distinct
substring is counted exactly once this way, in lexicographic order.
```

```hint
Walk the ranks, subtracting `(n − sa[r]) − lcp[r]` from `k` until it fits; the answer is the prefix of length
`L = lcp[r] + k` of that suffix.
```

```hint
Its occurrences are the suffixes at rank `r` and the following ranks while `lcp ≥ L` (the earlier ranks don't have
it: that is why it was new at rank `r`). The leftmost occurrence is the smallest `sa` value among them.
```

```stdin
1
aba 1
4
```

```expected
1 2
```

```stdin
1
aba 1
5
```

```expected hidden
2 2
```

```stdin
1
z 1
1
```

```expected hidden
1 1
```

```stdin
1
ab 50000
100005
```

```expected hidden
5 2
```

```stdin
4802
cbacab 1
aacbabcbacbacbc 2
aba 3
acabaabaacbbcabcb 3
bcbbcaacbbaababbbbb 1
bab 1
acaacaaccaaacccab 2
bababbcbbaaac 1
caaabbaacba 3
abab 3
bc 2
ccbcbacbcabcbccbcca 2
cccc 1
cbabcbbcbb 2
abacbccbaaacbbcbccac 3
bacbcacbccabaccbbaab 1
a 3
bbaabbb 2
cabcccaaccabbbba 1
bbcbcbabbcbcc 1
baaabbbcaa 3
abcb 2
bbccbbbca 3
baccbbccbaacbb 3
babc 2
cabbacbbcabccc 2
bcabcbccabbaccaab 1
c 1
ccbaabbccaaabcbbccbc 1
cccaaaaccbcaaa 2
bbcacb 2
a 3
caaabc 1
bccababaccacbbbcba 2
cbaabcaacbabc 3
acaccca 1
ccba 1
bc 1
abccbccaacacbccccb 1
babaacaaccbbababab 1
baabbcabbabacca 1
b 3
babcacabbbc 3
b 3
bbccbcabaa 1
acbbabaaaacbaccaca 3
aaccabca 1
abbccbabbcbbaacc 3
acaaabaabaacabaaca 2
cccbb 3
bccbaaccacbbc 2
ccbbbbccaaabcbac 3
bbbacacaacbbaacbacac 1
aa 1
abcabacaccacabbaa 3
baaacaacccccccbc 1
cbcbbbba 1
ccbccbaccabbb 2
acccbacbacbb 1
bcbbb 1
accaabbcccac 1
acb 3
bcbacaabaca 3
aacabcaaa 2
ccabbbcc 3
bcccbbc 1
accabbcaaabcaccbabb 2
cacbcabccbccaacbabc 1
bbaaaccaabbb 3
aaaaccccbbcbbcbaabcb 3
bacccbbb 2
bcccbbaabbcccab 3
bbbcbbacccccaabcbca 3
ccaacaaaa 1
aaaaabccc 3
baaaaacacac 2
acbaccbbbabba 1
cbccbcbbab 3
baabbbabbaba 2
abaabacbbac 1
aaaacaaccaacccbb 3
cbcaccabccbc 1
cbc 2
bbbcaccabbaaccabbcaa 1
cbbbaacabcb 2
abcbcbcabbabac 2
bbabcaaa 3
caaacbaccaab 3
babacaabcc 1
a 3
abbcaaabaabcacaaaacc 1
acbabac 1
aabbabbbbacccab 2
bbabbbabccb 2
ccca 1
accaccabcaaaaca 2
cabaaabcaccacbcaa 3
ab 2
cbcbbabc 2
acaa 2
aacaccbaababbaaaabaa 1
acaab 1
aaabcccbbccbbaabcaca 1
cbcaacbaaba 1
cba 1
bcbbccaaaccbbbbca 2
cbaacbaaacb 1
acccbacabbabac 2
cacba 2
cbcbbbbcaabbababcb 3
cbcab 1
cacbcccba 3
ca 1
abbccaaaabbcbbcb 3
a 3
cbac 2
bbbacbabcccaa 1
bcbabc 2
aaacbbcccccabbccb 2
aabcb 3
bcacc 3
bacaccaabbcc 2
acaaaaaaaa 3
ccabbbacababbbbac 1
cacaabbacaabbccbabc 3
bc 3
ca 1
aaaabacbbbbbbaacbccb 2
cccbacbacac 1
aaacbcbcababc 1
cabcabbcacbcacacac 1
bbb 1
bbbcaac 3
aabaacaabcb 2
c 3
aacaccbba 3
abccaaaabbbcabaacb 2
cb 2
aacb 3
bbabbcc 3
acc 1
aaaaaccabcbaaaac 3
bbab 3
bccabaabccaac 1
cbbbcabacaa 2
ccccaacb 1
aacbaabbabbac 3
cacac 2
cbbacabbabaaa 2
b 1
ccaacc 2
cc 1
bbcabbaaaaaab 2
abccbcacbbccbbcbcbb 1
caabbcbbcbca 2
baacca 2
bbaabaabacbb 1
bbabcacccabbcab 3
a 1
bbabbaabbbaaabacaab 2
baababbcabbcbabcbc 3
cccbbacbabcb 2
cccbbbcbabbbaaaaacb 2
bbcbbabaacc 1
b 1
caccccbbcabacabccc 2
abcbccccb 3
abab 2
bcbabaabbbbbaabbac 1
cccabb 3
acabbbcbbaac 3
bcccccabcbcaab 2
bcaacabbcaaacb 2
bbababbbbcaa 2
aabccccaabaaaacaacac 3
cca 1
cbbcaababa 3
ccccbaa 2
aabbbcbacc 2
ccaccbacbaacc 2
ccbacbbaaacabaa 1
abacbc 1
bacbbbaabcbbab 1
cbcabaabaaabcabca 2
caaa 3
baaccbcaacccbab 3
cacbb 2
aabb 2
aabacacacabbcacccaac 2
acccac 1
acbcbabaac 2
cbcbcbbabacb 1
aaabc 1
abbcbcabc 1
aacacccabbcccc 2
ba 3
aacccabbcc 3
caacca 1
bababac 1
abbcbcaac 1
aaaabccacbabbbbc 3
abacabcbcc 1
baaacccbcbac 1
bbca 2
aaaacaabaacbabbbcc 1
aaccbcccbbab 3
acccbb 1
baacaccabcbcb 2
aaaacccacbbababcac 2
baccccbccbca 2
cc 3
bbabcaccacbbcacbbca 1
ccccacbab 3
cbaaaccbcaccba 1
bcac 2
cbcbcccccccbbcbac 3
ccbcb 1
cbacacababcccbcbab 2
ba 3
bcabbaccaabaaaabcbcc 1
cbaaca 1
bbba 2
ccaaabaacaabba 3
bababbbacbcbccaaca 3
cbababcc 3
ababaacaaccbb 2
accbabcacacbbbbaacaa 2
abccbcacabbabbacb 2
baaaaabcccacabb 1
cbcacbaaacabab 1
bcbcbaaaab 1
acabbc 2
baccccbacccaabc 3
cbcacbc 2
ca 3
aabaaabcccacbaccacaa 2
acca 3
cbaaba 2
caccaa 2
bcabbaccaaaba 3
baaa 2
bccbcbbb 2
a 2
bcccacabbaccac 2
cabbb 2
bbbcaabbacc 2
bcaacbab 1
baacaccaacbca 3
acbbaccbbcacaaacacbb 1
ccacbbc 1
baac 2
aaaacacaabccbba 3
cbacababcb 2
babcbacc 1
cbabaaaabccc 1
bbccaacbacc 3
aaa 2
baabbcbccaaccbcbac 3
ba 1
bcccccbacbaca 3
babbaabbcaccca 3
accbcabcba 2
b 2
bc 1
ccbacabcabbcabaca 2
bacabccacbacccccacc 2
bcbbaababa 1
baacaaaa 1
ccbaacaa 1
abbcabacbccbbabc 3
a 3
cabbbbb 2
cbcaaccaccaabcbcb 3
bbacabbbacbcac 1
cacb 3
cbccbaaaacbaacbbab 3
bcb 3
aabacc 3
abbaabbaabbb 2
abcbbaaba 1
aabacabcabababcbc 2
ccaac 2
bba 3
bcbb 2
bcb 1
aabbccaacbacbacccb 2
bcacbbbccbabaaacca 1
baacbbcbacb 3
bcbaaacbbbcb 2
babbabbabbc 1
cbacbb 3
cbccbaccacabbaabbc 1
aacbbcbcacabc 2
cc 3
babbbbcbccaccbb 1
bbbccac 3
a 1
cccababacbcbacccbab 2
bcbaabccaccbb 1
aaacacca 3
b 1
b 1
cbaaaacacacb 1
cbaabbbacbabbb 2
cac 3
cacbcaabacaabcbaccac 1
aaabcaababb 1
aaccc 2
caacaabbaaaabbaa 1
bbaabb 3
aaacbababcbc 3
abbaabccabcb 3
acaabbbcacbbbbcabac 3
baaacabbbbbb 1
cacaaabbbcab 2
bac 2
a 3
accbabcbc 2
cacccabbaacbc 3
babcaaaccbacbbabc 1
acaabccbbcab 2
abbbbcbaccaabaccacca 3
caccabbbcccaccacbc 1
aaaabccabacbaaacab 1
abaaabcc 2
cbabcccbabcc 2
acccbaabccacccc 1
aaacaaaaccbbbb 1
bacb 1
abcaabbcbcbcacaaaa 2
ccaba 2
ababbaabababcbbcac 1
cb 2
aa 3
cbbaa 3
accbcbbbaca 1
cbbcabbbcbbaaaccaab 3
babbbcaaca 2
cbbacabac 2
caccacbbcbac 2
abaccccb 2
ababbaccbabbbababaa 3
acbccbaaabbcbcaba 1
cbcb 2
bbccbbbbabbcacacc 2
baac 2
cbcaaaaaccabcbcba 3
accbbbbccca 2
ababacaabcbccbaa 2
aaa 2
cbabcc 3
ccaaacccaaacbbcaccc 3
babaabacbcaaa 3
b 1
aacacbcb 2
ccaacbabcca 1
cccccc 1
acabaccbcbccbabbc 1
baccabbcabbaaaaba 2
aacbcbbcbaaaaabbaca 2
baabc 2
acabacabcbbabaab 1
abcbaaacaccccbaacac 1
cccaacbccbbca 3
aabaccbccbcba 2
ccabacaaca 2
babababbb 1
aa 2
acaa 3
bc 2
acbaaacaabaaacbaa 2
abaaabcacaccaabbbab 1
baabbacba 1
bcaccab 3
cbcbabcaaaaa 2
abbaca 3
a 1
abbabcbab 2
bcbbabcba 1
aabaa 3
ccabbccacac 2
cacb 2
caa 2
bcaabbccaba 3
babaabaaabcbcc 2
cbabcbccc 2
aaca 1
b 2
b 2
ccaabbcb 2
cbbbbcccaa 3
ccbbc 1
bbcccbba 2
caccabacaabbab 3
cbaacbcbcccaccbaba 3
aaa 2
cbc 2
bbcbaaabacbabccbb 2
aaabaccccccbbbcbaa 3
cbcaac 3
cacabbc 2
aaccaaaccaccaabcaa 3
ccaca 1
acbbccabb 3
cbab 1
ababbaabc 1
caabbacaabcccccccbca 2
accaaab 1
babbbcacaacabbccbbc 3
aabbb 1
bcbcbcccaa 3
ccbaaacaabba 1
babcaaacabbc 2
baccacbbbccc 3
baabcbbcba 2
baac 1
caacbccbcbb 3
bbaabbcbbbacbcbabb 1
cabcaba 3
acaaaccc 2
baaacaccbbbcabc 2
bccccb 3
cacbbbbbacccbaaca 1
acccaacaaabcbbcbca 3
baccabbaca 3
bc 2
abaccbabab 1
aacbac 3
bcbbabbaaababbacaaba 1
bcababacababaca 2
bbbbc 2
bbcccaaaccbb 1
bbaa 1
abaaacacbbaba 2
bccccabbbbc 2
ccaacbacaabbaabacccc 3
bbaccbbbbccaaaabcbab 3
accacabbcbababbabcac 2
cbcababaaccbba 1
babbabbaacccbb 1
accbcaacbaaaab 1
cbbacababcab 1
cbccbbacbabb 1
a 3
cabcacccbbcccc 1
aacc 3
bbacabaacbcaaaab 1
abbbbaca 1
bacabacc 1
abaacabbbbbaa 2
babcccbbaababbcb 3
bbc 1
bbcbabbaccaab 2
cbccbcaccccabbabc 1
bcbbabbcacaba 3
cacacabcccbbccccb 2
baa 3
bbaabbcbaab 3
accccbabbaacccb 1
bc 1
babb 2
ca 2
bcacccccbbcaacbbcbba 2
acacbbabbbbccbcbcbc 1
bcbcbbbbaaabbacac 2
acabc 1
bbcacb 2
bbaccaabaaabbcbabcca 3
cabbababcac 1
cbaabccbcbcccbbbab 2
babcbaaabba 2
abccacaabacaaaaaca 3
cbbbbccb 2
abbbbccbbcacaaa 2
cccbabbbccaacbbccc 3
c 1
ba 1
bcc 2
baa 2
aabcabaccbbaaacc 1
cbc 2
aacccc 2
accacacacabacb 1
cc 2
aaa 3
acabb 3
bacbccbacacccaa 1
cacba 2
aab 2
abcccbbabbaca 2
aacaabbabaabbacaa 2
abbc 1
cbababac 3
aabcaabcac 1
accbcac 1
cbbcccbbccbaaabb 3
aac 1
cbcccaccacaacbbb 2
bcacccbbccbaccbbcccb 1
a 3
ccaacabcbb 2
bab 3
caccbabaabbbcc 1
cbaacacaaaca 2
babbbccbbabcbbcbaaab 2
cabaac 2
bbbbaac 1
ccbbbccca 3
aabaacbabaaaccbcccb 2
bbc 2
bbacb 1
ab 1
a 2
cccbcac 2
cabca 3
aa 2
accaacaab 2
ccacabbcab 3
bbaabbcaabbbab 2
acccbcaabc 1
a 2
cbcaaacbccabaccc 1
baaaaacbaacaccbbc 2
bbacbbbabbbccbaabac 2
bacccbbbac 3
cacaacba 2
aacccacbbcacbbbacbc 2
abbbcccaababbcac 2
b 2
caabaccccaacacbbcaa 3
bcbcbcaaacaca 1
a 1
cabacabbbc 1
caab 2
abaccabbcbcccc 1
bacaaca 2
cbbaabab 3
bb 1
bbbabbaababcbbab 3
bacbbbcacabcababcab 2
abacc 3
abaccbabcacaabccbb 2
bcccbcbaaabcbcabbb 2
ccca 1
bbccbcacca 1
accbaccacbaca 3
accaaacacaaca 2
aca 2
abaccccabcacc 3
baccb 1
abbbbaacbbaaaca 3
cccaa 1
caaabcbccccacaab 2
cbcbcbcaaaabccacccca 1
bbbcca 3
ccbcbcbcbbaccbab 3
c 1
abaccacbacbbbcbaa 3
bacbccbcaccaabc 2
bccbba 2
babab 1
cccccabbacccbb 2
bbbcabaabaa 2
bbabb 1
bcacbbcac 2
acba 1
aca 3
bcaaacaabaaccacacca 2
cabcaaccaacc 2
b 3
baababbbc 2
acaaabbbbc 3
caabcbbccbacccabbbb 3
cabcacaababacccca 1
bacbacbabbbbbcbac 2
aababacccabcbcc 1
aaccbcbbcbbbcbc 1
acaaccab 1
aba 2
bcaababacaaca 2
abbbcbabaabacbb 2
accbbababa 1
abaccaccccaba 3
cccbbcba 1
cbacca 1
acaacaccbbbbab 3
cccaccaabccb 1
aabbb 3
bcaccccabbbabb 1
caacbbbcc 2
bcabcacccbbab 2
acbbcbccaabbbaaaac 3
bbcbcc 3
cbcbcb 2
abaa 2
aababbcbcbaba 1
cbccbb 3
ccacccabcacbbb 3
caaccccbbccaabca 2
bacacabc 1
cbacba 2
bbacacabccc 3
babbc 3
cbcbcabc 3
accbaaacacc 3
bcbaa 3
aaccccaccac 1
cbbacacacacba 3
aabbcbaaaa 2
cabaaccb 3
baabca 1
abaaaacbcccaa 3
bbabcbbacacaccb 2
bccacbaccbacbcbccbc 2
cabbbabcbcc 3
caaabbaccbccaacacac 1
cbbaaabacccaaac 3
acaacacbaacbaabc 1
aaac 3
cacbacc 3
b 3
bbac 1
bbabbcb 2
aa 1
bbccbabcababba 3
bbacbcbcb 1
bbccaccaccbcc 3
acabbcabcaabbac 3
baa 3
aabbc 3
acbbcbbaabcca 1
b 2
bbccbbabcaca 1
ccabbacbbc 2
bbcccaabacbbabaaca 1
a 2
acccbaaabcca 1
c 3
abbba 2
ccbbaacabcacccbc 2
aacccbbaabcbacbaca 1
aaa 1
b 2
bbbbbcccbcccabc 1
aacbccba 1
cccaccabb 2
aca 2
a 1
bbaaa 2
baccc 3
cca 2
aabaaaacbabaacabcba 3
cccbcababbabacbb 2
bbababbbaac 3
bbc 3
cbbcbcbac 3
acabcbaccb 1
bacccacbcbbcbccca 2
bccaab 2
ccc 1
bacbac 1
baabba 1
aacabaccba 3
bbbbaabbacbcbaa 2
cbcaaaaabc 1
bbabacbabbcaccaabcc 1
ccbbbacaacccac 2
bbccaab 2
baacccabcacbbcabaa 3
ccacabbbcacabc 1
acacbbcbc 2
abcabaaaaccbccac 1
abaabcabcab 3
abacbcca 1
cacaccccbbcacaa 2
babbabacbabaccb 2
acbacccbabcbbaa 1
bbabaaabcccc 2
abcbaacacbbba 2
babcbcaabccbaaacbc 3
ccabababbcbabbbacc 1
bcbbccbbbacaccbabbab 3
caabbabbccac 2
cbbcabcbbbcbb 1
caabcaabcc 2
cbacacccbbbcaaabba 2
ccccacaaaaca 2
ccbcbbcbcaaccbbcaa 3
cbaaaccccabaaaccaa 2
cbaab 3
bbbcaaacbaabaa 3
cbcccbbbbbabba 2
bcbbcccbbaccaca 1
bccaccbbccbb 2
ccbacbbbbcbbaacba 2
baabbaabbaacaaabbb 1
ccbbc 2
caccaabbcbabaabb 3
bcb 1
cabbbbbbaccacbbbc 2
a 1
bccb 2
bcbccaac 2
acbabcbcccab 1
ab 3
bcaa 3
ac 3
acba 2
bbb 1
ccbbcaacbccba 1
abaacbbcabbbaab 3
caccacb 1
aab 1
cacccbbcaaaa 3
baaaabbbbacb 2
cababacb 3
ccaccbb 1
acccacbabbbcabaacb 1
cbb 1
cbaaa 3
cbba 2
bcaacaaccbcccbcc 1
ccc 1
baabbcacaaccabccacc 1
accbbaabbacaabcaaaac 2
cacccabbbbbacccb 2
aabcc 1
bcbcccabbb 2
aaaaaaac 1
aaa 2
aabc 1
ccbbaccaacbcbba 1
aaccbbaabcabcacbbc 2
aacaaaa 3
acbccbcabbcbbc 3
bbaaccccbabaaccbac 3
baababaabaabba 2
accabbc 2
bbaabbbbaaaccbaaccc 1
acaaaababc 3
bcacababaab 1
aabccbac 2
aaacbcbccbccccb 3
acabbacaccabacaccab 2
bbaccabbcbacabbbcc 3
cbbbbbaaacba 2
ababcabbaccbbbbbaccc 3
acccbaacccaccabc 2
bacaacb 1
cccbcbbcbcbb 3
aabbccacaaaac 1
bbb 3
bcbccaba 2
abbbabca 1
cbacbcbcbaacacac 3
bccbbbbcccabcbbba 3
accbacbacababaccca 3
cbaccccaaaa 2
abccaccc 1
bccbbcbcb 2
abbc 1
abccb 3
aaabbaabc 3
cbbcaababcaabccb 2
cacaab 3
bcccaccbcaaccba 1
bbaabaacacacabbcc 2
aaabaaccccbabbbbaaa 1
acccaaaaabacbaaca 1
bcbaccacabb 2
abccb 1
ccbbcbbbbabbbccb 2
bacbcbcaacc 1
ba 2
bacc 2
acbaabbbabbbbabbbc 3
cabbcccaabcaaabcbbc 2
abcbcababaa 1
aabba 3
abcbcaaaaccacbaac 1
c 1
acccbaaaaabacc 2
ac 2
accabbbacabaabbcabc 1
caabc 2
accabb 2
bbababbaccaacbcaaba 2
bcabbbaacacaccb 3
abc 3
cbbbabcc 3
ccacccaacaab 1
bccacbbaccccbaaaac 3
ababc 1
caacaaaaabbcabcccba 2
acccccccabcbabcc 3
abacbcacabbbbb 3
aaabba 1
accb 3
acabacacccbbcccabc 2
acccacbb 1
bbacabcc 1
bbbbacbaca 1
ccbc 2
bbca 2
abccbcbccaabcbbcbc 3
cbbaabcbccacccbbaab 3
bcabbabbbbaba 3
caacbcbaaacbcc 2
bbbbbcbbccba 1
bbcbabbbbcaacabbaa 2
cc 2
ccbcbbbccacb 2
aaaaabbbcccbcbbcbc 1
cbbacbcbcaaabbabc 3
cbaaccbccbbb 1
cbcacbbbcacbbc 2
caaabbaabacacc 2
cbaaabaacaccaab 3
cacc 3
cbcbbacacbbabcccabaa 2
cbaabaabacbcbbbacbca 1
acaccbaa 1
cbbbacbccacaaaa 1
aaabbbccaabac 2
aaabbcbbc 2
bcbaabaaacaccb 2
aacaaaabbbabaccbc 2
cbabca 1
ccccc 3
bcacacaaabcccabc 2
acbb 3
abcabcacccbaa 2
aaacbbaaba 3
accbcaabcbaccca 1
bbcab 2
cacccb 1
bbcbcaccbaa 1
bcbcbbbbbcbacccbacba 2
abccbbccbcaa 2
cabccccaaacaaaacaba 3
bcccacacbacabccbccc 3
ccbbbcabacbbbcacb 1
ccccccbbcc 1
bacaacaabbaba 3
aaacca 2
cacbccaabbaabb 1
acbcaacabbabaaabbccc 2
ccccbcabababbcbc 1
abbaaacbcb 2
bbcccaabaccbbbabcaa 1
abbcbbacabbca 1
aaabbcacaa 3
bbaba 3
c 3
bbbacbc 2
cababa 2
abbbcccbacbbaaacbcb 2
abc 2
bcccbcbbbacaabbaaaab 2
bbbcabbabbacbcac 2
aa 2
cacc 2
ccbcbacbac 1
acabbcccbcccaacaccbb 2
bacbabccaacabcccbbb 3
cabccbbb 3
bccab 3
a 3
cbb 3
acacbaabaabbbcbaab 2
bcacbaccbacacccbc 2
acabcb 2
a 1
cabb 3
cabbcbaccb 1
abccbccbcbca 1
babacaaaaaacc 2
cacacbbcbabaccc 3
acbcabaaaaabcacab 2
abbbaabbccbaccacaab 3
bcaaaccacbccbaba 2
caacbbaacba 3
cccacccccccbaaaaa 3
acaac 3
abaacabbccbbb 1
bcbccb 2
acabb 1
babccaaa 1
acbccbabcabcbaabc 2
b 3
ccaababcccab 1
caccbcbc 2
baabcbccab 1
a 1
cabbcc 1
bbbcabccacac 3
cacbcbbbcb 3
abcaabbaacbb 2
aa 2
aa 1
accbacabbaababbcbba 2
ccb 1
bbbbabcbcc 2
bcaba 2
abccbcabaaabb 1
acccbbaabaabcba 3
bcacacaca 2
c 1
babababbccbaa 3
bbcbaaaabcbaabcc 1
aacacacabcbbbaa 1
acbaa 2
bcaabbcabacababbcab 2
baccbcababc 1
bccacbbcbcacabcbcaa 3
bb 1
aaccbcbcbcaba 2
ccbabccbbcaabb 2
acbccaccbaaabbccaaba 2
cbcbcabcbacbccabacb 3
cbaabbaababa 1
ca 1
cacbbcbccccacabacac 1
bacbabcaccbcca 1
ababcaccaabacccbaa 3
acbacbaacbbbbb 2
cbcbcbcaccaca 3
bacbca 1
abacaabccbbbabbbaaba 2
cccc 2
bbacbbababbba 1
caabccbbbaacbcbccb 2
cabcacacabb 3
abbcaacabcccababbcca 1
ac 1
baabbcaccccbbcacbbbc 1
aacabccaaaabcbbbba 2
accaa 1
abcabccabbcbcbb 1
bb 2
a 3
cbca 3
cbbaab 1
accbccbb 2
abbc 1
accca 3
cbabaacb 1
c 2
bbaacabbcaacbbcacaac 1
bcaabbbacacabbba 2
ac 3
bcbabbcb 3
acaaaacccac 1
acbca 3
bbcccc 1
cbb 3
cabbbb 2
baaaabccaba 1
abbb 3
abca 2
aabbbbba 2
bbccbabbacabaa 3
babacaacbaaccabbac 1
acbbbcccab 1
ca 3
bbaaccaabccbbbcbccac 2
bcbbacabacccccba 1
abcbcca 3
bacbcccbabccbcb 3
aabccccbcaab 2
acccbcb 3
b 1
aac 3
bac 3
a 1
acccbcbabccabacbaba 2
cc 2
abbbbcaabccbab 1
aacbcabcbaa 3
bcbcbacbbbbabcaa 1
ccababcbacaaaab 3
ca 1
ccbaccbaaaaaccaba 3
caaabcaacccbbbbac 2
bacaacaababcccaac 3
bccaabacacca 1
bcbbbaccccaa 3
ccbaccccc 3
bbbcabaccbcbbbcbaba 3
accbcbccbbbccabbac 1
cabcaacacccaccccb 1
bbcaccbaaaabaa 1
cbbcacaaaabb 2
abacccababccbacacaba 3
ccaaacca 2
acbcbabaab 2
bcacacaababa 1
ca 2
cbbbabaccbcbcaab 1
cabacaaabcc 2
accabcababbbaabacbc 1
accccbbbabcccc 1
aaccb 2
acbccaccca 1
bcbbcabcaabacac 3
cababbacbcbaacc 2
cbaaabbabcc 1
caacaaacabcabaacb 2
acaaa 3
acbbbacaccc 1
cccbbcbbccbc 3
ccbacc 1
aacbaacbabaa 1
bbcbbcabcaacaccc 1
cccca 1
babacbaccbbbcbacaac 2
baaaaaba 2
bbbaabacabb 1
cbcacbbbcbca 1
bcbcbcaaaabbbcaa 1
abbbacbcacbccacaaabc 1
baaccaaaabbbbbbccaba 3
abacabcbaaabaccb 3
cacaaccabbbbbaabacb 2
ccabacbbccbaabbab 1
c 2
ccaaacabccccbbbba 1
acbbbcacbbcacaac 1
ccabbcababc 2
ccbbcababba 2
aacccacca 1
aacacbbcccbcb 2
bcbaababbbcca 1
c 3
cbccaaa 2
cccaa 3
bcacbbcccbbcbcaabb 1
aababbaaaabcccacb 1
bbcba 2
babbacbcbbca 3
abbccaccbcbabaaccabc 2
ccccaaacaaab 2
cbbbca 3
cbabcbccc 1
bacccabccaaaccbabcc 2
bbabbcbbbccccaaa 2
ccaaabca 2
caaabbcc 1
caabccbcccac 2
bbccbcaabcbaba 3
bcbaabccac 1
bbaabbbac 2
acccbcaccbcc 3
c 1
abbbacbcabaccb 3
cbccccbacacbcccaac 3
ccbcbcaac 3
acabcc 2
acababacaacbbba 2
babaaa 3
ababccacacccccbb 3
aabcbacccb 2
baacbcbcbabaaacbcbc 1
abbbcbccaa 2
cbcbabcbcc 2
bcbbabcccccbacbcc 3
abbcabababaaccbbbba 3
ccacbccbccccb 2
cbcabbcaccbbcbab 3
bcbbcaaaabbccbaaa 2
baab 2
cabbbcaccc 1
ababc 2
baabca 2
bbaa 2
cc 3
aabcacab 3
bbaaccbacbaaab 1
acacaaacabcc 2
aaacb 1
bbba 2
ccccccbaccb 3
abaabcbacbcab 3
bcbcabbabaccba 2
cabaacbcaccaaca 3
ccaa 3
aaabbbcbcbcbaaa 2
acc 3
ccbbcacabcbc 3
aaaacccb 3
acaabbbcbc 1
bcb 1
caacbbbbb 3
bacaacbcb 3
abcbcccccb 1
aacaaccbbbabcba 3
aaccbaccacbbaccba 1
bbacaaccccb 1
a 1
accbcaba 3
caccac 1
aacb 2
bccbcaaaaabababca 3
cabcacacab 2
cbabaab 3
cabacbacacacbc 3
bbbaaccbbbaa 1
babbcacbccabb 1
bccbccaccacabb 2
abcacabbcccbc 2
ccaacaabcacca 3
caaacbbcbcb 1
ccbbbaaaabbc 2
babaccabaacbcccaccaa 1
abacca 3
ccacacbbbbbcccc 3
ccbcbbbacbbaccbbcb 1
aacbcaaacacccaaab 1
aabcac 3
cbbbcbccccaa 2
cababb 2
aabbbaaccccbcabb 1
bbbacc 1
ccccb 1
bcbaccbbacc 1
abca 3
babbacaaabbccb 2
aabcbaaababbb 1
cabbc 3
abcacbccb 2
abcac 3
cb 2
aa 1
accaaba 1
acabacacaaa 1
cabcababcc 2
aabcaaacccbbcabbaa 1
ccbacbbb 2
babbab 2
ab 2
cbbbbaacabbbba 3
aacc 3
bcaacbacaccababc 1
bcbbbaab 3
ac 1
cbccbbb 2
ababbabac 2
aca 2
cbabbbcab 2
abbbcabacbccbbcbc 3
bccaaacacccca 3
aba 3
acbabacc 1
cbba 1
bc 2
caacbacbbacbac 2
ccb 3
acaccbccac 1
aacbcbcb 2
accababaccacab 2
cca 3
cbacbacaaccacccbca 3
cbcbaccbcaa 3
cabbbaba 1
bcabaabcabcc 1
cccacacbcbbaacbccaaa 2
cabbccabcbabacb 3
a 2
bbcbabc 2
cbbbcaacbbaaccccb 1
bacbcaabac 3
abcaaaccbcaabbcbaaca 1
bbcabbcbbaaabcc 1
a 2
bbabbacbcccbcac 3
caac 1
ccbc 3
acaccbbacacbbab 2
bccbcaba 1
baccacabb 1
aabcbabaaa 1
bcbcabbbcbbbbbacc 2
bcbbabcbcabbabbcbb 3
caaaacacbaaaaaaccbb 3
ba 3
ccaacbbcaabaac 3
ccacbbabab 2
aacab 2
babaabacbbcbcbcca 3
babcbababcabac 2
caacccbcabccabbabbab 3
cabb 2
baccbcacbccc 3
bbbccbbcb 3
acac 2
caaaba 2
cccbaaababb 3
abb 3
b 1
cacca 1
cca 2
bbaca 2
aca 3
abababaccbcb 3
bbbcabcacc 1
cbccabbbb 2
aaabbabcbca 1
bc 3
ccbccac 2
babba 1
bcaaaba 1
ccbbcbab 1
ccabacaccabccbaaa 3
bbaacac 3
ccbcc 3
cbcaaccbc 3
bcabbcc 3
bccbacbbacccccbcacac 2
cbbccccccbbcbaaabaaa 1
bcbccaccbabccaaac 3
cbb 3
acbcacababbbaabacac 3
aacbbcabcccba 2
bacbcba 2
aaaaa 2
cabbb 2
bcabcba 2
cabbbababcbcaccabbc 1
acbbcccbcbbbcaaa 1
acbccaabbaccbcbaaac 3
abcbbbbaabacc 1
cbabccacbba 2
cacbbcbcbaaabbcacba 2
abc 3
aabacaaabbcbcbccba 1
cbacaaccbca 3
bcaaabaabacccc 3
bbbcb 2
bcbaabcabaccbacca 3
c 1
accaa 2
cbaca 2
bcbabcccbbcab 3
b 2
ca 1
bacab 1
cbbcbaaaaac 1
acccaccbcbcacbcc 3
cbcccbba 2
bcccbcabcaaaccb 2
ccaccbacc 1
ccacaabbc 3
bbbccbbccab 2
cbacbbb 3
cacc 2
aab 1
caccaaacaab 2
aaabcbbaab 3
aaacababcab 3
cbaacabcb 2
aabbbbbaabbaaaab 3
aacaaaaaac 2
cccbcbbaabbbaacccaab 3
bbbabb 1
bbabb 1
cacaccbababc 2
bccbccbcc 3
cbbaabc 3
bbbccbaabcccccbcbbcc 2
cabcaaccbcaaabbb 1
cbabcbbbbcca 1
bcbbc 3
acbbccbcbabbccbaaaa 3
baccba 2
baab 2
caacb 2
cbababcbbccaabbb 1
babaabac 1
accacb 1
bbabbcaaaccb 1
acaab 3
aaaaccbcccbbaaacaa 2
cbcb 2
bcabcbabbabacac 1
bbcacacabccacbacc 1
ccc 3
bcbbcaacaacabaaabc 3
acbbcbccabcbcbbbbcc 1
baabbcaaabcccbacbb 2
ababaca 1
cacccbaa 2
cabbccabcc 1
cbcbcbaccabaa 1
cccaaab 2
bcacbcb 1
abbcbaaaacacbccbcba 3
accabcaacc 2
aababaacbbaa 2
ca 1
acaacbcabcbcbbaccbc 2
ccbacca 3
caabbcabccbccac 1
caacccbabcbbabacc 2
aacbcbcba 2
bacacabcbabbcaa 3
bbcacabab 2
cbcaaabaacbcaaabcac 2
bca 3
cbbbabbacac 3
ccbcaacbabc 1
a 1
abcacbbcaaccbcaa 2
bcbabbcaccc 1
bbccaabacbbbbccc 3
aabcbbcabaaccaacca 3
abbbbccc 3
aaaabaaacbacab 3
abcaabccababbccbab 1
bcbbaccabcbccbccbcac 2
ccabbccbcacbabcbcc 3
bbbcbcbabcbaacbcc 2
cbacc 3
abaaaababcacaabcbb 2
cabcccaaabba 1
ababacbbcb 3
ccbbcb 1
baccabbcbcabbcca 3
caabcbaacbacbabaca 2
bcacbababcca 3
acaabbabaaaaacacaa 1
bacaababaacbacab 2
aaccabaaacbbaccac 3
accabaaaacabcccacbc 3
cbaccbbabca 3
baacabbcabbcccac 1
ababbcbcccbacacc 3
cbacccbaacbabcabb 2
abaab 3
caabaabbc 3
bacbbacb 3
bbbb 2
cccccabcbccccabcbcc 1
acbcbcbcccaabcabaaa 2
baccabcaabbaabcb 1
ccbbbb 1
cababbbcbccbbbbb 2
cbcacaabbb 2
accbcaaabbbcabbccbb 2
bccbbccbbacacbbccbb 1
cca 1
ac 2
cababb 3
abcbcbbcac 1
c 3
bbcaa 2
acbbbacb 2
aacbcaccbbaaabbab 2
bba 3
ababb 1
acaaba 1
cccabacbc 3
ccacc 2
ababa 1
cbababcacccabcc 3
cbbccbc 1
aabba 3
a 2
bcacaabcccbcaccaa 3
aaacccacaacbbbc 2
ba 3
bcbbbbcbaaaabca 1
abb 2
ccc 1
acaabcabbc 2
abccccabaaacbabcbbbc 1
cbccbbbbbbaaaba 1
accaaaaccccbbabaaaab 2
cbcacccacacabaa 3
bca 1
abcbcca 2
ccabaacaaaaccccabbaa 3
baccababbcccaccccbca 2
bcbabababbccccccbb 1
ccc 3
bbacb 2
cbbbac 1
bacabcbbbbcb 3
acbbacbac 3
aacababcbbabcaaccb 3
aaa 2
bc 2
bbbbaccbcacccbcb 2
baacbaaababab 2
bbbbaca 2
b 3
ccaccaababa 3
cbbbccb 2
aacacbaccacacbbbb 3
abbbca 3
bcacccabbaabab 2
cabaccacabcbbbaacca 2
acbc 3
c 3
aaacaaccbbcacc 1
ccaccaaccab 2
cacbabbbc 3
a 3
cca 1
abbbc 1
baacb 3
cbabbcacbabacbabac 3
ccbbba 2
aabc 3
abccc 2
ccabaaabacb 2
caaccc 2
abaccbba 3
bbcb 3
bcaaaaaabccaaaabaaa 1
bbcba 2
cacacccbcbcbbabbac 1
aaababbbbbab 2
babbabcaabcbbaac 3
cccacacabbacbccaacbc 1
babbccbc 1
abcacbaacbcabacaca 3
aaabacbbac 2
bcbbb 2
bbc 2
baaacbcabaaccbb 1
abcabbbaccbcaa 3
aaacaaabbccbccacccbb 1
bcbaacababcbaaa 1
caaacabbcbbbaa 3
abcbbbb 2
cbccabccbbb 2
aab 1
cacccaccbcaba 2
cacbccabbbbb 1
baabcbbb 1
bbbcb 3
cc 3
ccbbccbcbab 1
ca 3
caacccbaaabbb 1
bbaababbab 2
acaacac 2
ca 3
cbcbbcacbcccbcaaacaa 2
caaa 2
aacbabcbaacabcabbabb 1
abbccaaabbc 3
aaabcaaccbbabac 3
baa 2
cabbbccabccbcc 2
ccbacacbcccbccbac 1
bacb 2
abcbbabaaa 1
cabb 2
bb 3
cbbcccccca 1
aabcaa 2
cbabbaccaacabaaacccc 1
ccaaaaccaaabbcccac 1
bcaacaaabacbccabaab 3
ccababaaaca 2
a 3
ccabbaaabcbcabcaaaaa 3
abccccbcbbacca 1
bbbaacabbcaac 1
bbaaccbacbabaccbc 1
bbaccabbbbaaba 2
bcaaabcba 3
accabba 2
aabaaabcab 3
ccacabcaccbbab 3
cabacbaacccbab 3
aaba 3
ccabbcbaabcc 2
ccb 3
aaaabbba 2
cbbaacabbacaaaaba 3
bbccbcabbcbbbabbcaa 3
ccbbc 2
cca 2
bcbccabbbba 1
bcbbcaccbbbccbba 1
cabbcc 2
caa 2
ababcabccabcbcaca 1
abbcccab 3
cacaccac 1
bacbcbaacbcacaabbb 3
baaaaabbc 1
bcbbcca 2
cccbacbbbaaabacbbabb 1
cccccaacccbacbcabb 3
bbbaa 1
caacbcabacaccbb 2
cababccc 1
cbcababab 3
b 3
cacbbcca 3
aacc 3
cbbacbcabbaacbc 1
acbbababab 2
bcba 3
abbc 2
ccbcabaabacccccc 2
ccabccac 3
ccab 1
acac 3
acaabbcbca 3
bcaccbbabacbbabcc 1
cccbacccacacc 2
abccabacccbabc 3
ccaacac 2
cca 1
acbccaac 3
bbbcbbbcc 2
ac 3
cbbac 2
abcbcbaccaccababbaaa 3
abbababbaacccb 2
ccbabbababbcb 1
babaabbaac 1
baacbaaaaccbabccb 3
cbbbacca 3
cabaaaccacabccccc 3
aba 3
acaabaaab 3
cbacbccbababbb 1
cabbaccaa 2
caccacaba 1
bbca 1
cabaacbbacccbaccaabc 3
abbcaababbacb 3
aacbaccabaabcbaabc 1
bb 2
cbaacaacbcca 1
ccbaacbbabcaabc 1
bbcbbbababab 1
abbccabbbabbcca 2
abaaaaaaab 2
cbaaa 3
bbaccaaa 1
acbcc 2
bbbabbbbbab 2
cba 2
b 1
acaccaaaaabb 3
acc 1
baabaabccbb 2
acacacacaabbab 3
cccccbbbabcabccab 1
ccbcaccbb 3
acbaaaabaabcbaaacbcb 1
bcbcbbbbacccbcc 2
bbcacccaacbcba 1
baacaaabcb 2
abbbabbaabbcbbbbabcc 3
bcbabcaaabb 2
caaaac 3
ac 1
aa 1
bacbccbaaccccaacaa 2
aabcabbbc 3
aabaabccaababbcca 3
ccaabacbabbaacacbaab 1
a 1
b 1
bacbcabcccaabbbabcca 1
cb 2
babbcbca 3
bccacaacaaa 2
a 1
cb 2
cacabacccbccc 1
cbccbbabcaaacab 1
cbbcbacbbacacbabcc 1
bcb 3
bbabcabbacbabaca 1
bccaacaaab 2
bababcbabcba 2
aa 3
bcbbbacabccaaaccbb 1
cbcccaabbb 2
ccc 2
bccaacabbcc 2
cbcbbba 2
baacaaccabbbcc 3
acaccbacabcaa 2
bababacccccbcccabc 3
acaab 3
bbbbbbccccaacaa 3
abcacbc 1
cbaacaccbbcb 2
acbabc 1
acabb 1
aaacccaaaabbccbcbbcc 2
acabcbbcacacbacc 2
ccbccbcbaaccba 3
cbbccabbaacabbcc 2
abbcccacbababacbbc 1
acbccb 1
abbabcacbbcbbcbbacac 1
abababcbcc 1
caacbbcacbaa 2
bcbbaabcacaabcaccc 3
acbcacbabccab 1
abcbbcacbbc 3
caacbcb 3
b 1
cccccc 1
caaabaaacacb 2
cababbcaca 2
abcbcac 2
bbbbcbbaccccbabbbcbc 3
aba 3
baaccacc 3
a 3
acaaaacbcbaa 2
baccc 1
bccaacaccb 2
caabaabaaaabab 3
cbcaabcbabbcababbabb 2
babbcacacabaacca 1
caaccabcacbb 3
acccabccccbbc 1
acaccccbbaaa 3
bbabbcbb 2
bccbbccaccbb 1
acaaacbbbaacbb 2
cbacbac 2
cbca 1
bbbcb 1
bacabbabbbbacacba 1
aacccacacbaac 1
b 3
bcacabcbbbcaacbaac 3
b 3
aabaaccacaaa 2
bc 2
babccaaa 3
abacbb 3
bbbbbcbcccaaacccc 3
bcacbbbcccbcc 1
abbcbbcccbbbbabaaabc 3
accaac 2
bcbaabbccbcabbaacbac 2
ab 1
a 1
acacababbb 1
c 1
abbbbbcabbabababc 3
acbbacabbcabcca 1
aabaaacbaa 1
bcacaacca 2
aaccbbbcaa 3
babcc 2
bbcccaabcbcc 1
cbbbaca 2
cc 1
acccbaabbbabaaaabb 3
caacbc 2
ccbccb 2
aacaaccbabbccaaa 2
abbbcbcb 1
bcabcababacaca 3
ccbcabcbabbbacab 2
b 2
acbcbcccc 1
abacccab 1
cccbccbccabbccaa 1
caaabaaab 1
bacabbb 2
ccab 1
aacabaababcabbaccccb 2
cb 3
ccbcaabcbbbacabac 2
acccacaaaabacbcbab 2
acbbbcbcbabaccc 3
ccbcbacabcaabcca 1
bbbabcccbbccaac 1
acbaaba 2
bbcbcaaabbcbbb 1
aabababaacaacccaa 1
bbaca 1
cbbbaccc 2
cbbaacccaa 3
aacabbccacbbaa 1
aacacbccabcbcbacab 1
bbacbacac 1
bcacbbaaacabcbcccab 1
abbccbacabacbac 1
cbcaabb 1
abbbccbbaaca 3
acbcaaaa 1
abbbccbbcca 1
bccaaacbbcacbcab 2
a 3
bcabbacbaa 2
baaccaac 1
aacbbbba 3
cc 1
cccbbaacbcba 1
c 3
bcaabbbbbcbbabacacbb 1
abcacb 2
baabbac 1
cbabaccaacbabbcca 2
bcacaacccbcbbaacc 3
b 3
abbcaacbacbcbbbaca 2
ac 3
bacbacbbbccccb 1
caaaaa 2
aababcbccbbcbc 3
cbccbcc 3
aaabbbabbabbabba 2
c 1
aaccacac 2
cbabaaccabbabcaaaa 2
cacacbbbacccca 2
accabbbaababbcbaaab 2
caa 3
abaabcb 2
ccacaacbaaaca 2
bbcaa 1
ca 2
bcaccccbbcc 3
cccccbbacb 1
aabbaccacccacbb 3
caaaccabaacaabcb 1
abcccaaaaccbaab 3
bbc 1
a 1
cbccbbbabaacaaa 3
cbcbcccc 1
cb 3
abccc 2
acbb 2
aacba 3
b 2
ccabbcccabaccaaacb 3
bb 2
abaabc 1
bccacbbbbb 2
cbaccbbbcaab 3
acabbabbaabcbabb 2
bccbbccbcbaccbbbaca 1
bcccccbb 1
bccaccbabccbaaaa 2
cbab 3
abbcbcccbabbbcbab 1
babbccacaccba 1
aaccbacaa 2
accbb 1
ccaccabbacccaacbbcc 3
bbcbbabcc 3
abbabbab 3
bbcabbcab 2
ac 2
bacaacbabcaccbabc 3
baccaaabacaca 3
abba 3
ab 3
caabcbbcaaccba 3
cccbababcaaacb 3
bbbababaccbac 3
acabccbbbb 3
bbacacabbcaacbb 1
acbaacaccabbbcb 3
bbb 1
aacbbaabbcbaaccc 1
acaccbabcacabbcba 2
cccaaccaaabb 3
c 2
bccccaabcacccbbcbb 2
abbaaab 1
caabccac 3
accabcbbaac 1
abcb 1
bbabacaaccb 2
cabab 1
ccccacbabbbbcbbbbc 3
acbbaccabccacccccba 3
cbcaacbacccaccbaaab 1
bacaabbcbbaacc 3
ccacbcba 2
cacabcbacbcca 1
ccccaaaacbbcaccabcb 3
cbcc 3
aaccaacbcbcccabb 3
aababc 2
bcaabbbacb 1
ca 3
bbbb 1
bcbacccccaa 2
cbacccccabccab 2
caaac 3
ccbc 2
bacbbccaccc 1
abccaaabaa 1
caabab 2
bcbca 3
abcbbacaaba 3
baabbcbaca 3
bacab 1
bcaaacbbbabab 1
aabaabaacbacba 1
cbbcabccccbbaccab 2
ccbaabbbaaa 2
ccbaac 1
cbbbbacbbcbb 2
cbababaaaccc 1
ccaacacbcbbaccbbac 2
aaabcaccaccbbbbcaca 1
aabbcb 3
bbaaccbcbacbaabca 3
baaccbcbccaccabacc 3
cbccbcbaacc 3
aaaccccacabcc 1
aaccabbcaabbccbbcbcc 1
bcabcacbcaaccbbbcb 3
ccacb 3
ccabbacaacabbc 2
aaccacccbbbcaacabcc 2
ccbcccbbac 1
ca 1
bbabcccbacabcacccba 2
cbbca 3
cccbccacabbaacb 2
ac 1
aabbccccbccbbaaccbcb 3
cbcacbabcaaa 1
aabbcaabacaaba 2
bbacc 1
accbbcccbaaabcbc 1
babcaacbabbcacabbc 3
cab 3
bababcab 3
cbaabaccba 1
caabbbaacabcbabbcab 1
bbcabbcbbccbbbbacca 1
bb 1
baabc 1
ccbabababaabbb 1
bbcbcaacaccaabb 1
a 2
ccbabbbbabcbccbba 2
baaacaabacacaa 1
aacbbcba 1
a 3
aa 1
bcccccba 2
b 1
ccb 1
bacaaaaccaccbabaca 1
bacbccbacaccab 2
abccabbccaa 1
c 2
bcbaabcabaabbbcccbb 1
cccbcaccacacabaabac 3
cabbca 1
abbba 3
baaac 2
bacabacaabb 1
cabac 3
cbccbaccccccbbc 1
bbbbaa 2
bacaca 3
cbaaacbcabcbbbacca 2
ab 1
bcbbbbaaac 2
babca 3
aabbbacaacabcbba 2
acabbacbabcabaccbaab 2
bacaacaab 3
c 1
aaaaaccbcbcccb 2
cbc 1
abbabcbaca 2
bbabaccacbbabca 3
acbbbaaacbaaab 3
baa 2
aacbbccccccbabbaaa 1
cac 2
b 3
cabaaba 1
bbccccbbccb 1
caccbabcaaaaba 2
abb 2
cacbcabca 2
ccabcbbabaaabba 1
ccbbaccbcccbbc 3
aaabbccaabc 2
ccbabaaabcbaaba 3
accbcb 1
cbbcbbacbcbc 1
cac 1
abaabbbc 2
abbbabacbaccbccbbaca 3
ac 2
cacccaca 3
bccbaaacbbaacbb 2
caacccbcccca 3
aaaba 3
aaaaacc 3
bbbaccbbbbbaaab 1
bcb 2
cbbaca 2
bbaabbb 3
ab 1
caca 2
ccacabbbbacaaabbb 3
caaabbaacaabcacccc 2
accabccbaaccaa 1
cbbbaccbaabcc 2
bbabccbabbc 2
bcccacbbcca 2
cbaab 3
abccbcbbaacaabbb 2
b 1
bcbaabcbacccbccaaa 1
abaacbcaabbcbaab 2
bcabcbaaccc 1
ccaa 3
abccbbaacabbbbab 1
bcbbabbaacabbcca 1
cacbacabbcccbbcbbbbc 3
cba 1
bcbccacababaaaacb 1
ababcacaca 2
a 2
babcbcaaacbbbb 3
bbbabaacc 1
cabcacc 2
caacbabaabacabcbbac 1
acbacbaaccbcab 2
bacbbcbcba 3
bcaacbaabcbbba 2
bb 2
ba 3
aabbaabababcaabaaaab 1
bacccaba 2
accacbaaaabb 2
bacbbab 2
bcccbcaa 3
bbaaabbca 1
ccc 3
aaaaaccabc 2
cabaccbaabaabbcbaabc 2
bacaaccccc 2
accbcacbcbc 2
b 3
acaabbbcbaabbabbccac 3
aacacccaacabcb 1
caabbaccbbabcaccabca 1
bbcccabaa 1
aca 3
ac 3
cbbbcbbcc 1
cbcabaaaacabbb 3
acbcbaacaaa 2
bba 2
bbabaabaa 2
caaacaacacacacbabcb 3
abcc 2
aaaabcabacaacbcbaa 3
cbaababcabacbaab 3
caabc 1
cb 3
aacaab 3
acaaabcbb 3
ccbcbbaabcbbcbababc 2
ccacbccccaabbaacb 2
a 3
aaacbcbbc 1
b 3
cbaabacbbcba 2
ccabcacacacbbbcb 2
c 2
accbbbacabcacacbbba 2
bbbaacabbccaca 1
babcac 2
bcababacaaaacac 2
cabcbbabcbb 3
cccbbcc 2
cccbaababbbaa 2
cbcccbaacabc 2
ababbcababaabccabcbc 1
babbaaabbbccacabbcba 1
bacacabab 2
bbcaabaca 1
baaabcbcabba 2
bcc 2
abcbbb 3
babaabbbabbab 1
c 2
bababbabca 2
cbbbaacacbab 2
bbacaaabaa 3
acaacaaaabaacaabac 3
c 2
aacbaacb 3
babbacabacaabb 2
bcabbbaaccbbab 2
cbcbbbababcccbaa 3
baabbccbcbbabab 3
abbbccbcb 3
aaccb 1
caccba 2
caaaa 1
acab 2
abcaacaabaacbacab 3
caacbcacbbbcaabccbc 3
ccca 2
bccccbababccaabcbab 2
aacaaaabaabbcc 1
cacabbcbbbcc 3
ccba 2
a 1
acbaaa 1
a 3
baaacacbb 1
cabbcc 2
cbbacccacbaacbccacb 3
cbaaccba 2
aaaaabaaabbaba 3
babacabcc 1
babc 3
babbbbabcabbcbc 3
abbabcb 1
bbcbcabaaabcacabb 3
aacacbbaaac 1
ccbbbabbcaaabab 3
bbcabb 1
acbabb 1
cbcaccaccccca 1
baaaccbcbcbcba 1
bcacbbabbacbcbc 3
cacbacabb 1
cbbbccabbccccc 2
cbcabc 1
abbcb 1
bcaccba 1
aa 2
acccacbccc 1
bbbbcbcbbacccbcac 1
bacccba 3
aaccab 1
cccaca 2
aabbbabc 3
aabbbacb 1
acbccbaccacab 1
bacabcaacc 2
caabcabbcaa 1
caaa 1
bcacab 1
ccaacabccc 2
baabacbbcaba 1
abcabbcabaacaccc 3
ab 3
ccaabcbaaab 2
aaccbbbc 2
cccaccb 3
bbbcc 2
abcbaabbaccbcaaa 2
acabccc 1
aaabbbaacba 3
acbbabbaccccbac 3
bbcaabcbb 2
aaba 3
bcaaabbacbbccaa 3
ababacbaaacbccc 3
bbcccababcbaacbaaab 2
bbbcbcc 2
ccacbbcaacc 3
ccabccabbccabacac 2
bbcccaccccbb 2
abaac 1
bbccbaccabaabbc 2
caba 2
ccabbcbbbaccbcca 1
aabbbcaa 1
bbabbc 3
acacaccca 3
cc 2
caacccbabbb 3
abcababbca 1
accbccccabaabb 3
ccabbcca 3
acabcccaccababcba 1
ccacb 1
aacbba 3
bbbaaabbcbbbbaa 2
cacbaaccbacacbbcaac 3
abcbccabab 1
bacbccbcaaaabcbccacc 2
cbaac 1
acbaaccbabcbbcb 3
bcaabbbbcbaabbbacb 3
aabbbcbabbbcccbacbc 2
bacabaaabbbbba 3
b 3
abaccbbacbbbca 1
bbacbacc 1
cccbb 1
acaaaabaabbccabcb 3
aacbac 2
abbbccbcaaabaa 1
bbcbbccbbccccaaac 2
abcaacaa 2
cabcbaccbcccac 1
a 3
aaabcaa 1
aaaa 1
bcbccaabaaa 2
cabacaccbcbcaacccaa 1
acbc 2
acabcbacbacbccc 3
bcac 1
bbaacc 1
bbababcbcba 2
cbccccabcbacbaa 1
cbbccb 3
caaacacb 1
ac 3
aaccbcaacacc 1
acacbaa 3
accacac 1
cbbababccacbaaabaac 1
c 3
bcbaaacbbbccbaaca 2
aabccbaacbbaccac 2
bbcabab 2
bccbc 3
caccbaa 3
abbbabc 3
caacaacababaaa 1
bbb 2
bcacccabbacaaabaaba 2
abbccacac 1
aacbbcbacc 2
accbcbccccccaabbbbb 3
bbcbcaacbbcacbb 2
cbbaccaaa 3
cababaaaababbacb 1
bcaacbbcabb 3
bcabbbaaacaaacaaca 3
aacabcca 1
bbaccacabab 3
acbbbcacbc 2
acbbaabcbbaacabcbbba 3
acbbacac 3
cbbbbbaaaacacaa 2
cbbccabbabaaacbcccb 1
cccb 3
cccbabccbaaacbbb 2
aacacc 2
acaabcccaccaba 3
cbaccabc 2
ccbcabbcaccaa 3
cabcacaacccacab 3
acbaababacccbcacb 2
cacccbabccbccbccc 2
abacbaa 1
ccccacacababacabb 2
bcbabacbbcb 3
bbcabccccbcbccbccba 2
baaccabcaaccacca 1
bacccbabcacaaaacba 3
babcbbacaba 2
bccbcbbaaabaacbccc 3
bcaac 3
cbbccbabacbbba 1
cabaccb 1
baaabaababbcaaacbbbc 3
bacbabbcaacbcc 1
bcabcaa 2
cbbbccacaababca 2
c 3
bbcacbbabcbbcaac 3
bcabcccaac 2
cbcaccbbacacabc 3
ccbaaaaacc 3
a 1
cacabbccccbcaacc 3
baaabaabbbbcab 1
cccbaccacbab 1
cabacaca 2
cbccbaacabccbba 1
bcbccaaaabcbcccab 2
cbcbcccbbbacaabbbcb 3
caca 2
baba 2
aacbbbaacaabba 3
aacccbaa 3
cca 1
abbbb 1
cb 1
bacaaccca 1
ca 2
ccccaaba 3
cbbcacababccb 3
aabbc 2
b 2
cccaacbcccac 3
acbaaabbaba 3
acbabbcaccbbcaaacc 1
ccabccac 2
bbaaaccccac 1
bacccbcbbccabbcccbc 1
bbacacababaacbcbcbbb 1
ccaccbaaaa 3
acaccbcaaa 3
accabaabcbb 1
caaaababbbbaccbbccb 3
bbca 2
bbaababa 1
cbb 2
cbbbbcbbbbc 1
baaaacbaa 2
cc 1
cbbabcaca 1
aaaacc 2
baaaabcaccbccccbcaaa 1
cabcb 1
aaccbac 3
aabab 2
acababbababca 3
bccacccaabccccabcaca 2
ccbaab 2
caacaaaccbbcb 1
abbcbabaabccaaabac 2
accbcc 2
abcbbbcccbcbcb 3
acccaccba 2
ccabcacabcbcbac 2
bcbcbab 3
bcacbbbaccaccaacaa 1
cabbcaacabaaaca 3
bacccc 1
bbabbbcbabbbb 1
cabacaaaababbabcb 2
ccabaacaacccaac 1
aaac 3
bccbaabb 2
aac 2
acabca 3
bac 2
bc 1
bccccaca 3
cbbccaccccabaabbab 2
caaacbcb 2
bcccc 1
ccacbbcbcbcca 3
ab 1
cccbaaaabcbbbaacc 2
cca 3
bcacbaccaccabbac 2
acbcacac 1
abc 1
a 3
acaababc 3
cabaccbbababababcc 1
bcacccbbbba 3
cbbaccbbbbbc 2
caaaabaabaa 3
abbabcaaab 1
ccccbabbcaaa 2
acbbabbbbcbcbacba 2
ccbbacacacacaaa 2
cababaa 1
accccccbabaaaa 1
acbaccac 2
bcabacaaa 1
bca 3
cacab 1
bbcccbaabcbcaa 1
ccbbbabacabcbbb 3
acaaccccacccacaabc 3
ac 2
cbab 1
baacbccbbba 2
cbacabbacccbbbbcaacc 2
c 2
bbcab 2
cbbcbbcbcbbcbcb 2
abbcccacaccbcc 1
caaaccb 1
cccccacbcabaaacaaba 2
c 1
cbabaaa 1
acaabab 2
baacbbaa 1
bccbbaccbcbbc 1
acacccaabaaaccca 1
bbcbbbaccaccbbbb 3
bc 3
caacccabcbc 1
bbbcccca 1
cacaabbcabcaacabc 3
bcababcbcbcabaaaaccc 2
aa 3
bccaababbacaaabbaab 1
bbbaacbccaabcaccaccb 1
bbbbacbbbcaaacbab 2
aaaaacaabbcbcabacc 3
aaabc 3
aaaabacababcacc 2
abbacbccbbcacabb 3
bbabcbcbabbcbccaba 2
bccbcaacacaab 3
ccacbbabcabacacaab 1
acabaaabbbcc 3
bbaccaaaababbbac 3
ccbbbaccbbaccbacaaab 3
baccbbabbaabcbabb 1
bcbbabbbaacccc 2
aaaccca 3
bccacba 3
cacabbabccccbccacb 1
bbaacbcbbababbbcaa 1
aaacca 2
bbbaaacabacccccca 1
ccccbacaaaaccbaacccc 2
aacabccaccbbac 2
bcbc 1
abbccabcabca 2
aaacbbbbab 1
cacacabcbccccabca 1
aaccaaccacaccbacc 3
cbacaacbaac 3
bbccccaabaabbcc 1
ababccacbaa 2
acbcb 1
cabbcaa 2
b 3
acacbccabbbccccbc 1
bcbbabaa 1
abcbbbbcacabbaabcbab 2
bacb 3
acbaaaccaab 3
a 3
abbbbcab 2
acacaabccbbaaacab 1
ccb 1
bacabcacaaaaca 3
ccbcbb 2
aab 1
bcbcccbcbc 2
caaccbabcbaccaa 3
bbabbcbacbba 3
abaaabcbbaccccb 3
cacbaccbabba 2
cacabbcabcaacc 1
cccb 2
bcaabbcaabbabcacaa 1
acacbbcb 1
bbac 2
ccbb 2
bacacc 1
acbccbacacacccaa 3
caacaccacbb 3
ccaaacab 1
bccaaaabbbbaababca 2
cababcac 2
acca 3
bcaaaaaaac 2
abbaabcbccaccabbba 3
ccbbaaccbabbbbccbbab 1
bababbabccbcacbaba 3
a 1
cacccbcbabcbbaa 3
ccbaaccbccacbcbb 2
bcbabccccacabca 1
bbbcacbccabcaacc 3
bcaacbbaabbcaaabab 1
abb 1
ccacacbcaabaccca 3
caacaaccaaabaaa 3
ccabbccabaaccbbacabc 1
bbab 1
bcaabcacbc 1
baabb 1
aabbbcbbabccaa 1
aabcacb 1
ca 3
cbcbccaacbcacab 2
babb 3
bbaacccacacbab 3
abacbbbacbcbba 1
cbacccaca 2
aaccaabbbacaababcba 3
ab 3
b 3
bbaacbbbabcc 3
aabaaccbbabaacbaaaaa 1
cccaaaa 1
baaaababacaabaaa 3
aabacaccbab 1
ccbaacabbcacab 3
ccacbacbb 2
bbbaaaaaabacb 1
bacacbabbccbcbaca 2
bccacacbcbbaaccaa 3
cba 1
aacccbaaabbaacba 1
a 2
aaaaacbacbb 1
bacaacacabbbcc 3
aabcaaba 3
abcabacc 3
babcbcaabbacccac 2
ababcbabbaaaabac 3
b 1
bacabbb 2
b 3
cabbab 3
abaacabcba 1
babacacabaaabcbbb 3
acaacaabbbababba 1
acabcbcacbcacaac 1
abbccbbccabaccc 1
bccbaba 3
babacbabcac 3
aba 3
cbabbb 2
cbbbacbbccabcbbaca 3
accaaabcbcccbab 1
a 3
c 2
abbaccbbaccbaac 3
bac 1
bca 1
ab 1
cbbcccaccccb 2
cbc 2
cbbacbc 1
ccccabcabcbcc 2
bbc 3
accaabbcbbaacacbbcaa 1
acbbca 1
bbaaa 1
abccacaabc 3
bbcbccaa 1
abbbbbbccbaababb 1
cbacbbcaca 2
bacaacbcaacbbccaca 3
cbbaaccacacbbaa 1
cabacabcaca 3
bb 1
ccaababcaabaccc 3
cccbca 2
aaabbcccabc 2
bbaabb 1
cbccacb 3
accacbb 2
abbaacb 1
baabc 2
babbbbccbbbaacaaa 3
bcaacbaaaababccbc 2
ccacababbbabab 3
aacbcbccc 3
cacac 2
bca 2
aaacb 2
aabcc 3
ccccabbbaccbbb 1
cc 2
cabcccbabbc 2
a 1
bbaaaab 3
bccaaacbcabb 1
ccbcbaaacbccccacccba 3
bac 2
bbbcacaccb 3
c 2
bacbcacaccbb 1
abbabccbbcbabcabcc 1
abcccbabccca 3
cbbbacac 2
aaaabaabbbabcbcba 2
caaaacabba 1
ccaccccacbbcbbcbacbc 3
abbacacbcbaacacca 1
abbcaaaccaccab 1
acaabccacbb 2
baabbc 3
ccccacbcab 2
ccbbbabcbccac 2
bcccacbc 1
accaabccaaaacbcabcc 1
bbccabbacabababab 2
aaabaacacaa 2
ac 1
caaaaaacaaab 3
baa 3
aaccaabbc 3
acabbcccccabaa 3
bcbabbbb 1
cbbabcbc 2
accabacab 2
acc 3
aaaa 3
ccbca 1
ccccbbbbac 2
cb 1
cbbbbacbbabba 3
bcccbcb 1
b 3
abbcbbb 2
b 2
acba 3
cbbcaccacbabaacbabbc 1
abbc 1
bcbbbbababc 1
bacb 2
bacbbcbcbcabacb 1
caacccbccccbbc 2
bcbbcaaccaccaba 3
cbabaccabbcccaabac 2
b 2
bcaa 2
aabacacccbb 1
ccca 3
bcacbaacbacab 2
bbbacbcaabca 2
abbbac 2
cccccaaabacabcacb 1
ccbcaaaab 3
cbcbc 3
bbaabaccabaa 2
cb 3
cacabc 3
ca 1
ccbacbbbcabcbbcbaaac 2
aaaabaccbcccc 3
aaacaaaccabccaa 1
cc 1
aaba 3
bbacaaabaabacaca 2
babcaabcabcc 1
cbbcbabcbbaa 1
abaaccababaaccbbcbb 1
aacccccaaaacaabaa 1
acbbccbabcbcbbbc 2
abaabcabbbca 1
bbaabbbbbbcbcc 1
caacbcba 1
baaacbab 1
aaabaacbca 3
baccbcacaaccbcc 1
bbbccaccaaca 2
caccabaaaccccac 1
cbaabac 1
bcaaababcacbabc 1
bacbbaaaaaa 2
caacacabccccbcbbbca 2
ccccbccbaaacabca 3
bcaacaccccc 2
cacaaaabcbaab 1
cababaaaacbcbaba 3
baaccbbabbccbbbba 1
bcaba 3
cbaacccbbbcc 3
cbcccacaba 3
cbbaabbbcbcabcbbbb 2
bccaaababacb 2
acacaccbabccba 2
cbbaba 1
abb 2
cabaccaccbccb 2
babbacaacaabbbcc 2
caabaa 2
bbaaaccbbbcbacbbacc 2
accbcaaaca 3
cccccbbcbcaa 3
acbacbccbac 2
bcaaab 2
baacccbbccc 3
bbca 1
aaabbbbccccbbabcbac 1
acaacaaabaabacac 1
c 2
bcaaa 2
caabaaab 2
ccccbbabccabbabcc 1
cacc 2
b 1
bbccabcacbb 3
cbaab 3
accaaaabbbcacbaa 1
bcabaababbaac 1
baacccbcbcbbcab 1
bcbaabbabccbccbaabbc 1
bbbaaabccacbacaccb 3
caccaacc 2
acbcbbbbbccbaaaccb 3
abccbcbbccacabc 2
aababacbb 3
abbcabbbcb 2
cbabbccacbbbccab 3
bbaaa 2
bcbacaabbacbc 1
baaabccbbcbacbcbaac 1
aaabacbcccacbccacbbb 1
bcaacaaa 3
cbcb 3
accccbacacba 3
abbbccccb 1
cccaabaaaacbbabcbcb 2
bcabacabcbbcacaac 1
bca 3
cbccbbbcbbcbcbcba 3
ccbcaaacbbaaabcbcaac 2
caacbcc 2
bbaaaabbbabcb 3
abbbaac 3
cac 3
cbaaaccbcabaacaabbaa 2
cc 3
bcbab 1
ccabbbabacaaccc 3
cbabbabccbaa 2
bbccabac 3
baabbbcccacbcacbacba 3
bba 2
baa 3
cbaccacbb 3
bbcabbbaccbac 1
cacbbcabccacbb 1
cc 1
bccb 1
cabaccc 2
cbbbaaa 2
c 3
b 1
bcaccbbccb 1
cb 2
caaabbcabbbcccaaac 3
acbcbab 3
bcaacbacacbc 3
accbccbca 1
c 2
a 2
acb 1
cabaaccbabbaa 1
cacbacaccbcb 3
cb 2
acccbcbbbcbabca 1
acababca 2
aaacabab 2
cbbbaa 3
bababaabcba 1
cacb 3
b 3
acacacbbbabbcb 1
cbaaaacb 2
caba 3
abcaccbacaabbabaaac 1
baccabacbacbabbcbbbb 2
abcbcbaaaccacbbacca 2
cabbcbbaabccab 3
accbccbbbcababbc 2
ac 1
abcacacac 1
accbbaabbbaccabc 3
bccc 2
aba 1
abaaac 1
bcbb 2
abcbbcaccbbaacbcccbb 1
ccabcbaabbb 3
ababbccccbabbacb 3
bcc 1
acbabbcbacaabbccba 3
aaabacccccaababa 2
caccc 3
abaccacbababacabba 3
a 2
cabacccabccc 1
aacccbaacbacb 2
aacbbababcbabbbabbbb 3
ccbbca 2
c 3
aabbabbccbccbcb 1
babbccbbacb 1
ccc 1
abba 3
ccabbcbabbc 2
bbbabbaac 3
cbbbaacaaaabacbba 2
abcabbcbcacabbaaaacc 3
bbabaababa 1
babaacaccbccbccb 1
cacaabacacacaabbabac 2
ccababcb 1
cabaaabc 3
bbcacbbabccccaa 1
abaaaabacb 3
abcbbba 2
aabcbcbbbbcaaaac 2
ababcaaba 1
bc 3
bcc 1
abbabacaaaacaba 1
bcccacccc 3
aca 3
ababbabbab 1
bacba 3
acbbbcaaacbcacabbcc 2
bacccbaa 1
aacbbccccccbb 3
bb 1
c 1
acaacabcabccc 3
acbaacaabbcccbaaaacc 3
abc 2
b 1
babcbbcabacbabacbbcb 1
abbacbabbbbbbbc 2
cbbbcaaaabccba 3
aabba 1
accbabaabcaccabb 3
bbbabacbc 2
bbccbac 3
aababacacbc 2
bbcaba 3
bbabacbaabcaabacab 3
ba 1
c 1
bbcaaababaaabccb 2
cbaaabaacbcc 3
b 1
aabacccacabaabcbb 1
cabca 1
abaaaccbbccccca 1
ccca 1
ccbaababb 1
ccacaacca 1
baabbcabbcccbcaacba 3
cbcbcabbbabc 3
acccb 3
ba 3
abbbaacc 2
aabbbaaca 1
cc 2
bcaccaccaaabbaabc 2
bacbcca 2
bacbacab 1
babaaabbbaabb 3
accabbabbcca 2
bcaacacbbabaccba 3
babccbabacbabaaabb 1
aabaccaacaabbbb 1
baccaabbacbaacbacbab 2
bbababcbcb 1
bccbbabccca 2
bbbcccbbbccaabb 3
c 2
ababbbabccbaabca 2
cbcacbcbbba 2
cb 3
aaacacc 3
bcca 2
accabbbacbcaaabcabcb 2
ccacbcbbabb 2
bacacabbcabbba 3
aababa 1
bccbacaabab 1
ccabaaaccb 1
cbcaabc 1
abcabcccc 3
acbcabbcacacbcbbbbc 2
aaacabaac 1
bacaacaccacbcc 3
bcabaabababccc 3
acaaacbabcb 1
baccac 3
acabccacaabbacabccc 3
caaccbbacbbcaaabcbba 1
abbaacabaababcbbbbcb 2
aabcaacabcacaaca 2
cbabccc 3
acaaaccbbcacbbb 1
acacccbcaca 1
aaccacccbcbbacaa 1
bcbcac 1
bca 2
cbcaabbbaba 1
ccacbbacbcbca 2
cccbaacabcc 1
cabcaaccaaaaabcaaac 2
aaaacba 3
babb 3
a 2
ccabbbbbbabaac 3
acbcaccaa 2
acaacacbcccbbbaab 2
bcbba 2
aaaabcacbacbca 3
acbacacbca 1
bcabcbaacbcaabbaaaa 3
bacccababaaba 2
caabaccab 2
bcbbabaccabcc 3
aabcaab 1
aa 3
caccc 2
a 3
baabababbbbacb 1
cabcbbbcaabaaba 2
acabbababccccbcbcaaa 3
bccbbcabaccaaaabbab 3
bbacaacaabbaba 2
caa 2
cacbabcaacccac 3
cbacbbccccbcbb 1
bbcabacbbabbb 2
bcaabaabbcbb 1
accbbaaaac 3
cba 3
aabcbca 1
cbcacaaabbcbb 1
baccacbcaccccbacba 1
bcbaaacacbacacc 2
acacbaaaabc 1
abbbaaabaccacaa 3
ccbbaaaaccbcbc 2
ba 3
ccaccbcac 1
cabacaccacccbaab 1
b 3
bbbbcbbbbcbacca 1
abcacaccccaaa 2
abbaabcaaaacaacb 1
abcbcbcbbbaab 1
cbbaacacbaaacb 1
bccaabccacbba 1
bcb 3
accaaccaacbbbac 1
bababbacaaaacbbaba 2
baabbba 2
cccbacccca 2
aabc 3
bbbbbcbbbbc 2
bcaccaaccabbabb 2
abcb 1
bbccbab 1
accabbabcccbb 1
bbabacababab 2
acbcba 2
baaccbcab 2
accbbccba 2
abbb 3
cccabbac 2
bcaabbabcb 1
caacccbccaaccbbcc 2
bcabccbaac 2
acbcbacbccaaac 2
ca 1
bbbaaacaaabbbabaaa 3
babbbcabcbcaabcab 3
cabbbcaaba 2
aba 1
bcacbbcabaabbbbcaccc 3
c 1
caaaccc 1
cacbcbabbbacbababcab 3
ccaacbc 1
cb 3
a 2
cccbbacacbbcaccbabbb 1
cbacbaa 2
cbcacbacbaccb 1
cbbccacaacbcabacb 1
bccababbaaa 1
accacacbbacaabacc 1
bbabbcbcaccbcaaaabcb 3
baaacacacaabacaacac 2
bccaabacaaa 1
c 1
ccaaccbaaaccbbbacaba 1
bbabacbcbacabbccbab 2
babba 1
babaa 3
ccabcccb 2
bbbbacb 2
cbcaacba 3
bbabbbccaaccca 3
acbacca 2
aacbbacbb 2
b 3
cb 3
baccaaacbccabaccbbca 3
ccaacbb 1
aabbacaccaacabcb 3
bbababbbcc 3
bbbb 3
caaa 3
c 1
bbc 1
accbbbabc 1
ac 2
cacabaaccaccac 1
cacabbaaabbbaccabbcb 3
bbcaa 2
acaacbcb 3
bacacaba 1
cbc 2
a 1
ababbbbaaabcaaaab 2
abbcccb 1
aaaaabbbcabcbaaaa 1
babbacaabcbcabbccbcb 1
ba 2
aabbbaaccc 2
bcaabccab 2
caacaab 2
cbaccbcccbaac 1
acbbbbaccaaacaabbac 3
aacabbcaba 1
accbbaccccbcabaaba 1
abaabacccbbbaabbca 1
bbcacb 1
caaccacca 1
c 3
bbacbcbabbbbccababc 3
c 2
cbabcbabcacacacaaca 1
baabc 3
acabbccbacccacbb 2
bcccbbbc 1
bbaaacbabbccb 1
bc 3
acbcc 1
abccbcc 2
cacbaabacbbb 2
abcaaaaababaacbaab 1
ccaaaaacabacac 3
cbacbbcaacb 3
aacbcbabba 1
bbabb 1
baccbbbbcbcc 1
cbc 3
abacc 3
bbbabbaccacbcaabca 1
abbbbcbb 1
cbcacbb 1
bbbbababbbcb 3
bccca 2
caaaaa 3
bcbbbacbabbaa 1
cc 2
bbbbcacbccb 3
aaccbabbacacbbcccbcc 1
cccccababcbb 3
bbbacbccaccacabbaaa 2
babcccbcaacbaaccb 2
cbabaaacac 1
bcccaaabaccbcbcaa 1
bcbbbaabccacaac 2
caaacaac 2
ccbb 1
cccaaccaaabaccbb 2
abaabbabbbacaabac 2
aacbcccbbbca 1
accbabc 2
cbacaaababcbcaa 3
bccabbabccaba 3
ababbccbb 3
bacbbaaac 3
acbbaacc 1
cbc 2
baabbbacbabccba 1
cbaaacccaaccabaacb 3
aaccbacbbaccb 3
cabab 3
caacbaaabbacaacbb 2
bcaabbcbacab 1
cbbbcaccacac 3
acacbccbbcababcc 2
acacbbcbaac 2
bcbbbbbcccbb 3
aacabbbbacbacb 3
aaccbbc 2
bacbabcaca 3
bbbaccaabbcaaccccab 1
aca 1
c 1
bbacbbaabababbabccb 1
ccccbab 2
b 3
caccacbaabcccbbacab 1
bbaaabaaaabacabcccaa 2
bcbcbcccccaaab 1
abaccb 3
baabbbbbc 3
bcabcbbb 2
bbaaaccbbac 2
cbcbacabbaac 3
acaccc 2
cbbcabaabaacbcba 1
bbc 1
ababbbacabcbbacbcaba 3
bbaaacc 1
acaba 3
a 1
cccbbbbba 3
ca 3
babbabcccbbaacaacab 1
bb 1
cabcbaaabccbca 3
aabccc 3
aabcaccaacbcb 1
cbbaaabcc 1
aa 3
a 1
bbcabbbbaabbccbabcb 1
bcccaccbbacbac 2
ac 3
bbccabcb 2
abbabacbaaacccccbba 3
bcab 2
bbbbabaacabaaabbcab 1
cbbcccaa 3
aaaaaaccccacbcac 2
cbabcccabacbbbcac 1
acac 3
abaabbacaab 3
aaacababbbbaabc 3
aa 1
a 3
cbbbacc 3
abbbacbbcacab 3
ab 3
cbcbacababbaac 2
bbcabcbaaccccca 2
bbbbaaaacab 2
cbccaca 3
abbcaabac 1
bacc 1
cababbaacbc 2
cbbccacacccbbbbaaaa 3
cbaaacaacacaccbccacb 3
abaaacaabbbbcab 1
bacbaacccbcbcbcaab 1
baacbabccacccaac 3
baaacab 1
ccababbbcbabcaaacbca 2
acacbbaababbcbbaa 3
baccacbacbcaabcaabaa 2
bbacbcb 1
bbbaaccaacbbcaba 3
bbc 3
abbcacbccbbcccba 1
bbacaabbbbaa 1
aacabacbaacab 3
bacccbacbacc 2
cbcacbcbbbcbbcbbb 2
bccaabacaabbcaac 2
caabcbbaacccbcba 3
bcbabcbbccbbacb 1
acaccbcccaabbbbacbcb 3
acabccbca 1
accaacbaaacca 3
cbbccbbcabccbcbaccc 1
baabbabaac 1
abaaababc 1
ccbababcbba 1
bbac 1
cacbcaacbbabaac 1
accb 1
cccaaccbbabb 3
ababaacbaaba 2
abcbbccbcaacbcc 1
abbbbabbccbbcbccabcc 3
baabb 2
cccbabcbababb 3
bbbb 2
cbcbccbcbacabccabab 2
caabababcabcabb 2
ccbbaccccbcbabacbbcc 3
caabaaabccbaaa 2
cacabbcaabb 1
abcaa 1
bbbaacaaaaccbcbacab 3
abbaac 2
aabc 2
cabaa 2
cacb 1
aab 3
cabaacabbbaccccabc 2
acbaabaabcabbcac 3
a 3
abcbbbbcaaccbcbaaba 1
cbaabaaba 3
bbacacbbcacaccc 3
cabacabc 2
bc 3
bbccaabca 1
bbcacbcbbc 3
cbaacbbabccbaac 2
bacccbcccacbbcc 1
caaac 2
babcabcbcc 2
cb 2
acaabccbaba 1
cbcbaccccbc 1
abaaccba 2
b 1
caabaacbccba 2
acccbcccacacaaabbbaa 1
bcbcaacbaaaaaaa 2
cbbbcaabacbaca 2
ba 2
ccb 2
cacbbbbbabbccbaaaabc 2
b 3
bbcbacabccbcaabcab 3
bcabbbaacbcaaac 2
aacabcaaaba 3
cbcacbacccabbbbba 1
bababbabcacbc 2
baacbaaccabcbaabca 1
cbcbbabcaccbabc 2
caacccbabcbacc 2
babaaabccc 2
bbaccaababaabaca 3
ba 3
aabcacccbccbbcca 3
bacccbccaabcaacaabab 3
a 3
baccbcbbcbcbbba 2
abbabcbccbaacabbccba 1
bccbaaaaccb 3
bccacbbccabcacbaa 1
bcacbcaaabbbaab 2
acc 3
cccbaacabacccbbaba 2
bbcaccaacbbabacaabc 3
c 2
abbcabaaaca 2
cbbbbbaaacccbaacac 1
aacbbbc 2
cacba 1
abaabccabccbca 1
ccbcccccaaccb 1
bbaaabb 1
bcaccabcacbabbaaab 1
cbbbabababbbbb 3
a 2
bbaccbcaccacabba 2
bcbbaccbc 3
acba 3
b 3
bcbccbabbbaaaccaabcc 3
aabbc 1
bbaaacabbccababa 1
abbacbacaabccbbbabc 2
cbbcaaab 2
bbabbaaacccbbcbacacc 1
cbaacacccbabb 3
bcabbbbccaccaca 3
bbbbacaaaaabaabbbc 1
aaaccabaabc 1
ccccaabc 2
bababcacacbbccbbbbac 1
ccbb 2
bcccbbbcaccaacccbac 2
bcbbaababbbaaaabb 3
cabaabaaaccccbaccaa 3
cbbaaaccabbacabcb 1
bb 1
abab 2
ccababcaaaccccbb 2
caacaacbcbcbbccaac 3
cccbb 1
bbcbab 3
cabcabcbcaabccb 1
cabbaaabbcaaccacbcc 1
bbabbcab 3
cbbbaacbcacacac 2
aacbabcbcccbbccaaaac 1
ccabbaacbbababa 1
cabbbcaabcbccbbccb 1
bcccbabcaabc 2
cc 3
bcabbacbabaa 3
babbbba 2
bcbbbbbbaaaaacac 1
bccbbcbbcbb 3
bbaaaccaaccc 3
bccbbbaaaa 1
cabbbabc 3
b 2
cabcbbaabcabac 3
aaabbbbbabcabbcac 2
aabaacbbccb 2
aabbccbcbcbbcbbbb 1
bcccbaababcccaaccaab 1
abcabcccbccbcbaab 3
cacaaacbcbbbacabbac 1
baab 1
cccacabaccccccaaba 1
ccbbbaacbaaccabbbbcc 2
babb 3
aacbaaaccabcaccaabb 3
accababbbbaba 3
bcacac 1
ccbbbaaacbbbb 1
bbcaaaccbc 2
abcacbabcaababacbba 1
bcacb 2
bcbcbacabaaacacb 3
bbcccbaaaacba 2
ccabcacccbcaab 3
bcaa 3
bccbbcbccaccccaaa 2
bbaccbbbbacab 3
abbbaaccb 2
acbbaccabaa 3
ccb 1
bcabbbaccca 2
babc 1
cbaaacbbc 1
cbacacabcabaabbaab 2
ccbccbbbaccbbb 2
cabbababaababccc 2
acaacbbacaabcaaabb 3
abac 2
bbacbba 1
bc 2
ccabccbaaccbc 1
ccc 3
baaacabbacbbc 1
aaaabcca 2
cbbcbbbc 3
b 2
cc 1
cccaabbbbbabcaa 1
acbabbca 2
ccabccaaaacaabc 2
cabcc 1
cca 3
ba 3
acbcbcacbccca 2
cbc 3
ccabccbbbbccccaba 1
ccabab 2
cbbabbbbbcbcccccbbac 2
baac 2
bac 3
cbbbbacaaabbcba 3
ccccacccacaabccacbbc 2
abbcbbbabccbcaaccccb 2
bcbbbbabbabb 2
aacbbb 2
bbbbbbcbabbbaaba 1
cbabbbbcbbbcabbaaa 2
bccaccabbcbccbb 3
ccbbcabacc 1
ccaabacbaabbabbbbc 1
abacccbabcc 1
b 1
abbabbcbbbcabcbbccab 3
ab 1
cccbbbbaabbbababcb 1
bbaaaaccaccbaccbcb 3
bcabccaccbbbbcbbab 1
abcbcaabccabcabc 3
baabbbbc 1
cabaaaaccbbacc 3
acbaa 2
abaaabaabaccaaaabbab 3
cbcaca 3
bbbcaca 2
ccbcaabccaaaaccabbca 3
abbbbbac 1
abb 2
bbcabaccb 2
ab 1
a 3
accaaacc 1
bbaaabcbbbbcbcbcbbcb 3
cca 2
aacccaaabcab 1
bacaabcbcbbaaaabcc 2
abcccbcbabcacccaaa 3
bcccbcaaababcac 1
bbbbccbcbaccbb 3
bbbbaab 1
cabaabbbbabcbca 1
ccccbcca 1
cabacbccc 2
aabbabbcbbaa 1
aaabacbaacbbbcc 2
abacccacbacba 3
caabab 3
cbcbbacab 1
aacbaacccbaabcaac 1
abbbabbacbabbc 3
ccbccbba 3
bab 2
cbabba 3
bccaccbabbbabbacccb 1
ababacab 3
caabaacca 3
ccbaaac 3
bbbcbbccbcaacbba 1
bbbacabbbbaaabbaacbb 1
babaa 1
bbbbabbbccbccacb 2
aabbbbbcc 2
bbbcbabcbaab 3
abbbaabcbbaacaca 1
cbcbcbcacc 1
caaaacb 2
bcabcbbacc 3
bacaaababcbbcbcaa 1
baabcbbbabacccabbcbc 2
cbabcbbcaaacaacbc 2
a 1
caacbcabccac 1
acbccbacbbbbbb 2
c 2
acaababbcbca 3
acacba 3
bbcaaaacbccbcabbbba 1
bacabccbabac 1
babaaccc 2
bccbccaabcc 3
bcbcbaac 3
aabbcbbababbcabccb 2
babbac 2
bcb 3
bbcbcca 1
aacccb 1
acccbbbbcaa 2
baacaabccbbb 3
abbcc 1
babaacbcacbcaccac 3
cababbaacabcccab 1
bbabcbaaa 1
ca 1
bbabbcbaaabaa 1
baabc 3
bbabacacb 3
bbbaabaab 3
cc 3
babccccbbacbcccbab 3
aaaa 2
babbbbccbcacaacb 3
acaabcacaba 1
bacbcbcaababbcab 1
aaaaacabccaa 1
bbabaccbccbbab 2
abbacacacbbacaab 3
aaabacaabb 3
bbaaa 1
bcababccbabacacc 2
acbb 2
baababaccaaaccaabca 3
c 2
abaabcaacb 1
abccaaababc 1
bcbb 2
ccbccbabacabcbb 2
ccabbbbbcbcca 2
baccaaacaabcbbacaa 3
ccbaaaaccacbcabbbca 1
ca 1
abaaabcaacbabccbab 3
bccbbbbbbaabbc 3
acbbacabba 1
baccbcbbcbbba 3
bacaaacbbaabc 3
bcbaa 3
bacbccaacaabacbccb 3
cababcbbaaccaca 3
bccbcabcbbac 3
cbbcaaab 1
bbbbabaaacca 3
caaabaabacb 2
ccbacbccaaa 2
acabba 3
bbccabbbcaaacca 2
aabcb 1
cbc 1
cacbcacca 1
bb 1
b 3
cccaaccbaa 2
bbbbcbccaaa 1
cbb 1
bccbbcbbbcaabcbbcb 3
bbbbccbcbccbbbaacc 1
b 1
caababaaabb 1
cbcabcb 2
cabcaaccccaccccc 1
acbaabbacbccaccc 1
abaccccbabc 3
bbbcbcccbccac 2
cbaacbcbccaaabcccbb 2
ba 3
bcacc 3
baccaba 3
acbbbaabcbbcacbba 3
bcaaccccbbcaccbbcba 1
ccccccaaccbbacbaaabc 1
babcacbababb 1
aaba 2
cbacabcacabacacb 1
acca 2
a 2
acaaaccabcaacab 3
abbcccccbbbbbc 2
babacacbcbccbbbbaccc 1
cbccabccbcbababbac 3
baabbaaa 3
bccacabcccaba 3
bacbccaaaaaab 1
caaccbcabaab 2
ccbabbbc 1
cbbc 3
baaacacccbabcab 3
aacacbcbaabca 2
bbbcacc 3
ccc 2
accbbccacacccbcb 1
cccbaacaaacccccb 2
bab 2
ccccacbbaaccb 1
cbbcccbaaaacbcba 1
ab 1
ccbabbacaacbbc 2
abccbbbbbccbcbc 2
bbcaacbabaccc 1
cbbccccaacbbacaabcbc 3
caabacababbacaacbaa 3
acaacacbc 1
aabbccabcccbbaabc 2
ccbcbbbcaa 2
bbcacbbacbcbaa 3
acaa 3
bca 3
acacccc 3
cabbaabb 2
accbcbcbcabbaabcccbc 3
bcbcca 1
c 3
cccacbcaaaa 3
bccccabbcabcbc 1
ac 2
cccabbbbcbbcaccb 2
caabaccbaabcbcbb 1
bcabbcc 1
bcbc 3
aaaaccbacbaabcca 3
cbccbc 1
ababaccbcabcabbccbba 3
ccbcaacbabcbaa 2
cabcabbccbaab 1
bbccccca 1
bcac 1
cbcccaaba 1
babcc 1
aacabcccccabbbcc 1
bccacabaabccccaacbca 1
b 3
accca 1
bcccbaac 3
aabcabc 2
acaaaabccccabbaaaa 2
bcaabcacbccacaaacc 1
accaacbcbcb 2
cac 2
a 3
bcbbccacc 3
babcbc 2
baca 1
aaaacbbcabaac 1
cbcacacaccbaabcbcbc 1
b 2
aacbb 2
babacbccaaababc 1
cbcacccca 3
ac 1
bbbacaaaa 3
abaaabcbbbc 2
aabab 3
accbac 3
bccbaccbcbbababb 1
abcaababbc 3
bbcaacbaaacbb 2
caaaccbbbbaab 3
bab 1
cccaccaacccababbccab 3
baabcababac 1
baaabcaabacaaacc 3
abcbaa 3
abbbbcabacbcabbc 2
acccabaccccbccc 1
ababacabbabbcc 1
babbccab 1
bbababbababacbabcc 2
acaabcbbbc 3
acbbbb 2
accbabccba 3
baacbbcbbb 3
aaacabbaabcbbaaa 3
bbbbccaba 1
cabaca 2
bbbacccb 1
acbaac 1
aabbbbb 3
aabba 1
a 3
cbbcbcbcc 2
acbcaabcbbca 1
aaaaacacaaabbc 1
babacbacaaaaa 2
bbbbbac 1
bbccbcaa 2
bbaccabcbccaa 1
bbbbccbaacaacc 3
bbaabac 3
ccccbcccacbbccccbbc 2
bbccabaabbbcaacaccaa 2
cbcbab 2
ccaa 1
bacbacb 1
bbabb 2
bcbbcaabacabbaac 2
cccbaaabcabcaaabacc 3
abbbbbbcccbbccacac 1
caca 1
acaabccaba 3
c 2
bba 2
ab 3
bbcbccba 2
cbacbaaabb 3
aacbabc 3
abbabacbbccbccbc 3
cbccbbcbb 3
acbcaaaaacccaacbb 1
cbbcacacbbcacca 1
acac 3
cbaaaacbccaccacccc 2
bbccaba 2
a 2
bb 1
aacc 1
cabbcbbba 1
caabacbaabacbc 3
baaabb 1
a 3
accaacccc 2
cb 2
abbababacaacbcbbb 3
cabcacccabcbc 1
acaacaabcbcaa 1
cbbcbaabac 1
bcbaabccbabba 2
bba 2
cccacbabbc 2
aabcabbb 1
abbc 1
c 1
ac 1
aababbcb 3
abbcacbcaaccacacbcbc 2
bcbbbbbbcac 1
cbbcacbc 2
abbbabaaacbcbbcbbccc 2
bcbccbcaacaabbcbcccb 3
abcbbcbcab 2
acbccbc 3
cacc 3
cacabbaaca 2
bbbbbcbbbbaaaca 1
acabcacacacab 2
abcccaabbca 3
bacbbcbcb 3
aacaa 1
aaacbcaaaa 3
abcbaaabaaccba 2
baaabbbacbccbcaacc 1
ccaacaaaacbb 1
bccabcabb 3
ccccccb 2
abcccbababbaaa 1
aaacacbacabbacac 1
bbaccabaccbbacaa 3
aaccabccba 2
bbbbaab 2
cbbb 1
abaabcc 2
abbc 1
aa 1
cccaccabccaca 2
cbcaabbaabbbb 2
babcbcaaccbcaca 2
cbcbabaaacacc 1
babacbabbccaabcaca 3
babacaccbaacbbcbbb 3
cacbbcca 2
aa 3
aacababaabbacaa 1
abcbbbbccba 3
abbaabb 2
bbacabaaacbbaacc 1
b 3
abc 3
accccaaacbb 3
cbccaccba 3
abab 3
bcacbbbb 1
ca 2
cabbbccaccabccbbbcab 2
acabaacbcabcabac 2
acba 1
abb 2
aaacbc 2
caacaccabbacaa 1
ba 1
ccbb 2
acccb 3
acabcabbcaaaaa 3
cbbbacccaabcccabbbcb 1
ba 1
aaabaaccbaaaaab 3
cbbcbccbcacbcbca 3
ac 1
acccbaaabacacaa 3
bcbbbbacbcbb 1
acbcbbabbcacccaaa 3
ccbcbacaccbbcb 1
caaacabacaabcbabccb 1
bcacb 1
bccbcbc 1
aaacaabaabcac 3
ccaacbbcccbcbcbab 2
cbbacc 1
bbaccbcbacc 3
baaaabacbbcc 3
cbccbbaacabacbb 2
abababaccabcbccabcaa 2
baac 1
acbccaaccbcac 2
bbcaaabcabcbaaba 2
bccbbbcaca 3
caaaacabbaacbaacaacc 1
baaabbabaaccccccbbbb 3
aaccc 3
bcabbabcaacaacacabb 3
aaabbacacaa 1
acaaab 2
cbcbabb 2
bc 3
abbcccabababcc 3
caacbbaa 1
ccc 3
bb 3
baacaabbbcbabcabaaac 3
abbb 2
bcbaccbaaccaab 2
bbccabbbba 2
ccb 3
aabbbcb 2
abacbbaaabb 1
cbabb 1
aaabcbc 2
caaaaaccaabcbccaa 3
bcaacbcacaaca 3
babacbaaacbcc 1
cabbbbabbbcbcc 1
bb 1
abbccabbcaca 3
abbaaaabbcccbacccc 3
acabaaaabac 2
acbcbcccaccbb 3
bbbcbbbbacbbbbcbc 1
abbcbcbcbabcbbb 3
abaabbaabcbbabcab 3
cbaaababccbaaaabc 3
babbcbacabccbbbabbba 3
ccacbcaabbbcbaa 2
bbaba 1
aaacacbbccbacac 3
cabaabaa 2
abcbabcabccaab 1
acbbcbaaabaaaacc 3
ccbc 3
acaccabaaaabcacb 2
cccbbaabbaa 2
abababbcabaaaaaacbc 2
a 3
bbabaaacaacccbbc 3
aacac 3
cc 2
bccaacbbababcbacbb 1
aacbbbaaacaabcbcacac 2
ccbcaabaaacaaa 1
cabbabaaaabbacccc 1
ba 3
cacbacbaabaaac 2
cabcabbccbabbcab 1
bacbbcbccaccbcaccba 1
ccbbbacbaaabac 3
cacabacaab 3
a 2
aababbc 2
aaaccccabab 1
baaaac 2
bcabbbba 2
ab 2
bbcabbcaabbcbabbb 3
ac 3
cbcbc 3
bccabc 3
a 2
ccbcbbbcacbbbb 1
a 1
c 2
baabaacabccb 2
cbacbcaacbbccccbcaca 3
babccabaaacccbccc 3
acababbbcabaaaabb 3
bbaaaba 1
caccabcacacab 2
baba 1
bcacaabcaabacababcac 3
acbb 2
aabbacaaabacbbbcca 3
bbbaaacabbacc 1
ccaccaccbcbbaccccbb 2
aacccccabacbabcbabc 3
abbabab 3
b 2
ccacaac 1
babccbbcccccb 3
ccbaabac 1
bbacbacbbbbb 2
caacabbbacacbaccc 2
cbbcaaccabcb 1
bcacccabcaaabcaa 3
cccbcccccccbaaabbccc 3
cbabcabbbababcaab 1
baaaabacacaa 1
cbc 2
accabaababbabcba 2
cbbbcbccaabab 1
baabba 3
abaabcaaacbaacbca 2
accabcaacbcbacaabcc 2
abccccbcccabbc 1
c 1
babbbabcbccbacb 3
abccacbcabbaca 1
acbbbaa 3
bbaccbacacbcaaabcab 1
abbbbcbbaccaac 3
abbcccccaacaa 1
cccacbabaacbbc 2
abccabbcb 1
abaaabb 3
bacbccaaabacca 2
bbbacaacbcabcaaac 2
cccbbbbabbbc 3
bbaab 3
baabacc 3
a 1
bbbaacaabbcbb 1
cacbcccbacababaabcb 2
abbbaccbccbab 3
caccbcccb 1
bcacbaabcabcab 2
c 1
accacab 3
caacacacbbabcbaabaac 2
aaccabbcbbcbaab 1
ba 3
cccaccab 1
ac 3
abcacabaaaaaca 3
abbaacaaacaacabb 2
cb 2
cccaabcabcabca 1
accaccaccbbcbacaaabb 3
acc 2
acccaaccbbacacc 3
ac 1
aaabbb 2
cbbab 2
cbb 3
cbbbbc 3
abacbabcacaccca 1
caaaabcc 1
acabaababbabbcc 1
cb 2
cbcbb 2
bacacabb 3
acacbcccabccbcccaa 3
aababbca 2
aabccccabcaabbbccca 1
babbcbabbcaaacbabb 1
abbcacaacbcbcbacb 1
babbbabbaaccacacac 1
a 3
abaacacabc 2
bcababccabbbcabbc 2
aaccba 2
baaaaacbbcaa 1
cccbcaacbbbabaccabaa 2
bca 2
baaa 1
aa 2
bcacbcbbcccc 1
acbaababacccacab 1
cbabccaccbaac 2
abbcabccbaaacba 3
baacaacccaabc 1
acbacbbccbcaaaabcb 3
baabaaabbacbcbbc 1
c 1
cbbc 1
cac 3
caabaabcaabcaba 2
abb 3
bbaccabcccbbbabbccaa 3
bacacababba 1
bcabacabcacabbac 3
caacabbbcb 3
bbbbabaabbbc 1
ccbc 1
caaaaaabaa 2
aacaa 3
baaccca 3
baa 3
acab 2
ccaabccbccaaa 1
accaaaccaaabbacab 3
bbacbcabbbacbba 3
cbacbbababbcbcaabb 2
bbbcbbbc 1
bbbaaaa 1
cbcaaabbc 1
aabcbbaaaaaaacbbbcb 1
b 3
abaaccbb 3
cabbccabababaabbb 3
cbabcbaaabccba 3
bbccacaaba 2
aababc 3
baaacbaacac 1
acccaccbbabc 1
cccbbcbcacb 2
babcaabbbcbbabcbcc 1
accbbaabaaaca 1
c 2
bbabcbbbacbacc 3
aaaacbbabaaaaacb 2
bbbbbabacbcbccabc 2
cccacab 2
bbaacbaaacc 2
abcac 3
bac 2
baacccacbbbbac 1
ccacaaacaccbccacbbbb 3
aaacbcacbcbcccc 3
cbaabca 2
aaacbbcccccbbaacba 1
ccbbbcabcbcbcbbcaaa 3
ca 2
cbaabaabbabb 3
c 3
aacc 1
cababaccbcaaaaaba 3
bccbcaaaaa 1
cac 2
aaacbcba 2
ccabcbb 2
bbbaaba 2
bcc 1
bccbaca 2
bbcaabb 1
bccccacccacababcbcb 1
ccabbabbccc 3
caaacaaaacbc 2
cca 3
cccbbbacabbaab 1
a 3
aaacbbccaacacbcbcacc 1
baaaabbcbbacabb 2
cbacbbababbacbccc 1
bcbcac 1
ccb 2
bcbbababb 3
bbbaca 2
babababcba 2
bbabbbaabbaababaaaab 3
ccba 1
aaacbccacac 3
cabbaacacabbbbb 1
bacabbcaaacacacb 3
aaaa 1
accabbcbbabaaacbcab 1
bcaaacccac 3
abbaaccbbbccabcbacc 2
accabcbabacac 2
bbaacbcaabaccababbbc 2
aacacbccaccaba 3
c 2
a 3
bbbbbabbbac 1
acacacabaabac 1
bbccababccabaab 1
bacbbbbca 2
bcbbbcccabaaaabba 3
aaccaba 2
bbbcaccbccacccbcccbb 1
acabb 1
bbccba 3
acababbcabcacccbaa 3
aabacbabccc 3
acaaabcba 3
cbaaac 1
abccaabab 3
bbaaabacbabcac 1
bcabababcbb 2
cabccabcacabac 1
caac 3
bccbbbbababbaacc 2
cbcbbcaaabbabbacaa 1
abbb 1
abccaabacabcca 1
ccaabc 2
bacbc 2
aabbbcaacabcacca 2
ccccbcaccbaab 2
bcccaaaccaccccbcaa 1
abcaacc 2
cbacbbb 3
caaaaaaabcbbcbbbbcbb 1
aabcbabbaabbaaacca 1
aaab 3
accba 2
bbbacbacbbcbbccccccb 2
abbabbccbcab 3
cabbcbcaaacbab 3
babcacb 1
cbb 3
cabacbaac 3
baccbbaac 2
aacbbbcbbbcacc 1
ccbcbabcbcbcb 1
caac 1
ab 3
aaabacaccbabcccac 2
accaabbbbccba 2
aabbbbaabccabbbcbbbb 1
caccbaaabccaaaab 2
bcacbaaa 1
acacbcbca 3
bcabacabacc 1
cabcccb 2
aa 1
ccaaaccbacaaccccaacb 3
abbcacacbcc 2
bbbcbbccaabb 3
baacbccabbabbbaaca 2
cbbbacabccbaabbcb 2
bbcbac 3
aaaacaabb 3
bbabaaaa 2
cab 1
aacacbbaca 3
accaccaaccbacac 3
cacabaaaabbcacaab 2
caabccbbcb 2
cbccbabcbcaa 1
bcac 1
bcbbcbbaccababac 3
cacbbcaa 3
bbcbacccbbabaa 2
baaaabaacac 1
aacaaccbbbacaccc 2
cbbcccccbb 1
accbcba 2
bacbcccacbccbaaaaaa 1
acccacaa 1
bbbccaaabca 1
cacaabcbbbcb 2
cccacbcbaccbaa 1
cccbcbbccccbb 1
c 2
bccbb 1
bac 2
bbabbabcabaabcbcac 2
caacacacacbaab 3
bbbcccbacaccabacccb 1
bccccbbcb 2
baabacaa 2
cacaababbbacc 2
bbba 3
cc 3
abbaacccacaca 1
accbaabcbccacbabbba 2
babbcccbacaabccbbaa 2
caccccbccabbc 2
caaaaaccbbcbccbbab 1
ababccacabbaac 2
bbbbaaaaabcacbaccaa 2
ccac 1
ba 2
bbaccabbbba 1
bacbbaabbabbbc 1
ccacbccca 3
baaa 2
bac 1
c 2
abbaaacabacaccbaa 1
abccbacccbbcc 2
acbcccaaccbbbacaca 2
aaaccbaaccbbaabaca 2
abcacccaacccbbbcac 2
bcabcccbabcabcccc 3
acc 1
cacb 2
cbcc 1
caabcbbcbbabcbacb 1
aababacaabaccab 2
acabcacaacabccccbcba 3
cbcabbbababca 3
acaccaac 2
bcbaabbabbbb 2
baccacaaccbcaccaaa 1
cbacccaaacbbbcaa 3
acababcba 2
caabcbaccabccaaabbc 2
cc 1
bbacbbcaccbaac 3
cbaabbbaccaccc 1
bbabbcbccbaaccccab 2
bbaababbc 2
baccbbcacccbcbac 2
b 2
babcca 2
abbaacabbcabbabb 2
abbacccabcacbabc 1
abbacccbaaba 3
ac 2
acacccaacbcacaca 1
bcbbcbccabccc 2
abacabcbbaaacacca 2
bacbccaaab 2
ccbbbacbcab 1
bbbacbcbbcacaca 1
abccbccbaabacbacbb 2
ccbbac 3
baabbcbccc 1
acbbbab 1
babc 3
ccabaaccbbbbb 3
bbababaabbaabcbccacc 3
caacaccabcbbaccba 2
bbccaabbc 3
acabbcc 2
baabccbacababcb 2
bcac 1
caaccabacccca 3
aacbbacbbbb 1
cbaa 3
abbccbbcbacacc 1
cbbca 1
cbbbbbbbcbcc 1
aabcab 3
aacbabaccbcccc 3
bcccbaabaa 3
baaaaacab 1
abaaabccaaabaa 3
acbaca 2
abaccabaa 1
cbabcccbbaccc 2
aaacaabaaaabbbcaaac 2
babaaaaaacccbbbb 2
ab 3
bbabbbaacaaabbcb 1
babaaccbccbcabcaabbb 3
accacababa 2
aab 1
bbccbbcbcab 2
ba 1
aba 1
bbaaaccaccabbccb 3
cbbccabc 1
b 2
bbbbccacc 2
acccb 2
ccbbbcc 2
bbaccbaacacbbaacb 2
acbabaab 1
acacaaccabbccbcaaba 1
bbbbcbab 2
acba 3
ccccccccaaaabba 3
ba 3
caccbabcaaa 2
caccbb 2
bcacbcaaaaacccaac 1
bbcccbaabcbb 2
baabbbbbcbbba 3
abccbbccc 2
bbabacb 3
cbbbacb 2
abaabc 1
caaabbccabb 3
bccbaaaca 3
cbbbcacca 1
caacbaa 2
a 3
aabbacaaccaaacbbcbab 3
cbb 1
aaaccbbaaca 3
a 1
bcbcacaa 1
baccbaaaacaabcbaccb 3
cba 1
bbccbbcacbc 3
bcab 1
bcaacabcacc 1
aacbccc 3
ccca 2
bbcccbbcabbab 1
bcaccbccaabbacab 3
aa 3
aab 1
bcbbbabacbacca 3
baacbbccaa 3
bacabb 2
cccbcbccacaaa 3
ca 1
bac 2
bc 2
bccbab 2
caaaccabb 1
abaccba 2
caacacabcc 3
bcbbccbcbbcacbaa 1
cbbccbcab 2
cb 1
ba 2
bbbbcbaababcbaabbb 2
bcccbab 3
a 1
cbccacbcabccbbbbac 1
cbabbabbbacbbcac 2
aaccaaccacacbc 2
bcabcccccccbcbcabbca 2
bbabacbbcacaacbbbb 3
c 2
cacbbbbbacbabacbbb 3
abca 3
cbaabaccbac 3
abc 1
bcbcbcacccbbacabbcba 2
baaaaccbabccbc 2
babbacccccaccaccaca 1
cacbbaccacc 3
cbaccccacbcaa 2
acbca 1
bc 2
bc 3
caacab 2
aaacccacbaaacccac 3
cacccccaa 1
bbbaacabcbcbaaaabcc 2
bcccbccccacabaacbbaa 2
cbaccbacacbacaa 3
acb 1
aaabcabacc 3
bcbabcccc 3
acabccbcbababbacbb 1
cabbbabcacbcbac 1
abbbaacabbabcabcccba 1
aac 1
cacaba 3
aabbacbabbcaccbba 2
bacbccbaaaccb 1
ba 1
bbaabcaacabcaaacbb 1
baaabbba 3
cbcbcababb 3
acbbbbacaabacc 2
bcbabbcbabcabacaa 3
caaaab 3
a 1
b 1
acb 3
bcaaac 1
acbcacbbcaaca 2
bbababab 1
bbbcbcccbcccb 2
aaacaacaaababc 1
aacacbcabac 2
caacbbbaacbbabaabc 1
babcbbca 1
abbac 2
caacbaa 1
bbbccbbccbcacbcb 3
ababcbcbc 2
abcbcacccaaccac 1
babaaac 3
aacbabcacccccbcc 2
abaaacca 3
aacbaaccaba 2
bbbbbcbcba 2
c 1
cacbabbabaa 2
abcaccbbbcc 2
cbaacbbcbcbbcbb 2
bacacaabc 1
aabbbaaabacaabccb 1
aacab 1
bcc 2
abbaccab 2
aabcccccaaabaacbbcb 3
caaaabbbcbcabcaac 3
aaccbcbbaa 2
ba 2
ccaabcbba 3
bbaacccbcabcccaca 1
ab 3
c 1
bccbcccabbc 2
ca 2
bcaaababaaa 1
ababccc 1
abbbbabbabc 2
abcbbba 1
acbabbcacacaa 1
bcacab 2
cabccbabcbaabacb 1
cbacccbbaacbbbabacc 3
cbcacbaa 2
bbac 3
ccbcaab 3
ccaaaabbaabccbbcccbc 3
ccccaa 2
cabacbbcbcab 1
ccccbcaaac 3
aaabacccbaab 3
a 2
baa 3
acabbb 2
cba 1
cbbabcababaacbaabcc 1
cacacb 1
babbbcbbcbbbbc 1
acaacc 2
bbcbbaccaa 1
cacababa 2
bbabbbcaacccbaaccbba 3
bbabcacccac 2
ccba 3
abcaababcacbcaabbaba 1
cabacbbacbbcbcabbac 2
cbbabcbcaaaabcccaca 1
babcbbc 3
bbbbbbbbbbabba 2
cabaab 1
bcbabbbaccababcacc 2
bcccacbbcba 2
bccb 3
abccbccbbcb 2
aaccaaba 1
c 1
b 2
cccbcbacaabacbc 3
aabcac 2
babccbcac 2
baacbbcccbcaa 2
cbcb 2
baabacbacac 1
abaaaabacbabbbaaab 1
ccbcbcaaca 1
ccbcbbabaac 3
aabccbbacabaacabacc 3
caccbaaabcaaa 1
a 1
caccbbbbbbbcbcbc 3
ca 3
abacac 2
bbcaccccbbbcbbbbca 3
aa 1
cccbbbabbcbbbcab 2
baaaaabb 2
bcabccbbabaaab 1
baabccbacccccccbbab 2
cc 3
ccabbccbcac 1
bcbcbbaac 1
aaab 2
b 3
ccbccaab 3
aab 1
c 1
cbcacbabbbccb 3
bcb 1
babccabb 3
ca 2
bcbbb 2
ccaaccbaa 3
cbbbbccabbccbaacc 2
cbcabcabb 3
acccbccaaaccaabaab 3
bcacbabbbcbcb 3
abbaabbcaccaccccbcbb 1
caccccaa 2
bcabcacc 3
aaaabcbccabbabababaa 3
accb 3
ccbcacabbcbabbaab 1
abbbacaccacaa 3
cbac 2
acbaabbabac 2
ccbc 3
caacababcb 3
accbaccabcaabaaa 3
aaaaabacc 3
bbcbbccbbbac 2
cccccccabbbbcacbcac 3
ccaaccbaabb 2
baacacbaccb 2
cbaaaacaccb 2
cccaabbbabcaaaacaaa 3
bcacab 3
babbbacbbbbabbabaabb 3
ccacbaacc 3
bcbab 1
bbc 2
cbbbaca 1
bbcbcbccbcbcacac 2
cbaccbaaa 1
bbaacaccbcbcacbb 1
accbac 1
acacaabaccbcbac 2
bcb 3
bac 3
bcaaaa 1
aabcaa 1
acabbbcbbaacacbb 2
bcb 1
bbbbcbaabbbbbcaa 3
aba 3
cacacaaaaccccbb 2
bcccaaaaaabccc 2
abcabcacabccb 1
cacaaaabcbbababcb 2
bababcabacbacbabbc 1
b 2
ccabaccabb 2
caccabbabcaaa 1
ccbaccacaacaa 3
aaacb 3
ba 1
aacababcaaabcc 2
bcbccbacba 2
bac 3
cccbaacbaacacbccaab 2
bbccabaaacabbcacbb 1
a 3
accbcacbcb 3
b 1
bbbbcbabaa 2
bbb 3
c 3
baacba 1
aaaaaacabbc 1
abc 1
ccaccaacacbaaa 2
accaaccca 3
bcbba 2
bccba 2
abaabbacacaaa 3
a 3
cccbabcaccccabaaa 1
cbccccccb 1
abcccbbabbbbbbb 3
bccbcaccacaccaaa 3
bbacbbbcbcbccc 2
bccacabaaacacacbcc 2
cbacccac 3
cbacaabbaca 1
bbccabccbcbbbba 3
cbbbcb 1
bcacccbbacab 2
aaacc 1
cabbb 1
cbbcacbbbacb 3
cbbcab 3
cac 3
cbacac 1
bca 3
baacccb 3
aacacccc 1
acabbca 3
bbcbccbabcbabcaa 2
abbacccbcbcbbacbcbab 1
bacccbacac 2
aaccaba 1
bbbccccccc 1
cbabbaccabca 2
a 3
bbccaacb 3
abaabaabccbccbab 1
cbb 2
bcbbab 1
acbbbcccbcbcc 2
bcabbabbaccaaa 2
aabcbc 1
acbcac 2
bbbbbaab 3
bcbcacaaabcc 2
cbcaccbaabacbab 3
bbabaaccbbcaccba 2
cccacabbbbaacccbc 3
baaacabbbcbab 1
aa 2
caaabab 1
aacccabccaacaabba 3
cbcb 1
abbbbbbab 2
cbaabbcab 1
acbcaaacbbbb 3
cccabcbbacab 3
accccbbacaa 1
bcbbc 1
accabbaabcbaacc 1
ccbacbcaba 3
ccccb 2
aababbba 3
caacbaabbcaccccabaa 1
acaa 2
acbcacaaaacbc 3
ccaaabaabcbabcbcaa 2
ccbc 3
abacbbbcabcccabc 2
ccaaaaacbbcbbc 3
bcbbbac 3
aabcaaabcaaaaaaacac 2
abacbccabc 2
aaa 1
bacca 3
bccbbcbbbabcbacaa 3
cabccaccbcbbaabcccbc 1
c 1
aacacaacbcbaabbcc 2
bbccaacb 2
aaabcabbccac 1
cababccbabcacacccabb 3
cacabacacccbcb 1
aacaaabcbcbcbbcb 3
cabcbac 1
cbbabbcbaaaacccc 1
ccaaabcabbcbacbb 2
abcbcabcb 3
acabacbcac 3
cacbbccaccccaa 3
abcabab 1
aabaaabaaaccabcccc 1
caca 2
accbbaacabbabab 1
abbabcaaccbcca 3
accbcacaabbbbbc 3
babcabaabacbbab 1
bcababaccbcb 2
baabbccbcaa 1
accc 1
bbcbababcabbbcccc 1
aaacbbbcabbbcb 3
bbabbbaaaabcbcbacbc 3
bcbbabcccaabc 1
abbaca 2
bcacab 3
b 1
ccbbcbaacbabcc 1
cbacbbcbbccabbb 3
aabbbccb 2
baaccaacca 3
ca 3
ccabbbbccbacba 1
bcbcccca 3
cbbc 2
cccaaacabbabca 3
acaaabcababcbbb 1
aabcbaa 1
bcbcccccacbbcccaa 2
acbbcacaabc 3
baccccaccaccaacacaa 3
aacbc 2
bbaababbabb 1
abaccbcabaa 2
abb 2
accbcacaabccacaa 2
cbbbcb 3
abacbabacaacababba 1
abaac 1
bbacbbccabacca 3
bbbaaba 2
acbbcaaacaaccbcacabb 2
aaabc 1
bcbb 1
cccbbaa 3
bbcbccaacbacacbbcccc 2
abbbbacabbb 2
bbcbcaabcaccbb 3
ccb 2
cc 3
b 3
cacaababbcaccccbac 1
aacac 1
cbaabb 1
ccc 3
cb 1
aaaabcbcaca 3
ccba 3
bbbaaabcaa 2
babca 1
acbbaaabbaacbbccc 3
aaacca 3
abb 3
aaacbbb 1
bbabbbcbbabb 2
aabacacbbbbb 1
baaabbac 3
acabbcbca 2
acb 1
bcaacacbcccaaaccca 1
bbcabcbabababbbca 3
ccbcbabb 2
abcccbcbbababbbaa 3
cababbababbcba 1
cabbcbca 1
aaa 1
bbaabcbabbacaaaac 1
cbbaaacaaccbaca 3
c 1
aabcb 1
bacbbacb 2
abacacbaccbacbab 3
abaabbbccbac 1
cbaaaacbcccbaccc 3
cbcaabcccca 2
caaaabbcbbabccb 1
babbcabcaaaacccaba 2
accaccccbcab 2
baaaabbccbcaacacb 3
bcaccbcbcacbabcaacab 2
cbacccaabbacccabacb 1
cccca 2
cccbba 2
baccbaaacccb 2
cccaaaaaacbca 3
b 2
cc 2
bab 1
bacacac 2
bbcbaab 1
a 1
abbabacacbbba 3
babaaaaaababcbca 3
abccbbaaaaacacb 1
ca 3
bbcaaab 1
aacbbbbcb 3
cbccbaabbabbbccbccca 2
ccbabcbaa 2
babcbbbbccaccba 3
bacbb 3
abcbbc 3
cababcbaacabaabbcbab 2
ccaabacacbabcacaccca 3
bcbabbcbbaababbaacb 1
acabcbba 3
cacacccabbca 2
cbacc 2
bbabcbacacac 1
acab 2
cc 3
cbbcacbbbababccc 2
bcaac 1
aacacabbacaacbbcca 3
acaabaccccabcccba 1
cacacbacaaaccccba 2
aaacacbacacbcbca 1
caabacbcbcaacbcab 2
cacbcacbcccabc 2
cccbaab 2
cacbac 1
baba 1
cbcbccabacbccccac 1
bcbcb 2
aacccbcbcacbcab 2
cb 3
bbbcccaaaaaccbbccc 3
bbaccbccbabcc 3
cabcbaccbacccabcacb 1
cbc 3
cca 2
cbbbc 3
aacaccaabcbbaccacbc 2
bcbbabaacacbcc 2
cccbabbbcccbbbbaaab 1
cbabbabcccaabcbcbc 1
cba 3
aacbaabcacaab 1
baba 3
caccb 3
aabbcbcabbac 1
bcba 2
cb 3
cacccbabccbbcb 2
cb 3
caaabbccccaaa 2
cbaacbaabbaaacbaaab 3
abbcbaabbcccacba 3
cacbbacacacb 3
caa 1
bbaccacabaaaccbbcab 1
acaac 1
aacaacac 2
bbcbabcab 3
bbabcbbcbccbacbaab 2
cbbbccaabbcaabcaaacc 2
cacb 3
ccbaaccacbca 1
aabbbcacaaccaac 2
bccacbaabc 3
aaccaacaacc 1
abccbacbbacacccc 3
bccaca 2
baabacbcacaaaabbb 3
acccaaaab 1
cacaabccccabba 1
caacbacacbbccabca 2
abaaaacba 2
cacbbbaab 3
aacca 3
aaccccaaccbaababa 3
baababbcaccbbaccac 1
babcc 3
aaaabcaaaabbc 3
ab 1
aaaaabbccccbb 2
bbabcac 2
cccccbaccaabcbbc 3
bcabaa 2
bacabacacaaacab 1
cc 1
bacc 2
ccbacbcabccba 2
abaabccbaaaac 3
aaacbba 3
bacaabaabbacacbbcc 1
acca 1
bbabcaaabaabcbac 3
ccbcbcbcbabacccaacc 3
acaacacbacbcbacc 3
babccabbac 2
a 1
bcbcbccaca 3
cccbcbaca 3
bbaacccacbcbc 3
acacbbcabcbcbac 3
caaca 3
cacaabbbccccccbb 1
bca 2
bacaabaaaccbbcbbbaab 2
bbabbcbacbcc 3
aabacacabbabaacaba 2
cabcca 2
ccc 2
acbbacaab 1
ccbaa 2
abbabbcaacbccbcba 1
cabbcacaabbababbc 2
ab 2
abbcccacbacacabaaa 1
acbbbaccabaa 1
abcaacababbccabbb 3
bbacbabb 3
ccb 1
a 1
bb 1
ccbbcabc 3
bbcb 1
bbccbabaa 1
aaaabaaccbabbbccb 3
bcbc 1
bcbcbbaa 3
cb 2
aaccbccaaccbaaaabaa 3
bcacbacab 1
abbbbbcac 2
bbacbcbccaabcabbbca 1
abacbbcaababcbcaabc 1
bba 3
cbaaaacacb 3
abacabcbbaccc 3
bc 3
aba 1
aabbbaacbabccaa 3
bccacaaaccbcbabb 2
bbbaabccb 1
cbac 1
baccbbbccbccbbca 1
acb 1
cab 1
acabbbac 1
babcabaacaacb 2
aabaacbbbaababbba 3
ccbbacabb 3
acaba 2
cbbbccbccbbacacabc 2
cbacbababcbaac 1
ca 2
bb 1
abbabbaaacccc 2
bbccbcbbbaaacbacbc 1
baacc 1
ccacbbaabbbccb 3
aabcbab 1
cb 2
caacacabbabaaa 1
cbaaacbcbabcaacb 1
aacca 3
aacaab 2
baccacabbcccbaac 2
bcbcacabbccbcacba 2
cc 1
bccababaab 1
aaabba 3
bbbabaccaacbbba 2
ababbcbbacbccbbbacb 2
b 3
cbbcccccbcababaaa 3
bcbbcacacbcbcccbccca 1
baacbc 2
caabbbcbccca 3
baaacbc 3
bcccbaaabbc 1
ccccbabacacacacbccc 1
cbc 2
cabbaabb 3
abbbbbccabb 2
cabcaaccbbaabba 1
bacaacbabcabaabaab 2
bcbcbaabc 2
bba 1
bcbcabcbbaaca 3
bbabbbccacacaa 1
cabcacaaabcb 2
aaacb 3
accacabccaaa 2
abbcacccabcbac 1
aabccbaccbababaaaac 2
acaccaaaa 1
babbbabb 2
cbbcbbaccaac 1
bcabacbabccbbbbbbc 3
bcbabaabbcbbacabb 2
cccbab 1
aaacbabaabcbacbc 3
a 3
acc 2
abbcccaaacabacca 3
aaaaababcbaacbcaaab 1
bcbbccaaaacaabc 3
abcccabb 3
cbacaabbcbbccaa 1
cbccababbaabbaababba 3
ccbaccbaabca 1
abacbbb 2
acbcacaababcca 3
accabbbaacac 3
ba 3
cbcac 3
bacbaccabaaca 2
aacbcbcababcbbacbaba 1
cabccaabccaa 3
cbabba 1
abcbcbaccbbabcabac 1
abbabaacaacc 1
bbb 1
c 2
1234567
```

```expected hidden
82598 2512
```

```stdin
4731
cbab 1
aa 3
bcababcaacbb 2
bbccbb 3
ccbaabbbabcaabacab 1
cbcbcc 2
cccacabbbca 2
bcbcbbabcabbc 1
acaaccbaccbbcbababcb 2
cbaaccc 1
cbaca 3
acccacbb 1
bcbaaacacaacabbbaa 2
aabb 2
abbabcacab 1
bcabaa 3
cbbbcaabaaabccb 3
abccc 2
bcaacccac 1
cbbbacaacbabbaaaabc 3
cccaacb 3
b 3
abacaaabcabba 1
abc 1
bbcabababba 3
aa 3
abbaacc 2
acabc 1
acabbbbbcaaac 3
bbccbbaacaabbcbbcc 1
cccacaa 1
abcbaaccaca 1
cbbaccbaccb 2
bcbabbbababcaca 1
c 3
cabbaccbcb 3
bacacbbcccabbacacaab 1
abbaa 3
bbabbac 2
acbabaaaabaaacbccc 1
bccccabcbcbba 3
baaaabbaabbbaa 1
bbbbcabcbbacbaa 1
baabaabcccbcbcbbcab 1
ccc 3
abbaccccacbabcaca 2
ccbacaa 3
ababbabacca 1
aaccbca 3
bccabcca 1
bcbccccbaccabaabbb 1
caccbabcaaababccbc 3
bbbaabcaccbbaabccbab 1
ababccabccbaaccab 1
aabbbaaaaabcbcaaaccb 1
aacbbaabbbabcaccccaa 2
bbcbacababcbb 3
cacccccaab 2
aaaabcaabaaababac 3
bbaaacacaccabbcaa 2
bcc 1
abcbabbcbababcb 2
acbabbababaabcacbbaa 3
cbacbaacacabaaba 3
caacbcabacbaba 3
ccaccbbb 2
accccccbaaacac 1
aabacccabcacbbba 2
ccbacabaacccacacbcab 3
acaabbccba 1
bcbba 2
babacaaabacacc 3
bccbbabbc 3
c 2
babbbacabcbbbbcb 1
babaabbb 1
abbabaabaa 2
bac 3
bbbcbca 3
b 1
cabbcaaabcbbcacccc 1
abbcacbcc 1
bbacbcbaaaccbbb 3
bbccabbbac 1
ccaccaccbbbcab 3
bbccabacbcc 1
aba 1
bcc 3
acaabbbbbbbcbcacbac 1
a 2
abbcbabccacacbbcbabc 3
abcbbacaabc 2
c 1
cbcca 2
aab 1
baccccbcbcaacaa 2
cbcbb 2
acbcaaabbaacabaa 1
abacabaacbba 1
b 3
abbbccbba 1
ababbbbcc 2
bb 3
baccac 1
babbcbccc 1
aacbbaaac 2
aacbbbcacabbcabc 1
bbccb 3
accca 2
abbacbccbbaab 2
abcacc 1
b 3
bcbcacba 1
accacaacbacbbaaaab 3
caccacacbabbccc 1
bbaabbaca 3
babcabbcbbbaccbbbcc 3
acabbacabbcbccbcaccb 3
ccbcbcacac 1
caaacabcaabbbbab 3
b 3
cab 3
aacb 3
aabbbabcccbaacab 2
bcab 1
baaccbcbbc 1
accaaa 2
cbacacca 1
caaccbab 2
abcabaaaaacb 2
bcaccbcccaca 1
ccccaabbb 1
aacbaaacacbb 1
caccaaaabaaca 3
cbcabbbaccbcba 3
cbbbcabccaabbcabb 1
bbccbabcbcbb 2
acbbbabbcaaabcaaccbc 1
a 2
bbaaacbbbabbb 1
cbaacbcabbcccccb 1
aabbbbaa 3
bacbcabcabbccaacaa 3
bcccaacaacac 1
acaccccaaaacccbba 2
acccabcbccbbccaaac 3
cacbacbc 1
cabacccbcccbab 1
cacbcbccccbcbabcb 3
bcabcacabbacaacca 2
baabcacacbacbaccbbcc 2
acbaaccbbbcaaca 3
a 3
bbc 2
ababbbbbbaa 3
bbcac 1
bacacaabcaaacbbb 2
bcabbaabac 2
baccac 3
bcb 3
bbbcabcab 3
caccbbbcacbbcbbcacaa 1
baccaab 3
a 3
bcaabbcaccacacc 1
a 1
ca 2
bccb 3
aaa 3
cbbbcbbbcbccacacaab 1
bcbcbabba 2
ccbbabaab 3
acab 3
caaaabbacbc 1
accccaabacaa 2
aacacaabaaabbacc 3
bbabbacccaabccaa 1
ccccccbcacb 1
bcacbac 3
bbcaaccbccbccabaaacc 1
acc 3
bc 1
accb 2
aacbcaaa 2
aabcacbaacbcccabbbca 2
caabacbbbbcbc 3
aaaaabccbbacbccc 2
bbabbc 1
cba 3
ba 1
cbccacc 3
ccabcaabb 1
b 2
bbbbcbcbbccbb 3
bcaccbabbc 1
bbaaccc 2
bcacaacbcbaabbc 2
aabbcccbaccc 2
ccbacabaaa 3
bcccbabbcb 3
bbaa 1
b 1
bbabbccaccabbbbcba 3
baccccacbcacaccb 2
ccbaa 3
aababbabaabcbacccbc 1
abbcbcabbbbcaccbb 1
acacaccbaaaac 2
cacbbbcaacaac 1
acbcabaacaaacb 1
bcbbcbcacbacba 1
cabbb 1
bcb 3
cacbbcaaba 2
ba 3
babccacccaacabccbba 1
caccbbccabaaaa 3
caccbbcccabcca 1
bbababbba 1
aab 3
abccaac 1
cabbc 3
bc 1
cbbbccaababacbbacca 2
bacbbbbcbcbc 2
acbaabbb 1
aa 2
cbcccab 2
abababa 1
ccaababccacca 1
cacbacacbbaba 3
acaaab 3
bccbaaaabacabbb 1
bbacaabaaa 2
bcbcca 2
aacabcbacaacbb 3
cbacbaaac 2
aab 1
ccabb 1
bbcaa 3
ccaaabcaa 1
bbcccbaaccaaabbcac 2
bcbab 2
caabcaacabccbbbaabb 3
cbbacccbcba 2
ac 3
cbcaaabcbaccbbccaa 2
acbababbccbcb 1
babac 1
cabaaaaaacca 3
cbccaacbcbbbabbccbb 1
abbcb 2
bcabcbacabab 3
abbac 1
cabaaabccabb 2
bbabbbcccacbccba 2
aabbbbabcabaabbbacb 1
bbabbcbccbac 2
abacbc 2
bbaaababbacbac 3
bacbacca 1
cbcaaaabbbcbcccabbca 1
aaaacbaa 3
cbcbbca 1
ababcbccbcacaba 2
baabab 1
acccabaa 3
abbbcccbaaacbba 1
babcbbbcbcb 1
cccccbacbabccaabb 2
cbcbaccbbcbbcbccca 2
aacccbccccacaac 1
babbaacbabbacca 3
babbccbabacacb 2
aaaaaacb 3
bcabbbacca 2
acba 2
babca 3
bbbccabaccccacaba 3
cccbca 2
cacbacaaacabaacaaa 2
abaaacabcbcab 1
abacaccbcbbabaaccaaa 3
abbbbbaaccccbaccbaba 3
bacabaabcbcaa 3
ba 1
bcacccbaacccaaaccacc 1
baacccacccbcccaa 3
aac 3
c 3
bbacbbab 2
cacacacbbaa 3
aacbcbccbccbcbc 1
bccbc 1
ccacabacacabcaaa 2
bbacabbacbac 2
a 3
cbabcaccbba 3
accacacccb 1
caccacbbaaacb 3
bbaac 2
babbccbabcbacbcbbac 3
aaacaababb 3
cabcbccbbbccabccac 1
b 2
abbababccaab 3
cacaa 2
cca 1
cacbaaaa 3
cbbcbccacca 3
bcbabcbb 3
cbccacbcba 1
ccccbc 3
acbaacccc 1
bbcacacbaac 3
aabbccbaa 3
cbbbcbccbcacccacac 2
ccabbbcbbaccbbcc 2
caaabbabb 2
cbccaaccccbcbca 1
caacabbaaaccbcbaaaaa 2
bcbbcbabbababaccc 1
aabccccbc 2
bcabbbaa 2
ac 1
caabcabaaabacaaa 2
acccba 1
bacccbbbbccaabb 1
babaaccbaabca 1
b 1
aacbcacccaab 1
bcbaccccbaacbbc 2
abb 3
ccababaccabaaabccbab 1
cbaabaabaacabb 2
cababaaccbba 2
babcbbaacbabccc 1
acbbcbab 3
abbccbbcaa 2
abbaaacabacac 1
aacbaaaabbaacacccab 1
abcca 2
babccbabacaaa 2
bccbacbaaa 3
cbbcacaca 2
a 3
b 2
abbcabacbbaabaaac 1
abcbabbaa 1
caaabab 2
bcccbcabaacbb 3
cc 3
cccbccbbbc 2
cccbabbcaaaabac 1
ccbcabbcabcb 3
bbbaaacbccccbbbacabb 3
cc 1
bcbbababbacac 3
c 2
abccacba 2
ccccca 3
bac 1
acaabaabcbbaacb 2
ccbbbbaabab 1
cabcacacbcbbaaaab 1
b 3
acabb 3
baabccbccacbbbbaccc 1
cbb 1
cabbcbbccbbaaacaaac 1
cccac 3
bacaacc 1
cabbaaaabaacb 1
acccaccbbbbb 3
abaaaabcaab 3
cbbabbcbccccc 3
bccacbaccaaccca 3
bacccabbcbacbb 3
bbaba 2
ca 3
aacacacbabaacccacc 3
aabaaabbbbcab 2
caababbaaabcba 1
bac 3
aabbaaaccab 1
bbacacbcbba 3
aaaacabc 1
cbaacaba 2
bccaccbb 1
ccccbbaacbbcbcacaac 2
ccccccabbcbcccccaa 3
baabcbbabccc 2
cac 3
acbbccabbccaaca 3
cacbab 1
caababbcbcacbba 2
abbabbcbababbbc 1
ccabc 1
ccab 2
caccacacacacbc 3
abbcacbaabba 1
acaabbabaccacccb 1
caaa 2
c 1
aaaaaacbccab 3
aaaabcaab 2
abbb 1
bbbababbcbbcbcabb 2
acbacabaacabbcaacaa 3
abbbbabaabaaacbcba 3
ccbacbabccca 3
acbabcbababcaac 3
acba 3
acbbacbabbacbabbabaa 2
ccabcbbb 2
acbbbcbaababcbcba 2
abcbbcbcabbaccbabcba 1
abacbccabbbbbba 1
bccbaa 3
abbc 1
bccaacabcbabbacbac 3
aabaaacaaaaccbbabb 1
bbabbbabbaaccaa 3
ca 2
acaacbab 1
babcbbcbbcacaa 1
bbbabcacaccbabcbabbc 1
cc 3
cbccacbcabccccbaba 3
c 2
cabcbacccccaaac 2
cbccacaacabcaaabaac 3
caaccccacaaaabcca 3
ccbbbabb 2
bbca 3
cbacbacaccababab 2
ccbccc 3
aaaaacacc 2
b 3
a 1
bcbba 2
caabbbcbabbaa 2
bcacccaabcaac 3
acb 1
bbccbcabbaaa 2
ccaaacccbbc 1
abbbbb 2
bcbbaac 3
bbb 3
cbb 1
aaccbbabcbcccaccbaa 3
aabbbccbaaaabbbcc 2
bccaccbaacbc 2
bbbacbbbab 3
abbc 3
aaabbcabbaabaab 3
bacbcabbabbbcccbbcac 1
acccacbbabaab 2
baaacaacbcccbaa 2
cacbbacbccc 3
bbacababbccaaaa 1
cbbaaab 2
aaaabcbbc 2
aaccbaba 1
acbcaabaccc 1
acaccaabbbcbbabbbacb 3
bbaabcbaacabaabab 2
c 3
cabacccbbabcaaacbabb 2
cca 3
abbbca 2
bbaccbbbbcbb 3
aaccabcccbbaba 1
aaabbc 1
cacbbaababaababbbb 2
bccccc 3
cabaac 2
cbaaacab 1
cacabccbc 2
bcacacccbca 1
cccb 1
baccacbbababbca 1
cbabbcaacbabaccabb 3
accb 2
abcbbbaacc 2
bcaaacb 1
a 3
bbcbcbcabc 1
bcbcaaacacbabacac 2
baab 3
aabbabbbbbccbbbaaaa 3
ccbaaacccbbbabbba 1
ccababbccac 1
abbbcacbacbabcaa 2
cccbca 1
babbaabcabcacbccbbcb 2
aacccc 1
bbcbabcaa 2
ccababbbccabacccc 1
caabaabbca 1
aacbcacbc 1
cbaacacaababbbaccacc 1
cbaaabbaabccccabac 2
acbacaccbcac 3
bcaccbbcbbbabb 3
b 1
accabcbc 2
cacbaabba 1
acbcb 3
aa 2
bbbcaacaaa 3
acbabaccacba 2
cccb 2
abbcccbacac 1
bab 2
cabcaaccba 3
bac 1
abbaccabbcbbaaaccb 1
aaaabbabbaaacaabc 2
babb 3
bbcbb 2
bacbcaacccaabcaaab 1
cbaacb 2
abaaaaab 1
ababbcaccbbb 1
ccbcbabbca 2
baaaabbbbccabcac 3
cacababbccccb 2
acbaaababaccacc 2
acbaaabccaccbbabbcc 2
cbccbbcabacaca 3
cbacbbbbbbbbcccaa 2
cccaabaccbbbbccaaba 1
abaaca 3
cbabbaabcaaba 2
cbaaaccccaa 1
aaabbbccbacbbb 1
abcb 3
cccbcbaabbabacbabb 3
abcaabcaccb 1
babccaccbbcaaabbcaaa 2
b 1
bcbcabbbbba 2
bbbcaccbcbcababaccc 3
bcbabcaa 1
accabccaacbbc 2
bcbbacacabcbabccbbcc 3
bbbabbbcaacaaccaa 2
cacacaccb 1
b 3
ccaabccacabaacaac 3
cbbcaccbacacbcaccbac 3
cbabcacc 2
cccccababcac 2
aabbc 2
bbbbaaaccbbbbbbbb 2
bacaaabbccaaca 3
abbcbbababca 1
bacacabbbcba 3
baaaaccccabbccababb 1
babbc 3
b 1
bcbab 2
cccbaaacacb 3
cababbabbbccbbacaa 1
ccbccca 1
baccabba 2
ccaacabcacaabcaabc 2
bbccbbcabbcccabbcaa 2
accabcacacbcabbaaaba 3
aacbaaaaa 1
abab 2
bcbcaaabcbbcaaccbb 2
baacaacacc 1
acbcbc 3
bbaabbccccaabc 2
bcccaacab 3
aacbcacbcbabacbca 3
aa 3
cbcaaaccccabaaccbc 2
acaaacacaccccaacbc 1
ccbacbbccbbc 3
cacbbc 2
bacbccc 2
babccbaacabbcbba 3
cb 3
cccbab 2
acbccccabaacacac 3
bbcbcaababbc 1
cbbbcbabcbbbbcbccba 3
bac 3
bbacabbcbbb 1
aabaacbaacb 1
bba 1
bbbab 3
cbacbbabcbcc 2
bbacacbcabca 1
aaabacaccbcbaccbbbc 2
abbb 3
bcabccaaaba 2
bcba 2
bcabcccccacaacbccb 3
ccacaaaacaacc 1
cababcbbabacccc 2
cabbccacacac 2
babccccb 3
cbbcbaacbba 3
cbbbbacacbccc 3
aaabb 2
cb 3
ba 2
bbbbcabbaba 2
cacbbbbc 2
abcc 1
bbbacab 1
cbaaaabbcacb 2
bcaaababccbbcabcbc 1
cbabcabbaabbccacbab 3
aaabc 2
aac 3
bbacaacc 1
abbcccbacababcbb 2
cbb 1
ccaccbcbbccbcbaa 2
baabccacacbccbccc 3
abca 3
cbcabac 3
abb 3
aabcaccbbcbababacb 2
bcbcbbacbcab 3
cccbbbc 3
aaacbcaabcccabbac 2
aabbbbaababacccc 3
abcccbbaaacb 2
babbbbbbbcc 3
bcaabccabbacbbcaa 2
ccaccaaccbabaaaabccb 2
cbb 2
abaabbcbacacaba 1
bcbcbbbcaabbacbb 1
bb 1
cabaca 1
caabcbaca 2
bbbcbbbcaabbcca 3
cccbbabcbbaabb 2
caabcaaa 3
b 3
caba 1
aabbbcbaa 1
abaccbccb 3
abacbcabccabca 3
bb 3
cbaa 2
bbb 2
baabbcabbcccbaacaca 2
bcccccaccab 3
abacaaccbcbcc 1
bb 1
abbcabcbaccbbbaccaac 1
cccccacabab 3
bcaaac 3
aacc 3
aacaaabbbacabc 2
caccabb 3
bbbcbacbacbcbabb 2
caaaacbbccbccaabcb 2
abaccbbacbcab 1
ccbcbbc 3
bcbaccbbcaabbcacbbc 3
babbaababaacaaaacbbc 3
babcbbaccacaccbbc 3
cabaababcaaacabaa 3
ccbcaabb 1
caabb 2
aaccbaba 3
bcccc 2
cabcabccbbcacaaacbab 3
aacacacb 3
bbccbcbbaca 3
aaacacbacccaacbaab 2
bcaabbbcccbaaca 2
aaacacbc 2
abaababacb 1
babbcabc 2
aca 1
a 1
bbcababcaacabab 1
abbaaaabbcbb 1
abbccac 3
abaaacaaab 3
abbacabccccbbcbaaabb 2
aabcababbacbca 3
a 3
aaaaba 2
bcbab 2
bbcbbccb 3
ca 1
bbcbbacbbbabbbaabc 3
ccccacc 1
cccbbabcaaabbac 2
aac 1
ccaca 3
caccbabcaab 1
ab 2
baabccbbcca 1
cbbbb 3
aaa 1
c 1
b 1
bbacaccaccacbbcaa 2
cabcbacabaa 1
acaabbccacacaacab 2
caabacb 3
bccaabacac 2
bbabcbab 1
cabcabbacacbaccca 2
a 1
aaabcc 3
abababcacbaac 2
cb 2
abbcccccbaaaccacbbab 1
aaacaabbbcbacbbbabbc 2
b 1
cacaaaacbcabbcbcc 1
aaaaabacab 1
abcaacbcccbbbabcbcc 2
cacbcbbcabaabaac 2
cacacacc 3
cccbbbbccaaaabbbcb 3
acccaa 1
abbbccbbbb 3
aaacbbcabacbcaabccbb 1
cabbbabccacbabbc 1
ccabbcbacaccbaa 2
acacbcabcbaabbb 3
bcaca 1
abcbcccbcccbcbcbc 1
abaacaaaabbabbbbbabc 2
ccaaaaabcc 3
ab 2
a 1
acbaabbca 2
cbabaacbccb 3
ccbcaccabcabbbcbba 1
acbb 3
bcacacbbcaaaabc 2
bbbaccabbcbabcbcbbaa 1
acbbccac 1
bbbccbbaccbaac 3
bbbccaab 1
caabbbccac 2
ccccabcbabaabaa 2
ccac 1
c 3
bcbabaab 1
ccbbbb 2
cabc 1
acccbbaabbababbba 1
baa 1
caaaa 3
ccbbbb 2
aa 1
ababcabcacabab 3
baabbaababbaccababca 2
accbabbc 1
bcaabaccbcccbc 3
aabacbccab 3
abbcacbacacabc 1
bbbbabb 1
abbbcb 1
cbcaabcbaaabcccabac 2
abbabababccbcbcca 2
bcbbcbacbcbb 3
bccbabccb 2
acababca 3
accbcbbbabc 2
cbbac 3
bbbbbcbbccbbcbccc 3
caacaa 3
cb 1
acbbbabbbbca 2
a 2
aacbbabbabccccc 1
cc 2
abbcacaabababcca 1
ac 1
cab 3
cabcaaaacc 2
c 2
c 3
bbaaaabcaabbab 1
bababaaaa 3
a 2
cbcbacaa 2
aabbbbbbccba 3
acbabbabbcccaacababc 3
acacbacc 1
a 1
cabccbcaacb 3
ccabccaabcacaabcaccb 1
a 3
ccbbbacc 1
ccbb 1
bcbccab 3
c 1
cbbcccbbbcacccaac 3
bbbaccb 3
cbabbcb 2
bcbcbbcbcacccccabba 3
cbcbabbacabbabccacba 1
bbcabbcccabaabaaacaa 1
abaababbacbcbbbacabc 2
bccbcbccabbabc 3
aaac 3
abcaaa 3
bbcca 2
caacbbacacc 3
ccabbbacbc 3
aaacbcbccacbbcabac 3
ca 3
accccababcb 2
cacacbbcbbbaabcbccb 2
abbab 3
acccbabbaaabbbca 1
ccaabbbcbbbb 1
acb 3
bcacbbb 1
bbccca 2
cbcbbbabcccbaabb 3
bc 1
bcabca 1
aacacbbcccbacabccb 3
cbbb 1
cbacbaaaacbacbaabbb 1
bcaaacbbaaccbbbcabc 3
bcbbbcac 3
a 1
cb 1
ababaccacc 3
c 1
accbaac 2
ccbaacacccbab 2
ccaaaacb 1
baaacbcbbcccccacaa 2
bbcababb 2
bcbcbbcbacaabbb 1
bccacb 3
accbbcbaaaabaccccca 3
bcacaaba 1
bccababacbab 3
cbccccccbcb 1
bacbccac 2
aabbbbb 3
bbacababbacbbbbc 1
acbcbcccb 3
bacbbccbabbb 2
b 2
cbcaacccaacacbbcbbba 2
bc 3
caacbbbbcbaba 3
aa 3
acb 2
bcbccccbcbacbbcccca 2
babcaaaaccb 2
aa 3
acacaaabcbbcacbbcabc 1
cbbccabacba 1
cababcbababcaabc 3
accbabbccbabbc 2
abaabbbacbcbcacbbccc 3
cccccaccbccbabcacac 1
caabbac 1
bbccbcccabbcbbcc 3
aaaabcbbcccaabb 1
caccca 1
accbbacbbcba 1
bbbbbaacacccabcccac 3
bccbca 1
cabacaaaabcaccb 2
bbbabaacbcbaaccac 3
caccab 3
abcabccaacabbacca 2
bbbbcaacc 2
bb 1
aabc 1
babcaa 3
bcbaccbbccabcccbca 1
abaccaabacca 2
abcccbbbbaa 3
ccaaabcaaacaabcb 1
cb 1
ac 1
ccac 3
acacbbca 2
aabbbbcb 2
bcbbccccbcccaabac 2
bac 2
acbcaacbaabbcbbbccb 3
acabcaaac 3
cbbc 1
cabaacbbabccbccab 3
ccaca 1
aaaabba 1
cac 3
acabcccacac 2
caacb 3
aaabcbaacbbc 2
aaaac 2
aacbbabaccaaabaabca 3
cbbaaaaabaababba 3
aacaaabacbaacbccb 2
acbaaccacbbcabbb 2
bbbbcabcbbbbb 2
ccbcbcbbabaccaccbcbc 1
ba 3
baaabc 2
bbbbb 2
bbcb 3
acccabcbcbaabcabbc 2
a 1
cbaccbccbaa 1
aabcbaacaccc 3
cbaabcbcbc 2
cccca 2
ab 2
ccbcc 3
aacbccaccbabaccc 2
caaabaa 1
bbcbaaca 2
acacabaabbcaabaacb 1
abccaacaaacaacccca 2
ac 3
baababcaacbcbbabcc 1
abcabbbaaaaaabaabbb 2
bbbbbcaca 2
a 1
bbabbabbbcbbbcacab 1
cccaaca 3
cbaabcc 2
caabccbbcbbcabacbabc 2
cbbabaabaccbccacb 3
ababccbabbabaaccbcc 1
aacbaabcbccccbaaab 1
aabc 1
cbbaacbabacbb 2
acccc 1
acbaaaccaccbbbbcab 2
bbbbac 1
abcccac 2
caa 2
ccc 1
bbbac 2
acabccbbabcbac 1
ccabaaa 2
cbacabaab 1
aabba 1
bcabacab 2
aabbccbcbcabbcbcbc 3
baaaaacbbcbc 1
cacbaabaaa 2
aacababcacbaccacbaac 1
bbabcbbbccccbbabaa 2
aaca 1
baab 3
aaaababbb 1
aca 1
abcbabaaabbcbbbcac 3
bccccbbcccbaacabcabc 3
aabcbbbca 2
aaccaac 2
bbbbc 1
abbcccbaaacacaacab 3
aacaaccc 1
bbbc 2
aabaccbcaabbbcaabab 2
bcc 1
bbcabccccbabbccbaaba 1
abc 1
aba 3
baccaaaaaabcabcb 3
aabcbcbabbaaaba 1
accab 3
abacacbacaabcacc 3
cabcbbcaaba 3
aa 2
aaca 3
abababbbbaacaccb 2
abbcbccbaabccac 3
bb 1
bbcbabcacaacc 1
abaaacbcacbbabbc 1
aacbaacbbcaabcabab 1
bcacaa 1
cbccbbbbbaccbbcbba 3
acaaaabbab 3
acccbaa 1
cbbabba 3
cbcbbabacccbaacbcbcc 3
bbbabbbaacccbbccbbc 1
abbbaabcacb 1
aaabababb 2
bb 1
ababbcccca 2
ababaabbccaaccac 1
ccabbcbbb 3
a 2
c 1
ccbccacaabcac 1
acccacabcc 3
bcb 2
acaaaaacc 1
abcacbcbccbcbbacbaaa 3
abbabcabccbbcccb 2
cccaabb 1
caa 3
acccabcbabcbbb 3
acaccacabcb 2
acccbcbbabacbacac 2
bcaacbbacabac 1
aaccb 2
acabcaabcaabba 3
bbabcac 3
acabbabbacaa 3
abc 1
ccaabacaaacbbab 3
bcbbcbaaacccaacac 1
acb 1
ccccaccac 2
abbacbcabcbaccbb 3
abccbabbacccabcabbcb 3
bbbbabbcbaba 2
baacabba 2
ccacbcaacacabbabab 2
babacbab 1
acbaaabaa 2
bbb 3
abababbbbacaccbbc 3
aba 1
b 3
cbcc 2
abacabaacbaaa 1
acabccbcb 3
bbbbcacacccabcba 3
acc 2
cbcaac 3
cacbaa 3
bcbabbbcabacc 3
c 3
bbcccbccacaccc 2
aababbbbb 3
aaabaaaacbaacccbaaac 3
cabbc 2
acccaaca 2
bbabababcbabbcccb 2
abbacacccbbc 3
accaccbbcbabbbc 1
acbaacbaaac 1
bbbbc 1
bbcbcbabbabbabcbbc 2
ccacbcaa 1
aaaaabcaaaaaa 3
acacccc 1
ccbacac 1
cacbbbaacabbaaaccbbb 2
ca 3
cbcccb 3
b 1
bbbbbc 3
bccbbbbbacaaaab 2
ac 2
cbbbbbacbacbbbcb 3
bc 3
abbbc 3
aaaaaaba 2
bcccbccc 2
bbcca 3
cbcbbbabbbcbaaabaaba 1
c 1
cbbabb 1
bbabcaabcccbabbccc 2
accbbbcacbabbb 2
bbcaccabcaacabaab 2
a 1
aabbabaabbcacbbbcab 1
bcbccbacbabbabac 2
cab 1
cccaabccaacbbacbacab 1
acacaccccaa 2
c 2
bacbcbbccb 2
cbcbbbaaabaacccabca 3
accc 2
caabccbaaacabba 2
babaccbcaabc 1
abaaaaaccaaccacc 3
aaccaaabc 2
aabb 2
caaabcbbbaac 3
cccabacabcccaccbcb 1
aacacccbcaabaaaaacc 2
caababaacaaabccccaab 2
aca 3
ababcbbacabb 3
ab 2
cbcaca 1
accaacbcacb 2
ccccbacabba 3
cccccaababacbbacb 3
abaacccbacbccbc 2
cab 1
aaccbbbbaca 1
baa 2
ccc 2
a 3
baab 2
bb 2
cbacbbbbbaccbbbccc 1
bacccbaccabcac 1
bac 3
babbacacabcca 2
bbacccbaababacabaac 3
bccbcba 1
ccbb 2
bbbacbaabcb 3
bbaaaabcbbbab 2
ccabbb 1
bccababcbcabaaaaaaac 1
ccbacbacaaa 3
aababcbbacbcacabc 3
bcaacbbabbca 1
cabbaabaacbaabc 1
aacbbbb 3
baabbbba 3
ccb 1
cbbbbabbccbba 1
aabbbcbcacaca 3
bbbabcbbbac 3
baaaaabbab 2
aaacbaaaaaabccbbb 1
ccb 3
c 2
cbcccbacbaabcbacbaaa 2
baabacbcc 2
baaaa 2
caccacabbbaaabac 2
acaaaaabcabbba 3
aaaaba 1
bbbbcbaacb 3
acccaaaacbb 1
bbcacabbbaab 3
bbababcbccccbbc 1
aacbcabaa 1
accabcacabbc 1
ccaacabbbbbbbcabbbc 2
cccbbcabc 3
acbbcccbc 3
cbbcababbaabb 2
acacccabbbccacc 1
bbbcaaabbcbbca 1
ccaacabbba 1
baaa 1
cbbacaaabbbba 3
aacaaabb 2
ccabcacababbcccb 3
cabbabbaccbbccababcc 1
bccccccacbcbccbc 2
aabcccbab 3
aacbcbacbcccbbaca 1
abaaccbcba 3
ccacaca 2
caabaccaccbacabbabc 2
cbbbabacbaaba 1
c 1
babacbbcbcaacbcabc 1
aaaabbab 3
abb 3
aac 2
bcccccbbcabbbaacbbca 1
ccbacca 3
caaacc 2
baaccab 2
cbacabcc 3
cacaabbaab 3
cbcbbbcabbaaabb 1
bbaabaca 3
bca 2
acbccbccaacbbcba 3
bcbbbc 3
caabcacb 1
aabaaabcbbc 2
bbbcbac 2
aacccaaacbbcabcbaa 2
bacbabb 1
aabbbbcbcaac 3
cbbcabaabcbbabbbbb 2
b 1
bb 2
cbba 1
cac 3
cababcabcbbaccbbac 2
ccbbababcbcaccacc 1
acabbbcccbb 2
bbbbabcbbbcc 3
cccbcccbbaaacb 3
baaaaabccabcbcbc 2
bbaacbbcabccabbac 2
cacb 3
abbccbabbc 1
babaaaccbaaabc 1
bc 3
acbabbbbaabccbcab 2
accac 3
acbcaacacccabcabcca 1
abbcbbbb 2
acbabaabbbbcbccbaac 2
abaabcbacbcac 2
aabacbaabbaabcccb 2
acaacccbbbacaabaccbc 2
c 3
abcbcbcabbcaaa 2
caccbbbcacac 2
caccab 2
abaacbabbb 3
bcbcabbbaabcaab 2
bacaaac 3
abcaccacbc 1
cabbcaaacbbcbcbb 2
bbaac 3
ccabaccbbbbaca 3
babbaccacc 3
bbc 3
acaabcbbacb 2
bcacbbccbbaaacbbca 2
bccca 3
bcbbbbcbcabbcccaccbb 2
aaacacaabbcc 1
cbabab 2
ccacaaababbc 2
accccccbbcabab 2
ccbccbaacbbcbcb 1
acaabacacabca 2
aaaccabaaa 1
abaccbaababbacb 2
a 2
acabcc 1
abacbbababcbcaab 1
b 2
abaccbaaaabbbbabcbc 1
bbbcbabaacabb 1
c 3
acababaaccb 2
caacacabbb 3
accbaacaab 3
aaaaca 3
cabbbaabbacc 3
acabb 2
abcc 1
abb 2
aaaabaaab 1
ccab 2
acbcbaaccab 2
aabc 3
bacccabbac 3
cccccca 1
cbbabca 2
ac 3
baa 1
ababacabaa 1
accacaabcaabaccbbaa 3
bbccacbbabcaaaa 2
bcbaaaabcbaabbabab 2
ac 3
aabcbbcbcbcbbcabbac 2
aaabcbbaaacb 1
bcbccbbbbbbbb 2
accbcbab 2
cb 3
cbbacbcaaabcacbc 1
abccbabbcaaa 3
bcbc 3
cbbcaabbc 2
acccacccbcb 3
abbabcbbbcc 2
bb 2
aacbbb 2
acccabccbbbcaabca 2
bbb 2
bcbabbcaaccab 3
ccbb 2
aababcccc 1
a 2
abacbacbccaaccb 3
cbbcaabbaccacaab 3
bcacaaacacabc 3
aabaabbbb 2
bbaac 3
abcabca 2
bbaabaabb 2
bcbbacaccbacaca 3
bbaaa 2
abcaacbacccabbcccaaa 2
cacbacccbaaaaacb 1
bcac 3
bccabbbccbcaaaccacbb 3
cbca 2
aaaacaababbccab 3
accbbcc 1
aabcabccc 2
baabcaccbbbaccba 3
abbbcabcbaacccbacbb 2
c 2
bbaaba 3
bccccccabcbaca 1
cabbcbbcbb 2
ba 2
cccccbacccabbbcac 3
acacccc 2
acacacb 3
bcaabcb 1
cacbccbacc 3
cbcaababbabbcbba 1
cbaaccbbb 3
baaccacccbcacbaa 2
abc 2
cbacaabbaccabbbbcb 2
caaabacb 1
aaacacccccc 1
a 1
bcbcaabaacaabbcbac 1
caacbbbab 3
aacabacbabbbc 1
aaabbcaab 3
cacbbcbababbacaaccba 2
abcacbbaacacbbbbb 2
b 2
bcbcbccbc 3
babaabc 1
bbbcc 1
acbbbabaacbbacaaca 3
cbbcbcaabbb 3
caccbbbbccac 3
bcc 1
bcacaac 3
cccbaabaacacbaab 2
a 1
accabacabbcbaababcb 1
acaabacbb 1
cbabbaaccbcacbaa 2
a 3
ca 3
acbcbabba 3
acccacbcabbb 3
baabcacaacbaab 2
aaaaaabbabcbcc 3
bacabbbacccaaacbccb 3
acacbcbacaccabcacb 1
b 1
abcbbaaabcabcccbc 1
cbbbbaacbccabbccc 2
abbacc 1
bacbabbabbcbbccaabb 3
cabbabbccc 2
accbbbab 1
cabbc 1
cbcbabacccabb 1
accbbcbabaca 2
acabbbbccaacbabbbbc 2
cbabcaaaacacabbc 2
ccaabaacbacbcababaca 2
aac 3
bbcaaabccbcbccacaaa 2
cbcbacccbbbcbbc 3
aaacabcaccbcbbc 1
bacbcacbcbcbcabaabc 3
ccaccaacacbbccabcaba 1
cbbbcabbbaabcbccaa 2
cbcaca 2
bacacbaabccaacabcca 3
aaa 2
aaaabacbba 1
abbbbbcb 1
abacaabaa 2
bcaa 2
abacabbaccabb 1
babaa 2
ccbbbccaccaaacccb 2
c 3
cbbbabcbbcaaabcac 1
ababcbcbcbbcc 2
bacccaacccabccaacab 1
caababbcbbbcbccc 1
baacbbabb 2
cacbcaabbababbcaacba 3
bc 1
bbb 2
bacabacccaabcbbb 1
acaccccabcccac 3
bacbbbcab 2
ccbcaacacabcac 2
aabab 2
bbccbbccabacbcabcbab 3
abcaabbcaccbacaa 2
b 2
baabbaacbba 1
caabcaacaaabbbababaa 2
aacbacbcbcacbbac 3
aaacbbaaa 3
accabbaaaaacbabaa 3
ccccabaaacccbbaaaa 2
aacababaccbaccaa 2
cbcacbcbcbab 1
ccbabbbacacccbbbacba 3
cccbbbacbabb 3
cbacbaabcb 1
bcacaabbcbca 2
bccacbaccbaba 2
bcacaccbb 2
bccccaacbaaabccbb 2
abcbab 2
abbaacbbbacaabbbabaa 1
cbbbbbcb 2
abaca 1
aacbbccbbcbcacccaa 2
ac 1
abcacbabb 2
abcacabccc 1
bcabbaacccc 1
ccbccaaaca 1
bbcbbbabacbba 3
bcaaac 3
caaa 1
aaccbcbbbababbb 1
babcccccba 2
caa 3
aaaab 3
aababcbabaccacaba 3
bcabaabcacccccaaa 2
ccacaccbaacabac 1
abbbcccccbabac 3
cabbaccbab 3
aacbacbbcaccbcacacac 1
acacbbac 1
acaa 1
ababaabac 3
bacbbacbbbbcbbbca 1
bccbabaccacab 1
cacccaacbcbab 1
abbcbbbaab 3
abccbcaabcab 3
cbcaabbbacccccbcaab 1
aacbaccc 1
bbbbcccacbcab 1
cbb 2
ccbccccbccbcbb 3
abababbbcabaab 3
cbacaccccbcaaccbc 1
baccbcbbabcccacb 3
cabb 3
ccbcbacaca 2
caabbaaac 2
baacbacbcaaaccacccbc 3
baabbaabacaaccccbca 3
babbabccaa 2
ccababaaccccbcbcbb 2
bccbbbcca 1
aacbbbcbcaabacb 3
aacbbcccbbc 2
aaacccbacccbbccbbab 3
ccabbccaccbabbac 1
bcabacbbcbacac 2
ccabacbabbb 3
acababbaaacaabbcbabb 3
cbbbccccaabacbcaaaca 3
cbaabaabb 2
bbacabcbcccaabb 3
caccb 1
ccbab 3
abbaccaaaccbbaaab 2
cababcb 1
cbacbaaaccbbacaba 1
cabbac 2
acccbabccc 1
cabbacbccaaabaabbc 2
cabcaacbccabaacbccbc 3
aababc 1
ccbcabbccbccbccc 2
cbcbaacbcaab 1
bacbababacbbabbbcbb 2
cc 3
bbbbacacbbcccbcac 3
cbbaba 3
acb 1
caac 1
cc 3
aaccbbbbaababb 3
aacb 1
a 1
b 1
ba 1
bacbaacc 2
cbaaa 2
caabac 1
bbbba 1
bccacbcaaccbaabcb 3
cbbabbbbcca 1
abbbacaa 2
caaac 1
aabcccbcccb 2
bcabbbabcbabbccb 3
bacaaba 1
bccababbcbcccb 2
ccbbb 1
aaacbcbacb 1
accacbc 1
accbcaacccbba 3
abcbbaaa 3
cc 1
ccbabbb 2
cbcccabaaaacc 3
aabaca 3
bbbacbbaabccba 3
accbbbbabbaaabca 3
ccccabbbc 2
bcccbbbccccabaac 2
cab 2
b 3
abcacbaabbaaca 1
baacbccabaacabbcccca 1
cabcc 1
acaabcc 2
baabbaabbbabaaa 2
bacbbbaabccba 3
bcaca 1
a 2
bcbc 2
cb 2
aac 3
bcbbacc 1
caabaaacbbbcb 3
cabaaaacbccaac 2
accc 1
cabaaacaccca 3
baacabacbabaa 2
bbacababccaaba 3
acbbacca 1
cbbcaaabccbbbcbc 3
aacabbcccaa 2
ccabbcbbcbacb 3
bbaccabb 3
cccbcbbabbaabaaa 2
b 1
bbaacbbaa 2
caabccbccbbcbca 3
ab 2
bbbabbbcab 2
bbbacbbcccbc 3
bacccacbcbc 3
cacccaacaaaaba 1
bbbbcbbbabbabaa 3
bcbabc 2
aacbcaababbcbbaaacac 2
bbbbabaabaacccacabbc 1
bababcabcabcaccc 1
bababccbcaabaabcbcb 3
cab 1
cbcaabaacccacc 2
ac 2
babacab 3
baaabbbbbaaabac 3
ccbbbbbaa 2
acbcababacaca 2
bcccbcccc 1
acaa 1
bbaacaabcccbaab 2
ccbcabccaaba 1
bbababb 3
bcbbccbbcbbbbbcabacc 1
caaabbccab 1
bcccbcccac 1
bbba 3
abaababbba 3
bbabbacccaaccac 1
aacabacccb 3
accbaabcbbbaa 2
c 2
cbccabbcacccbc 2
bccbbabbabcbb 2
bab 2
aacbbabbcbabcbbca 3
bcaaacbbaacaacabcbba 2
acbbca 2
cbcccbaaaaacca 1
cacabcaabbcbaacbac 1
bacb 1
c 2
bbccababbaabbcca 1
aaa 1
cccbccbaaabaacbcccc 2
abcaabbcaccccaba 2
bcc 3
bc 2
cbcaba 1
aaaaaaa 2
acccaaabb 2
aabcab 1
cbcacababbcbacaa 2
acabaabcbacbc 3
a 1
aaac 2
ccaaccbaabcaccbcbb 3
accbacacaacbbaab 3
cbbabcabc 1
bcccbbaacaabb 2
ccaabbaacacbcbcbcca 2
b 3
cccab 1
cbababacaa 2
babbc 1
bacaccbccaabc 2
aab 1
bacbccbacbbcccbc 1
bbb 2
ba 1
bcbababbaacccabaacba 2
acabababccbcacabac 3
abaacaaacabaccccbb 1
accaaacbbabbacbcb 1
cbbccabaabacc 1
abcbcabbcbcbcaaacb 3
accbaaabccccc 3
ccaacaccaac 1
acabcac 3
accccababbaaacbbccab 3
caccaaabcbcbccbccacc 2
bcabcbabcbca 2
bcbbaaabcbccb 3
aababcbcbbabb 3
bbbaaacaacac 3
cbacaacbcaaacb 1
ccabaaaa 1
bba 3
bcbabcbbaab 2
caabbbaaccabaacabbcb 1
ccbcabcacaabbabbbab 2
acccabacbcbbcbaca 3
bbccbbcccbaaacbc 2
aabaaccbbcbbaccbabcc 1
abbbbbaacacca 1
bbbccbbaaaabc 3
accaababcbbbcca 3
ccabcbccb 2
acccbcccb 3
ccabcabcc 2
bcccbabcbcacbabcbbba 2
ca 2
abbbbabacbccac 3
accabca 1
ccacca 1
caa 1
bbcabcabcbbcbb 2
cababbb 3
cbabccbcbba 2
bbcaccabb 1
bcabccbbbaabccacc 3
acbc 3
ababcc 2
abccbbb 2
aababbcbbca 3
acbcbbcbaaabc 2
cacacbaaaabaaccacb 1
cbcabbb 1
abcb 3
caab 1
cccaaccbacacabcbc 3
acaa 2
babcbbbcbcbcabcc 1
cbbabcabcaba 3
acacbccaabbaacccbaac 1
aabcbaccca 2
aaababbaacacaaab 2
cbcbbaabbac 1
bcb 1
aacbcbcbbb 2
acc 2
a 3
cca 2
bbaca 3
bacccaacbabbacc 2
bbbb 1
bcbbcabbba 3
abbbbcaacacca 3
bbbcac 1
cbaba 1
accb 1
aaacabcabaaacccab 2
babccacccbbbcca 3
abbaaccbbcccacbcabba 3
acbcb 2
bbacaccccaab 3
abbacabbbb 3
cb 3
cbbcaaba 1
ccaacabbba 3
ccaacbaacac 3
bc 2
babbbccabbaa 2
acbbaccabacbcb 2
cccabbaaaccbccca 2
accababcaaaabcc 3
bcbbcccabaab 3
ccac 2
bbbcaaa 3
a 2
cccaacbbbbaaca 3
aabc 2
babbc 3
baaaacbab 3
bcbaac 3
bccca 1
baabbccacbcac 1
bcbc 2
aabababacb 1
babac 1
bbbcccbaabcbcbbcb 1
abaaaccac 3
aabbbacabcccabacacba 1
ccbc 1
bbacbab 2
abaaaabaccccbb 3
caabcbcabbaa 1
abcbbacaabababcabcb 1
b 3
abbabccc 2
bc 3
baab 2
bbbbbbaaa 2
ccccabacacbcccbc 2
caaa 2
caacacacabcc 3
bbcabba 2
c 1
ac 2
baabbbbcbaacbabaac 1
aabbcbaccabacabcbbcb 3
ab 2
cccaccbbc 1
abcabcabcb 2
cacbbcbcbcbaaac 2
bac 1
abcaccacaaababab 1
aaacbbabaaa 1
cababbaaccabcacc 3
bababccaabba 2
abbccbbc 2
abbcacaaacaac 1
ccacacaccab 1
ccbaccaac 1
abbbb 2
bcbcaabcaacc 3
abbcc 2
abb 3
cabbacbbc 1
bbabbcacaaaccc 3
ca 3
c 2
cbbbcbcbcbbcaccbc 3
ccbbbbbcb 2
baabcaa 1
ca 3
bbcaabccaacaababb 2
a 2
bca 1
abcc 1
ccaaccbccbbbaab 1
bc 3
accbabcbabaaabcbba 3
ba 3
c 2
bcaaabbcbacaacccccbb 3
bbcbbcca 2
babaacc 1
babcccaaabcccbcbcaca 2
ba 1
abacacaabcbccaccb 3
a 1
cccbccbbaacbcbcbbcab 3
caaabcacbbca 3
bb 1
aab 2
aabccacbbabcbcabba 2
bbcaabacabcbb 3
aaabbabbcaa 2
bcababaab 2
ccbccbbbacbaaaacbcac 1
bccbcccacabcabba 1
bccbaab 3
bbbaacaacaccababaca 1
bcbaacccc 3
bbabcbcbbbcaacbc 2
cbaabbacabbcbcaca 1
abbaabbbaaaab 1
baaaacbbacabbbaaaa 1
acaaabcaaabcbcacacaa 3
bacacaabcbbbbaaacb 3
bcccca 1
ab 1
bbbcccccacb 2
accacbbcbcabca 1
baabacabacacacba 2
abcbcbaabcac 2
cbcc 3
cc 2
ccccccbcba 3
acbcabacaaba 1
bbba 2
ccabaabbacca 2
aa 2
bbbcacaccabcccbac 2
acccca 3
cacccbcabbcbaaccac 1
aaacbaacccacbacbcbc 2
caacccaaac 3
a 3
acc 1
a 3
b 2
acccbcabcacaa 3
bbcacbbaaabbbacaabb 1
baaaacbcc 3
bcb 1
abcabbcbaccca 1
bbbaaccb 3
ccbccccaabbcbb 1
ccbbcbcbaabb 3
bcccbbb 2
bbabbccccbcbaccb 3
cabbbabcbbababaaccb 1
bacaaabacabbcc 3
a 1
baabac 3
ababba 2
abbccccaabc 3
bcacccaababac 3
cbbacbbccbbcaaaabccb 2
aacabaaaabaabca 1
abbcaabbbcca 1
a 2
ca 3
cbcabcaacbaabaccbccb 3
acabacabaaccbbbabcc 2
cccaccbcab 1
cccccaccbaaa 2
bab 1
bb 3
bcbabbbcaabcacb 3
cbbbcacbcaccbabbaba 2
abccbabc 2
bccbcccaccbacca 1
bacb 3
cbcaaabbbbcabaaacbab 2
acbcaabacbc 2
bababccaa 1
cacacabbaababcaac 2
aac 3
aacbcaabccaaaabab 2
cc 2
cbbbac 3
abbacbaaac 3
abbbccbcb 2
cbbaacaabb 1
bcba 2
caccaabcaabbbc 2
abccaaabbacaccaba 1
caaaaaab 3
bbcbbbbbccccbcbbab 1
bbaaaacbaac 2
acbabbabcbbabccb 3
caababcabbcacacaaccc 1
aca 2
aaaabacbcaabaabbabca 2
bbaababbbaaccaabbaac 1
abaababbbaa 2
cacabccbacabcaabccba 3
acbabbbabcbbba 3
caaabaaccabcaba 3
aababacbbbabbbaba 3
cbcabcacaaaaaabaaa 2
cc 2
cabaaacbacb 2
caaccbacbbc 1
cabcacb 1
acbcbabb 1
cccbacca 2
aaccbcbbac 3
c 2
acbabbbbca 2
aaaccacbbacbacbacaa 3
bacbaacacb 1
acccccababcab 1
ccbcabcbca 1
cbaccccbacbbaab 2
aab 1
cccbbabccbbccabac 2
cbbaabaabbabcabcabb 1
acccbcac 3
cccbabbcb 2
ba 3
aabbcbcabaacccabbbac 2
b 2
ccacabac 1
bcbccca 2
bbccbaaaabaacb 3
ccabbbcbbcbaaccabc 1
bbccaaabbaaca 3
bbbbbcabcbbcbc 1
cccbb 3
abbccbcbcbbb 2
bcacacbcbabccabacaab 2
cabaabc 1
bcbbcbbab 1
abbccbacbac 3
abcabccbcbcabcbcccca 3
aa 2
cccbaabcca 3
bacabcbabaccbcabcb 1
accaaaaccbb 2
cbcacbccbcbc 1
bcabcaababaccc 3
a 3
acc 1
acaaaabaaa 2
caacbaacab 1
bcbcabcbacca 1
baaacbb 2
cababcacbbcacaabca 1
accabacbcbbcc 1
cacccabbbcccaba 3
acabbbbbbaaabc 1
cbccccababaaacccabca 1
babbccb 3
bbbcc 1
ca 2
ccbcbacaaaaaccac 2
abaabaaccccbaa 1
acacbcacbabcaaba 2
bacbacbacccc 3
bababbccbbcc 3
bbbbbbaaaacb 3
abcc 2
ccbcbbacbc 3
cbbbbbabbbabbcbbbbb 3
baacabaaab 2
ccba 1
ba 2
acbbab 3
caabacbccccaa 1
abbbbcba 2
acbcbcaac 1
accaba 1
baccaacbacaa 3
aacbcaaccc 1
bcbababababcacbb 2
babbccacba 1
cccbbcabbaac 3
ccabc 3
cccb 3
bccaabba 1
abbcaaabccccac 1
bbccbbcbacb 1
bcbaaacbabacacbaa 2
aab 3
abbababbcbac 3
cbbccb 2
bcbbccbccac 2
cccb 2
cccabbccabbac 2
abcc 1
ca 2
acaacabbcaba 1
abbbcbccaccac 2
bcacacaacabaacc 3
ababb 3
caa 3
bc 3
acbcaaaaacbacbbaaba 2
acbcbccab 2
aaccbaabab 1
acbacbacbcbaaa 1
cababaaabaabcbbbcaca 3
bbcbcacacc 1
aac 3
accac 3
cbabbbcac 1
cacbbaaaacaa 2
acacacabcbaacaca 2
ccaaaabcaccccbcbbacc 1
aaabbabbb 3
cabbabccaacaabacaacc 2
bbacaccbcaacbb 1
bcccbabcbbaca 1
bbabbbabbcaaacbccc 1
abacbcbba 1
b 3
bcaabcb 1
aaccccbbbbbcccc 2
bccababaaabacccccc 2
baacbbabac 3
abbbcac 2
ab 3
abcb 1
caaaacaabbbccaa 2
bbaacbbbbac 2
abccababbab 3
caabaca 1
bbc 2
bbcbbcbcbacaccb 1
abbcc 1
acbbbcbccac 3
abbcacbbc 3
ccaacabbbbcc 1
caababba 2
acbc 2
aacacacbaabb 2
baacaacaaaa 1
ccca 1
aca 3
ccb 1
aacbcccccbccaacbabcb 2
ababcbaaaacac 3
abbbaacc 2
c 1
baaacaabaccbcaca 1
cacccccaccbbababa 2
cababcbbcabacab 1
bccabca 2
babbcabcbcabbcbbbb 2
aacccbabaaabcbcccbb 3
cbbbacacbbbbbcba 3
cbbcabc 1
bbabc 3
baccaaac 3
cabcabaca 1
acbbac 3
aabaabbbcbcacccb 1
cccccbccaabacca 2
acacbccbbabacbbaacab 3
aabbcb 3
c 3
ccbcc 3
bbcbbc 1
aaacaccbabab 3
cbaaacccacbbbac 1
bcabbabcb 3
babac 3
bcababbbcbb 1
ccacabccababc 3
babbabc 3
bbcbabaccabcbaaaaa 1
bcbabcbcacaaca 3
baccabcbcbaacbbb 1
cbbcaaabccbbbccbbccc 3
cbcacbb 3
a 3
ababcaaacbaaacbccaa 1
bcc 2
cacabc 1
bbbabccaac 1
bacbbba 3
cbbbcbbbcaa 2
ccbbccaaaaabcacccaa 2
cbbaabbbcbcba 1
ccaccccc 3
aaaacbac 3
baaaaabaacb 2
bcabab 3
cbb 3
bbbbbbcbbbbbccaaccca 2
cbbcaccbcabcb 2
cccbaaaccb 2
acbc 2
ccaaacccb 2
caaaabbbaaba 1
ccbacabbabcacbccabac 2
aaababbcac 1
aaccb 2
b 1
abbbbbbbcbac 3
babbcaacba 2
aabacbbacc 2
abac 2
acbcbcbcaccbcaac 3
bccbbacaaaccbabbaca 2
bbbbabcbabbabcbaacc 2
cbbbaacc 2
b 2
aacacccbccbaaacca 1
b 3
abcbcbcaaabacbacacba 2
cc 2
abacccacbccabccbcba 1
caccbabacbbaacaa 2
aacbcbabbcab 3
abcbbbacbabaacccc 3
babbcbacbcccc 2
aababacbc 3
cbcbcaa 3
aaabac 2
a 1
bcacbbcabcccbcbc 1
ccbcaaaabaacca 1
a 2
abaccabccb 1
aabbaa 3
bbabccacaaa 1
cccbbb 3
bccbacaaab 3
ccbacabbbacacbaacb 2
ccabb 3
bac 1
cbca 2
babacbcbcbacc 2
bbbabbab 2
ababbacabcbccba 3
baabbb 1
bbbba 3
ab 3
caaac 2
cacbacabcabababc 1
b 1
acababaababccccca 2
accbaac 2
cbcbcabaaccbcbacbaa 3
cbbcabbccaca 1
abbbcbccaa 1
aababcbababb 3
bbbcbbcaa 2
caaccaaacbbc 3
acbbacaabca 1
acacbcbbbacaab 2
babaccccbaac 3
ba 1
abccbcccaabcb 1
abbbaaabcacabacab 3
cabbbbaacbbbac 2
ccabbcbabacaccaa 3
cabacbc 3
aaccabbbbabbbabac 1
bbacbcba 1
ccbcc 2
b 1
cbcbabcccbcbacbcbb 1
aaccbbaccccaacc 1
ccaac 3
abbbaaacababc 3
bacac 2
bcbbbcaccbbcbbcc 3
babccabb 2
bcacccaabacac 1
aaaaaaacbaababcb 1
bcacbacbbcbbaabac 2
c 3
abbc 2
abaacacaacaaacca 2
bbcaaabbacaccb 3
cbcbbba 3
bbcccca 3
cca 1
abcbb 2
cbaacbcbcbbbc 3
aabcbcacbb 3
c 3
cbaacaacaaab 2
bbcacb 1
cabbacbcbac 1
caabbbccb 3
bbcbcb 2
abccbccaaaaba 3
aabbaacacab 2
abbbbcaacca 3
aaabbccbcaba 2
caabaccbaaaa 2
cbcacacccbaaabbbbb 2
bcaacbacbcac 2
bbabbbcaccbcaaa 2
baacbacbba 2
aaabbcc 1
cabaaaaccbcbccab 1
bbaacbabbabbacbccbb 3
bbbaa 3
ccaccbccb 2
ccbc 3
acbcaabcbcbcb 3
caaaabbbacaababbabaa 3
a 2
c 1
bc 3
bca 2
cbabbcabbcbccb 2
cccacacbaaaccccaaa 1
bcabacb 2
a 1
baabbbca 3
bbabcbccabcbaa 2
cbacbbbcbaaaabbcccb 3
caabccc 3
ccccccc 2
bab 2
cacacbcaacaba 1
baabccb 1
cbcaacaacbbaaccca 2
cbcacbccbbbccccac 1
a 3
bac 2
cbbcbbbaaabc 3
caabccacbbaaabbbb 3
ccaccbcbbbbaca 3
bbabaaccababbcba 1
caabbabbaabcbbba 2
aacbcaa 1
ca 2
baabaaaaca 1
aaccbabbaca 2
cbacaaabbcbba 1
abbcbacbbbc 3
ca 1
abcaabbabbcc 3
cbcbaabbcbbcacbbacab 3
cc 1
aaaaaccabbacaba 2
bc 2
aaabcccbaccbbba 2
cccbbc 3
acbbabaabcabb 1
bbabcbacbaaccbacacbb 2
cbabaccababaacaaabcb 1
cccb 2
cbaacbbabaacbaabbbc 2
ccbaacbbacacbabbab 1
accc 3
ababccc 3
cacbacbaabcaabab 2
cccaacaaa 1
a 1
bcaaca 3
aabaaabbcc 3
cbabcacccb 2
baccccc 2
babbcaacc 1
caacaaacaacbbbb 2
bac 2
baaacbaabaaaccaba 1
ccacaacaca 1
bcabc 3
bbcc 1
cabbcaaccaaabacabab 2
abcbbacccaab 2
ba 3
babbbaaaacaabbbc 1
bbabcccaacaabac 1
bcccbcb 1
bbbcbabccb 3
babccaaabbacb 2
caacaabbba 3
cabaaa 1
bbcbbbbababcbbbba 1
aabcacaabcc 2
babaabca 3
aacbabbabbabb 3
a 1
baabcbbac 1
bccccaa 2
baacacbbacbcba 1
ccbcab 2
bbcbbccbbcc 3
caccacbaccbca 3
b 2
cacbacaa 1
cbabbcaccaabbc 2
abbaabccb 1
cbaabcaccacabcba 2
bccbcbbcccc 2
accaaabc 2
cbacccacbccabaacbc 1
bababbbcc 2
abcababcabcaabccacb 3
babbbabbacaa 2
cbacbaa 3
caa 1
aaabbacbbcccb 2
ccbcbaccbabca 1
baacbcbabacabaaaaccc 1
bbaab 3
ab 2
ccabb 3
acbbaa 2
bccaaaabccbbaccbc 1
cbbccbaccacbabbbb 2
bcaccabcababccb 3
bcacbacacbcbacc 2
ccabcccbbccaccbbbb 3
acba 1
abcaabbcbbcaaaca 3
acccbaacbccabab 1
ccacccaabba 1
baabcacbbccbc 1
baababbccacbab 2
bbcbacaabbbcaccab 1
ccacaa 3
bbccaa 3
caa 3
bbccbabcccbaaaacbaa 1
ccacbbbcabaaabbc 2
c 1
b 2
bbcbbabc 1
bca 3
accbc 2
bcccacacbabc 3
cbcbcccbccbccbbbac 1
bcbcabb 2
abaaaacbcb 2
bbbbccbacbccac 2
baaabbaacbbaccacbcbb 2
ccbaacbcaacbabcbcc 3
acaaa 3
aababbca 3
cabacaaaacbabccc 1
bcac 1
cc 2
acbbccbaacacab 3
abac 2
abcbcca 1
cbcbbacbcbba 1
aabaaccbaac 3
aaacaaaaabaabaa 1
aacbcca 3
ccccaacaacbaabaaa 2
cbcaabcc 1
acbacaccbacbac 1
bcaab 3
abb 3
aacbbbaabbcb 1
bacaa 2
caabbb 3
acbbabacb 2
abbbabbabc 1
caaacaaacbbcbcbaccc 3
aabcbccccabaaaca 1
a 3
cbacaba 2
b 2
acbba 3
bbb 3
c 1
abcbccccaabb 1
caccbcabccaaaabbcba 2
bcabbacbbacccacabaca 3
caaa 3
cab 1
cbaaabbbacbccc 1
baababbccaab 1
babcacccaaccca 1
bcbacaacbab 2
abbbabbbbaab 2
cac 1
a 1
cccbaacaccbca 2
baabbaabbaaabbb 2
accbbbcc 3
acbbabc 3
cccba 3
bcbcbabaaaba 1
bb 3
cbcaa 2
c 2
caa 3
bcacabbccbcabbcabc 1
bcacccacbaba 2
bccbbccbacac 1
ababbbabcab 2
bbbbbbcbaccbb 2
cc 2
bbbbaacbbcbccccbb 1
bbbcbbcabbcccca 3
accbacbcabcacabbaa 3
ccbacababbcccbbcc 1
acaaccaaabbbccacca 2
bbbcba 2
bacbbcbbcca 2
bbacccbaaaccc 2
ccc 3
cacac 3
ccacccb 2
a 1
acccbbbbcaccabaabcbc 2
abacacaaaaaccabc 1
ababacacccbaacba 3
cccacbcababac 2
cabbacbacb 2
aabbaabba 3
bbcbbbbaaacac 3
aaaacaaa 1
a 1
c 2
ac 2
babcc 1
cbcbcabbbbbbc 3
bccbcbcccbccacaaabca 1
abbbaacaccbbacaaaabc 2
baacaabbccb 3
cbabaccabb 1
acbaa 3
ccbacbbccbbbabaaba 1
abaaccbaaab 2
abaa 2
acbccbbbaacabcbcbba 3
cbbccbbcbbbcabca 1
acbaaccbaba 1
bacccaa 2
cbcccbccbacaacc 3
bcbbcbccbbbcbccca 2
ccc 2
babccccaccabcbbba 2
acb 2
aacbbcbbacbaccaa 3
cbbabccabb 1
a 3
bcaaabbbcacaacbbaaba 1
bbaaaaaaaaabccabcbca 3
abaac 1
cb 1
acb 2
aabc 3
aaabcbcca 1
ccabaa 1
cbac 3
caccbcbc 3
aaabbbcbabcbbbaba 1
ccbbccaaaaabbcc 1
bbcacbbbb 2
caacbacbcaaacbbb 2
b 2
cbcbcbaaba 1
bbaa 2
bbbbcbaabbcccacccc 3
caacbbacac 3
caacbc 1
cabcaacc 1
abcbcbbbaaabaaaaabba 2
acaa 3
ccbbaaaa 1
c 3
bccbccbbcbbcaacc 1
aabccc 3
ccaaabccabacba 3
cabcaca 2
caaaab 3
bbbcbc 2
abaccacacaa 3
bccabb 1
bacaacabaccabcaaacac 2
cabacccc 2
bcbccabbaababbba 1
acba 3
babccbcbbaabcabac 3
bcbcbaccaaccbbbbab 2
ccabca 3
acbca 2
cabcc 1
baabbbaaaabb 2
cbcabbbc 2
baabb 1
abbbcc 1
acccbbbbacbaabb 3
aacababbaacccabacbbc 1
bccbabb 2
bbcbab 2
ccabbbbbacbaacacabc 1
cbcbcab 3
acaa 1
baccacaccbc 2
cbacaacacacbbbccacc 3
cabccbcbacbacbcac 2
bcbbcaccaacaaaacc 1
cca 2
caaaa 3
aaccabba 3
bbbcbcacabcbacaab 2
acabacacbbccaccccaa 3
abacaaabcb 1
acbccbbcbbbb 2
ababbb 2
cbbccccacbaaacbcaa 3
bbbacbbcccabbabb 3
b 2
bacababbaabbb 2
cbcbabcccbccaacbb 1
bccbbccabccaacbcbbbc 3
bbaba 1
babcbaaacaacc 1
ccbac 1
bcabaccbac 1
aaaaab 1
cbccaabcccbbacbbabbc 3
cba 1
cbbbaaacbcaabbcbbacb 2
bc 2
cba 1
bcbccabbacbaccba 2
abcc 1
cbbacbbacccacacc 3
baaacbbaacaa 3
bbacacaabbaabb 2
acc 3
bcbcaaca 2
abcbcccacabc 3
aaabbbbaacccacc 2
bcbbbcababacccaaaac 2
b 2
abbcc 1
cb 2
c 1
cbbacacaccab 2
ac 2
aacccacaccacaccbc 3
a 1
caabbccacc 2
babcccbcabac 3
abacababba 1
aabbcbbccbbaa 2
aacbb 3
abacb 3
bccbcbabbacb 3
cbbccababcb 1
aacacac 2
abccacbcbbbcbc 2
bcacacca 1
ccaccbbabaacabccc 3
bbaacccbbbbcacbacba 3
caacb 3
abaacacabbcb 3
cbacabaaabbcbbabccaa 3
acacaccbcabaabcc 1
cbcbcacbabbab 3
abaabbcac 3
bcaccccbabccacacc 2
ccbacbbabbbccaca 2
abcaaaabababaaaacaaa 3
acbc 1
babbcbab 3
baccbbbcacaccccccbab 3
cbbabcbbc 1
bcab 2
bbcbaa 3
ccacacccbabb 1
bacbbbacbbbbabbccbb 1
acabccacacacba 1
c 1
bccabcbcbaa 1
cbcaacccbababbba 3
abb 1
babcaccbcaaacaabbbab 2
bbcbcacacabcabcb 2
cacacabaacabbbbabb 3
caaccccabacccbabcba 3
ba 3
bcbabacbbccacacbb 2
aaccaccccbbacaab 3
cbbaaababcbaabab 2
bbbacbccba 3
accbcacbacacacbabaa 1
cacbbbcbbacaaacccac 1
accbbaabccbbcab 1
ccbb 2
abbabbaacbbacbabb 1
cb 2
abcbbbbccab 2
ababaaaccbca 1
abbbabcccaccbabac 3
cbabacbbb 1
cbccccbccbac 1
bcaabbbcaabca 1
bcbcabaabababcaacbc 2
ccaacaaaaaa 1
aac 3
bbcbccbaabbac 3
bbcbabbbaabbacac 1
acabbcacacccbbbcaba 1
abaaaaaacacbccc 1
bccac 1
bacbbabcaba 1
aabbabacbabbbaacbcaa 3
baacabacbbcbbbcbcbb 2
b 2
bbab 3
babbbbcaababbbcbcc 3
bbbcacbcccabaccb 3
accccaacbcbbbbabc 3
bcbaa 1
cacabacabcbaccbaaba 3
abbabacbabcacaac 1
c 1
ccbaabaaa 3
ccbaacbaca 2
abbbbccaaacabbcbaabb 1
bbcb 3
cbabaacbac 3
bcccbacabbbc 2
b 1
caabaacc 3
cbcccccb 3
bcbbcaacacbbab 3
accabbc 2
bccacaababaccbcccb 1
aaabaa 2
bcccbbcabaacaba 3
abcacaabcbabbabbcbbc 3
cacaabba 2
bcbabacbaacbcbc 2
bacbcaab 3
caabcbbbcbaacbb 3
cbabaaabc 3
babbccaacabacbc 2
ccbc 3
baabccabcbbbbabcb 2
bbbbc 2
bbbaccbbabbabacba 1
accbcabcb 3
abcbb 1
cabaaabccaabaacccb 3
bbcccbbabbacaaaa 2
bacaabbbbcaabc 2
babbbbcacabba 2
cccbbaacbc 2
aabbcaaacaa 3
abb 3
bbbabcacacc 2
bbbc 1
bbbabb 2
abacbcabbbabccac 1
baba 3
bab 2
accbcc 2
caccbaaaaaaabcccbb 1
abccbcaa 1
aaba 1
ca 1
aabbbccccccaabb 2
ccccaaaba 3
a 1
caabccbbbba 2
bc 1
ccbcbcb 2
c 1
cbaab 1
cbcca 2
bcccbabbaaa 3
cbaaccaccccbabcbabc 1
caababbcc 1
acbabccbbacaaccbcaac 3
aaacabccbcbabaccc 3
bcb 3
acaacbbbcba 1
bbbbbccbccbbbacccbb 1
cabacab 1
cacacb 1
babacbcacbaababacca 2
ccbbabbbbcbbbb 3
abcbbbbcaccaabc 3
bbab 1
cccb 3
bbbcaabcacac 2
bc 3
acccabccaaabccb 3
acc 2
ccaa 1
caa 3
cacacbbbcbbccca 3
acacbabcaccbbbbcbcca 3
baccbaccacabaa 3
b 3
ccaacbbbccacc 2
cbbcbbcbc 3
abacccabb 2
bcabcbcaaa 1
aaaccccaabcaabaacbb 1
accabbbbcaaaacabc 3
cbbbcbbcabccbbac 1
bbababbccbccbbacab 1
bcccabbcac 3
abbbccbb 1
babacacaa 1
babcacbbccaa 3
cacaabc 3
abcaccbbabbaaaaca 3
caba 2
aaab 3
bbaaaacc 2
acabbbcbbb 3
acbcaacaacacba 1
cabba 1
bbbbbbabb 2
bcbbcbabccaa 1
cabcabcbccb 3
bcbccb 1
aababbc 3
cabccaabbaba 3
aacaccbaccaacab 3
a 1
ccaabcbbba 3
ccabbaccaabaa 1
aa 1
a 1
bacccccba 2
aacbacccaaaaabaac 2
abcaccaaaacbaaabcbb 3
bcb 2
bbabacbacbbbacbccb 3
cbbbbbabacbbbaca 3
bcbcbbbacbbbcbbc 1
bccaccbccbbaacccb 2
cbaac 2
bba 3
bbbbaccacabbbaccaab 3
ccacac 2
aabbccccaaabcccaa 3
cccccbaabbaab 1
abbcacaaccbccacba 3
cbcbaaba 3
bcbac 2
ababbccbcaabbbbacc 1
abaaa 3
caaccaaaaba 3
babbbacaaaaccb 3
aaacccaabbacbaaba 3
ac 3
ccabaabbaccbcbccbacc 2
bbcac 1
baacbbccbaaaaaa 1
baacaaaabcbbac 2
bbcabccbbabbcababba 3
cbccacaba 3
cacbcacbacabbbccbb 2
bbaacccccbaca 1
accacb 3
cccc 1
cbbababccaaabacabcb 1
accaacbcaa 1
baacaac 2
bca 1
cacccbabaaababcba 2
cccbccbbcacabc 2
acbcbcbabcacccaaa 2
b 1
baaaac 3
baaccacaaabcc 3
bcaabbbcbaccac 2
ababcbbbccbbbccab 1
bbbacccbbc 1
abbbbcaccbbab 2
caccbbcabbbbcbcabb 2
caaabaacacabbacb 1
baabbbacbcbb 3
bcbbbcabbbbabcbabbba 1
bccccbabaccbacc 1
aba 1
ababaacccacbb 3
a 2
bcccaacacaaba 1
cbabaccacb 2
bcacbcabcbbaabcacb 3
aacbb 2
b 2
bcbaac 2
bbbaaacaababccaccb 2
bcabaccbbacbbcaaaba 1
cbbcccaccbcccbcccca 1
abbbcaaa 3
acccacbabc 3
ccbcbbabccaabbc 1
bbaababaabcbbcc 1
ccccbba 2
c 1
cacbcccbaacaaccc 1
a 1
cb 2
cccabbaaa 1
babbac 1
abcabcbaccbaacbbcc 2
accbabaaa 1
aaaccccacacb 3
cbcaa 3
bb 2
babcabbaccbb 2
caabbbbc 2
bcbbbbbcccbacccbacb 3
bcbaaaacabaabbbbc 2
cbcbaaaccbca 2
acbcbcabcccbcac 1
ca 2
abacca 1
baacbccaacbaca 1
aacaccbaa 1
b 1
caacaabcbcaab 2
cacbcbabbbbbcabac 3
ccbbcbcccbbbcccaac 2
c 1
abca 2
bacabbab 1
acaccbcccbbabbbbbbb 1
bcaabaaabaaacac 1
baccbcbc 1
bacac 3
bbbccabacaacc 1
ccbcaaaa 2
cccbbccaccbbbbbabaa 3
ababccbcaaba 1
bacbccbbbaacbbcbc 2
cababacaaababcccbb 1
cba 2
b 1
bb 2
ccbabacabbcaaba 1
bbababb 3
acccbabbaaacacabbaa 1
bacaabacbaacccbb 3
accccbaabcccbabb 2
bccccaababcbcabcbba 2
a 2
babbabcbabccbac 3
bcbccaabb 3
abcac 3
ccccacabbccbbbbcabbc 3
acccb 2
b 2
babcababcbaccab 3
bcaaaabbccabcca 2
ccaabbcabcaaa 1
acccbbcacacbccabb 3
ababaaa 2
ccacabbabcccc 1
aacccbbcacbcca 1
cacbcbb 3
caacabaccaaa 2
bcbbbabaaaabaabaabcb 2
bbacaaaacbcbb 2
aaabbabc 2
bbbbcacbcbccabbcab 2
aaac 3
baacaabcacac 2
ccbaccbbccbabccbbba 2
cbc 2
bbbaccaac 3
bbcccabcbbcbabcac 3
caacbcbabcac 2
ccbccabbcacca 2
bbcbccac 1
bcbabba 1
caaabaccbbaaac 2
acaacbcac 2
cbacbccbcacaccbab 2
cbaabcbaccabbca 2
bbbbaabaccccbaaccbb 3
bccbcccbc 1
aabbbbabacbbabcaacba 1
a 1
caaccacc 3
cabbabba 1
cacacabaccabbb 1
ccac 1
cba 1
c 2
bcbcababbbbcaacca 2
acbabbb 1
cbccabac 2
abcaaaacabcacaaabacc 3
bcbcabbacccbcbbac 2
cbbacaabccbaabbca 1
babaa 3
cc 2
bbacbbacbb 3
acabaaccc 3
bcbbbbbaaccabaaabba 2
a 2
bccb 1
caaccccabccca 1
acb 3
ccbbca 2
c 2
c 3
aaabcacaab 1
cbababccbacbcc 3
abaac 3
bcac 1
aa 3
bbcbbaaaaaaaaabaacab 2
a 1
bcbcb 3
baaacabcac 3
bccacac 3
aca 1
acccacabcbabbbccbb 1
ccbabbacb 1
ac 3
b 2
abacbaacbccc 2
c 3
bbbaaccca 3
acaaabaccabcbbccc 2
cbcbaacbaccababbbba 2
bcbbbaaacc 2
aaacaaacabb 3
bbacbbacaaacbcaba 3
ccaaaacbb 1
caacbacaaabbccaaabcc 3
baabcbcbacbaabbb 1
caaacabc 2
caccbccbaccbacccbb 3
a 3
bac 3
accabbbcbabccbb 1
cbaabcabbacaaacc 2
ccbaabbccab 2
cccabacccccbbbb 2
abbccaba 2
caccabbabaccabc 1
ccb 3
cccacc 3
bbcacab 1
bcccacacaaabccbabca 3
aaaabcaababbaa 2
bbacaaa 1
babacabbb 3
babcccaac 2
abcbaabaccbcbaaba 3
bababc 3
accaabaacaaaac 3
bbbccbbacccabccac 1
abbacbcaaac 1
aacaccbacbc 3
caaaccbbcabaacbcc 1
babbbacccbaa 2
cbccccababa 2
bcccbc 3
bcbbbaabcccacbaaa 2
cbccccacc 2
c 1
bcbba 3
cccabcccacacc 1
abbbbacbbbaccabbc 2
babab 2
ccc 1
acaaa 3
ababc 1
abccaababbccb 1
bc 2
b 1
accbbbcbacbcaaaba 3
ccaabb 2
cabccbcccccccbaaba 1
cabac 3
acab 1
babb 1
bacbbbbabcca 3
ba 3
cbacaccbcccaabaca 1
ccacabca 2
baccbcaacbbbcbbcab 1
bbbaababaabcba 1
bcbcabbcac 2
cacabcbccbcccaaaa 1
bbbcccacbbacbbacb 2
baacacaccbaaac 1
babcccaac 3
cbcacabacbbbabccbca 3
abccbcbcbcbccbb 3
cbcbabbbbccc 1
ccbcccbccabc 2
ca 3
bbaacacb 3
ababbabcca 3
cbabcbcabaaccbbc 2
bbabacbacabb 2
bacccccbccacbbba 1
abcacaaabbcacb 2
cccaccbcabacbcaabbca 1
abbb 3
cbaabccbaaaa 3
bcbbbbbbaacaaaa 2
cbbaa 3
babcccacacbbaa 1
baabcbcabcbbcaabacba 1
acc 3
cccbbaaabcbaabcca 3
acaab 1
aabacaaccacaacaacb 1
babcbbcaca 1
cacb 3
acbcbabbcabcbb 2
bcabcbbcac 1
caabcbbbaca 1
baabcccbbb 3
c 1
c 2
acaa 3
ccbbb 3
baccbcbcbbbcbb 1
abaacbbcccaab 1
bccbcccacbbccccbcbcb 2
cabccb 1
accbacabccccbaac 1
bbcabaaabbcccca 1
baabbbbabcbacca 1
acbaaababcbccabacbcc 1
bba 3
caccbccacabac 1
bcacaababa 1
abaaccabcabacaaaab 2
bccacaababa 1
abbababb 2
cababacbb 3
ccaccaaaabcacacc 2
bbab 3
bbabbcaaaaccabaccbcb 3
ac 3
aaaaacccabacaaaacc 3
aaabcbccbaaca 2
bbbbbaaabbbcabcc 1
aaaccbabbabaabbbcb 3
abccbcbcabccbcbacca 2
bccaccb 1
cbaacb 2
aabaa 3
acb 1
caaaab 2
cbbcaba 3
bbbbccbacbaba 3
aca 2
aacabcacababbbbabacb 1
cbcaaabbcba 1
abaabac 3
cbcaa 2
caabaccba 1
aabbabaccccccacc 1
ccbaacaaacabbcbcb 2
abcbccb 1
cabbabbabcccc 3
cc 2
aabaccbabbacbcbaacb 1
bacabaaaccab 1
cccbca 2
ccc 1
cbcabcabbbacbacbccb 1
cbacbb 2
bbbbbacabcabaabcccc 1
aabcaccbcbcaacbbabb 1
abcca 3
bbbaacacbbb 3
abcbbac 3
bcbbcbcaabbbaabcbbc 3
bccabcbbcbcacaba 1
ccb 2
bbaacaababccccbcbba 3
bacaaaababbcbcca 1
ccabaaaccbcbbc 2
cbbbbbbcabccc 1
bccacbaaacacccbbc 3
cbcaabbcacccbaabccca 2
ccbb 1
cbcacbabbbcaccbccbac 3
bbaababb 1
babbbbccbaababb 2
ccbccaaa 2
cbbcbcccbbc 2
bcabbbb 1
bbabbcbcaccabaa 2
aabaa 2
cbcbbcab 3
bccbababcac 3
bac 1
aaabb 1
aaacacba 2
b 2
accabccbcbacbacacc 1
bacccbbbcc 1
cccbbbaa 1
c 3
cbbcbaacb 3
cccbcabcbbccab 1
a 2
bbbcbacbcacbcacbbcab 3
cbccacbbbcbca 3
aabacccccbacbaacacaa 1
c 1
aca 2
cccbccbbcbaab 3
aaaabcbcbabaacabb 1
b 3
acacca 2
caccaacbcabbbcbbabab 3
aabaabbcbcbccacaacc 1
bcabaaabcbabbaa 2
baaaacbbccccca 1
cacacacaaabcb 2
abcacbbcaacccc 1
bbcaaaccaccba 3
baacbcc 3
cacccacbbca 2
bbcacbbbcaba 3
abbaacbbaba 2
babb 3
bcbaaacabbbcac 1
cabbbc 1
bacab 2
acbcabbabbbbbbaccb 2
baaaacacca 2
accb 2
acbb 3
c 1
cacbbabbbbaaacbb 1
ccbbbbabcaa 3
aacbacb 1
abaacba 1
ccaac 3
bbcbacacccabbacab 2
acaaba 1
cccccaa 3
cbabbaaaacbcbcc 1
baa 2
baacbaabaccaa 3
bcaccbbaaaaacc 3
baaacbbbabc 3
acaacb 3
babbabcacaaab 2
baaaaaaacc 1
ccab 1
accbbbcbacacabb 2
bbaa 3
cacabaccccbaaa 2
caacaaccccba 3
bacbabc 3
c 3
abbccbabcaaccba 3
aa 1
aaa 2
bc 2
acbcbbbacccacbbbbc 3
cbababcbbbbc 3
bcaabbac 3
baabbbcbaac 2
aacaabacaaaa 1
baaaccacabbaabcaac 2
aacccaa 2
babcbabacc 1
baaabac 1
bacccaababbb 2
babaaabcbbbbb 1
cbcbacacc 2
cbcbbca 3
baaccbacbabcbab 3
bccccbbb 2
cacb 2
cccaaabbccbccaac 1
ac 3
caccccbbaaaabcbbcc 2
bbacaabcb 3
ccbbaabaccbbbcacbaac 1
bcb 3
aaaababaabacc 3
abbbbaccbabbbaa 2
cabbacacaaa 2
babbcbbbbbcbbccccbcc 1
b 2
bbbbbbb 3
abaabccabbcbbacaaccb 3
cacbc 3
cbcbabcbabcbcbbcb 3
aaaaabccccca 1
bcbaccacbccabccac 2
cacbccabcbabaab 3
aabcbcccac 1
bcacbbbcaaabcbaccc 2
aacbccbbbcabcbcbbaba 2
ccbbabcbaaaaaa 1
aaaaaacbab 2
abbaccbaaaaabbacbcbb 3
aaabaababcbc 3
bcc 2
bbbc 1
accccccbccccaacba 2
bbbcababaacbcc 3
bc 2
bbaabbc 1
cc 3
bcccaabccba 1
cccaaabbbaacbaba 3
cacbbbacacacbabcaca 3
acaabaacaaacbababc 1
baacccacaacbaacc 3
cb 2
baacabbcabcb 3
cbccabbbcca 1
acbaabab 3
cabbcbbbcbcc 2
ccbccbbcbaabbbcacaaa 3
acaccabcaba 1
babaccab 2
bbbacaaabcaaaaaabab 1
abaaccaccacaa 3
bbabacca 2
bacbacbbac 3
abbababbccc 1
caabaacaacbbcacaaa 2
abacbcaacabbccbc 1
a 2
b 3
aacaaaaabccaccb 1
ab 2
cbbbab 1
bca 3
abcaacabaacbbcc 3
ccccbaccaaaabcbabbc 3
bbaaaaabcccbabb 2
acacbaaccbaabcbcbbc 3
abcaccbaac 3
bcbcaaabacabcbacb 1
aabcccacacacacabbaaa 3
ac 1
bbbbacaaca 1
caaacccc 2
aababaccbcaabcc 3
baac 3
baccabbbbcacaaa 3
a 2
abbaaabbaabbbaba 3
bcbbbb 2
accbbccacbccbbccabca 1
caccca 2
abaaabacabaccabc 1
ccbbaacbbcbba 1
bacabaab 2
baabacba 1
aacbaacbacccabba 2
bbabccacaaaccacbbbca 2
aacabaabbbbba 3
bcca 1
bacabcccbabaccaaca 3
ccaccaccbcaab 3
bcb 3
aabaaabcacaabaabab 2
accbbcaabacc 2
ababbabbab 2
aabcbbccbacccaacaaaa 3
bbbaabcc 1
cbccbab 3
caccbcbaacabb 1
cbaaccabbaccabaccbc 3
aaccbcaaaaacbcabcbab 1
bbcbcbbccbcbbc 2
bccaaacc 2
caab 3
cbcccacabccacbaaaa 2
a 2
cbcaacccc 1
bbcbcaaaab 2
ab 2
bcaaacbabaaaabcccb 3
cccaabbcabbbcbababa 2
cbabaaaacbac 3
ccabbca 2
baabc 1
babcbcbacabcabcbccac 3
aababcacacccbb 3
aaaaabcbcacaabcb 2
babcccbcbbcabcbcccca 3
bccccbcacbbbbb 3
abab 1
bacaacacca 3
acabcb 1
bcaaccabacba 2
bbacbaccaaaa 3
bbabacbbccb 3
accccac 3
c 3
caaabbcccc 3
bbabbbac 3
aacbcbcacaaaa 2
abccacba 3
bac 1
aaabaacbcaccba 2
abbcabbcabacccc 1
cbbcabbaa 3
ccacaaaaccbacacacbbb 2
cbcabc 3
ccccbaabaca 2
abacccbcccbbbcaa 2
b 2
caabbc 2
caacbbccbcbaacbabc 1
cabcabbcccbabccbab 3
aababbaaccacba 3
bb 3
cacbcaccc 1
ccab 3
bcbbcbcccabcaa 3
aacaa 2
ccaacbcabcabcbcabb 3
abcbcaabcbacacc 2
bbabbbbbb 1
bc 2
accbccabaccbac 1
cba 3
acaa 2
babbcbaaab 2
bababcaca 3
bbcbbbbc 3
a 3
cccbabbbaaa 1
bbbaa 3
cacacccbbaaabbbbbcca 3
ccacaccbbbb 3
ccbbbaccb 1
acccbcbcbaaaacccbcc 1
ac 2
ccacaacbcb 2
bcaacbbbcccbbabcbcaa 2
caaabbbabaacbabbb 3
acabcbcacabbabcb 3
bacbaabaaab 3
cbaabaaaccab 2
aaaccbcbaaa 3
bbcaccbcabcaba 3
a 1
caccbcbbcbaaab 2
abccb 1
baac 1
bbaaabccaaa 2
acaaaaaabbbaabcabb 2
cbbb 3
bbb 3
ccacbb 2
bbabcbacac 3
aabaccccacbcbbc 1
cbac 2
aabbc 3
caa 1
bacbbbb 3
cbcacbbaab 2
aab 2
baccbacbcabcb 3
bccccbcccbababbabac 3
cbbacccbab 2
bcabccb 2
bbbcacccabbabbabb 2
aabba 3
acaabaa 2
bccabcbbaacb 1
ccbccccaccabaaac 3
acccaaaaa 3
bcaac 3
abbbbbccb 1
cabacabcc 3
caababcbcaca 3
ccacbbcbbacc 1
acabcacbccb 3
bbacbaacba 1
ccbaaaabbbaa 2
acca 2
abbaabaacbac 2
cabbbacccccc 2
babbbaaabccbccbbba 3
accbbcababacacbc 3
aacbbbababbabb 2
cbbaacbcaaaa 3
caaccccaca 2
bbccbb 3
abaccaccbbcccbcaacab 3
cabccba 2
baccccacbcaacba 1
cccbbaacacabcbbbaa 2
acbbbcaacacbcac 3
cca 2
abaca 1
bbabaaacc 2
ccacbaaabcaa 2
abaab 2
acababbbbbcabbcaaa 2
cabcacabaaaabccc 1
baacbbcbc 3
accccacbbbacb 3
ccaa 2
bbabbbbbcbacccccba 2
baaccb 3
aacaabbcaa 3
aacaabacbaab 1
cbbcccabbcaccccaa 3
ccabccaabbbcba 2
abbaaac 1
ababcbacbaaabcccbc 3
cbac 3
acbcccccaaacc 2
aacbccbccbccbc 1
bcaacbbabbcaacabcbbc 3
abcabcabbaac 2
acccccbbbcaaacbababa 1
b 2
cacac 3
aa 2
caccaaabcaacabcbcacc 1
bcacababccaabaab 1
ccaccbaaac 3
acaaccaabcba 1
bbbccaabcccabbcbabaa 1
abcbbabac 1
bc 1
bbaccabccaacbbcbaaaa 3
ccba 1
ccbaa 3
bbca 3
aaabbbabbcbbbbacca 3
aabbcabcbcacaaccccb 3
abcccca 1
ba 2
bcccbabbbbcacbc 2
a 1
acbaccbcb 2
baababccbcbbbb 3
ccbccccacacaccaaaaab 3
cbbacaacbbacccabac 2
cacbcbcaabaaccba 3
aacbbbcbc 2
cbabaaacaccb 3
bcbacaccabbcaccbaaab 2
babcbb 2
bccbaabcc 2
ccbacacccabcb 1
bcc 3
cbaabccbbbcb 2
bcaccbccacababaaccac 3
aaacbccababcacb 2
cacabaaacacacccbaba 3
baccbbbcab 2
aaaaaaccab 3
bca 3
caa 3
bbbb 2
abcbbabacccb 1
bcccccbacacccbccaacb 2
aabcabbacbabb 1
cc 3
aabaaccbbbaacaacbb 2
baaabbabbaaccaabbb 1
abbb 1
abaccbbbcaba 1
ccaacbaacbaac 3
c 2
bbaaaac 3
a 2
bcabbaba 1
bbcabbcabbbccbccbcb 1
cbbca 2
cabc 2
bbbcabbbacaacaacb 1
bacacbc 3
acbaacaabbababb 1
aacbabaabcabaccb 3
aaacbaaacba 3
ccabacabbb 1
abcccacbbbbaabc 2
aab 1
bbabacbcbaababcba 3
cabbacbbbbcacba 3
cbaacbacacbcaacac 2
aaabcaccbb 3
aaacaccccbaacb 2
a 2
cc 2
c 3
c 2
cbbbcbb 3
ccbcaabcbab 1
cccabcbabbcabaab 2
ab 3
bcbbbcabbc 2
ababacaab 1
bacacccbacbbbbbcbcca 3
caaccabba 3
cabcbabbbbcc 2
aabbcbcabbaaabcccc 3
baacca 1
cabccababa 3
bcca 1
accbcabccaaccacca 2
abacabaabaacacab 2
ccaacccbcb 1
bcccaacbabcaba 3
bbabccaaacacbbbcaba 3
bacbacacbacccaa 2
ccccbbbcabbbcaabaa 1
accccac 3
acacaaaa 2
acbcbaab 1
acbbccbaccccbaa 2
caca 2
cbbcaabaabacaaaabca 3
aabababcccabbb 2
aaacbabcccbac 2
abbcacab 1
bcbaaccaccacbbbbacac 3
bb 1
bbabaabaacbaacaab 1
aca 2
cbacaacbbcbbcaccacb 3
ac 3
abccbbbcba 3
aabacaaabcbaccbbbccc 2
ccacabb 1
acaaacabc 2
bcaaacaacbb 3
cc 2
c 2
bacbbabbccbaaaba 1
aaababbcaccacb 2
babacabb 3
cacab 2
aaabbaacbabcb 3
c 2
cbaabacccbcaccca 1
babbba 1
abcaaccac 2
bbbaaabacbac 2
cbbababa 3
bc 3
abacbcaacabbccbbbba 2
abbbba 3
abcbccaacabcc 1
bcaabbbcaabcbaccacb 2
accbaaa 2
accabcbaaaaccabab 1
abccabcbba 1
baaa 1
babcc 3
bcbcaccbcbaabb 1
bacccbcaabbbccab 3
bbaba 1
cbbbccacc 2
accaaac 2
aabcbaca 2
cbcbcbcababc 2
bc 2
bb 2
babbbc 3
cacaccaaaabcbbacbaa 2
abbcabbcbcacbbaabbc 1
bbbabc 3
cbbbbcaacacabcac 3
bbbbcabaacababbb 2
abbbccabcccacacaac 2
cbaaaccc 2
cccaac 3
aaaaaaacabbacbbc 2
bbbbbaacbabaabbccba 3
abbabaaacaccc 2
babcbbc 3
cbcacc 2
caab 1
cbcccbccc 3
aacabc 1
acbcabaa 2
c 2
aaaaccabbc 3
aabbccbbcc 1
abcbabcbbbbba 2
accabba 3
bbcaccbb 3
cbaccccbbcabcaaac 1
aaacccccca 3
bbb 2
bcc 1
aabcaabcbb 2
accbbcabbccbaacc 3
caaaacabbbacbab 3
aacccbaab 1
cbabcaabbbbaccc 3
ccbacccabbbcabaccbc 2
bacaabbcaaaabbbcaac 3
bcbccaacca 3
cbac 1
bbabbcaaababaaacbc 2
cbbb 1
aabb 2
a 3
acabbaaabcaaaabbabc 3
abacbabcbccbcbbccb 1
cc 3
abb 2
cabcc 1
cabbababccbbbb 2
cbaabacabac 1
bcbbabaccbbbaabca 2
ccbbcbbaabcac 3
bccacaacba 2
ccaabbaaccbb 3
cbbaabcccbbbcaaccbc 1
cbabbcabc 1
aac 1
acaccb 1
bccbcbbbbcaaaaccca 3
aabcacabbabcababab 2
abbbcbbaccbcb 2
bccbbbabcacabcacb 1
bac 3
abbccaabacbcbac 3
bbccbaba 1
ababbaaca 2
abbcccb 1
aacacbaab 2
baa 3
cacbabbcbba 3
accacccaa 1
bacacbcaacbaba 1
ababaaacbcaaacbaa 1
baaccabcbccabb 2
bcbbbacbaaabbbacb 3
ccccbaccaaca 3
bbcaaaccabbbbbacaccc 1
babbaaacbbac 2
aabbcbbc 1
cbbcacaacccbba 2
aa 1
bcbbbcccbaab 2
aa 1
aabcbcaacaccc 3
cabbccacaccbaccb 2
abccbccb 1
acbaabbbbacaabbbcbbb 3
cac 1
aabcaaababbbbaa 1
cbaaa 1
baaccccccccab 1
baacbaaaaca 2
bcbccbab 1
acbabcccbabaabbbcaba 2
a 2
c 1
a 3
cbbbcac 3
abbabbcbaacbbcaabcb 3
b 2
acbccbabcaba 1
baccbcbbcacc 3
acacabbbbbbaaccc 1
aabaacacac 1
abbaaacaaaca 1
aabacaacaccaa 1
ba 3
cbacccbccca 3
bcbbabbccabbbb 3
abacacacaaac 1
bbacbabaababcabba 1
cacbaabaabbacaac 2
cbccaaccbcbc 1
bbc 2
cabbccbabccbbcb 3
cbcbaa 2
bb 2
baacccbaaacbbabbabab 3
bcabcabcbcb 3
bcbcbbbbcaabcbbaaaac 1
bacb 3
ccacbcccababccaca 2
ccabbabcacbacabaa 3
ccbacbccaacababcca 2
cbbaa 3
bbaaaacbcabcbac 1
caaccca 1
bccacabbccbccac 1
cbabaacbaccbac 1
bcb 2
bacaaaccacccabbaabba 2
babccacaabaabba 2
cbcbccbccbabccca 3
bacc 3
acaaccacbabaaacba 3
bbcaacaacabcbaccbcc 2
acccbabbbaacbb 1
abbacbaaacaabcbbbb 1
cbbac 2
bacacccbcabbbbcbcaa 3
cbcabaacbcaaacabbc 2
ca 1
cbcacacccbaacaaabcb 1
aba 2
ccacbab 1
caaacaaacba 2
aaaaacbcccbcbccacbab 1
cacacababa 2
ccb 2
bbcaacbcacabba 2
bcacaccbaca 2
cbbccbacbbbaacacacbb 1
baccbccaaacbaabcbb 1
cacabacaabbbbbabcab 1
acbaabbbbb 1
acc 3
acbbbbcbb 1
acbcbcbbabbaacaaac 2
cbcccbccabbcbaabb 1
ba 2
ccabbc 3
aabcaaaba 3
cbcacc 3
accaacacaacbbaaa 2
aabbcacaa 2
babcabcaca 2
caacacc 3
caacaa 2
cbbbbccbbcccaabb 1
bcccbacaaabaac 2
baaabbbabccbbbaa 3
cb 2
cccaccbbbcbbcc 2
abbacbcca 2
caccacca 1
bcacaccaa 1
ccbaaccabbbacbabac 1
aaabcbaababba 2
bbccacbcacbcacbcc 2
bcbbbbaabaa 3
aabcababaacccbabccba 1
bbaacacababcacaabbba 2
bccbcacbbaaabccacca 1
acbbbca 3
bacbb 3
bbbbacbabcabcbbbba 2
b 1
bacbacabacca 3
abcacccacbacbcbcbaab 2
baabaccccaabaccb 1
bbbcbac 2
bbbabacccabbbbbbcbaa 2
bbacbbbaacaaccaabba 1
bacbb 3
bacbaccaaabbaac 1
cbacaab 2
cabbbcbccabbbab 2
abbababcccacac 1
bbbabab 3
accbcbbccacbcbbcaaa 3
aabcabcaccbabbcabb 2
abcccbbbcbcaba 2
baabcbc 3
aaaaccbaccccacbccba 1
aaacbaabbaaaaacbbaac 2
abccba 2
acbacccccca 3
cacbacaabbbaaaa 2
bca 1
aaacacababaab 2
bcbacccbcaaccbcc 2
abaaacaac 1
baa 3
ccccbbca 1
ccbcabac 1
cbcbababaaca 3
bbcc 1
acaaaabbaaac 1
aacbbbbacccbba 3
bbbcbcbacccacac 1
caabccab 3
cbababbcbcca 2
bbcabaccbbaccbbac 3
baabcbcc 3
cb 2
cba 1
ca 1
ccccbcbbcbcbbccaaaab 2
aacbabcbaacbaaaaaacc 2
ac 1
cbbccccbcca 1
ccbbaaccccabcaac 3
babacccacaabac 1
baccaacbccb 3
cababcbccbaccacccbcc 2
cba 2
aaaabcbca 3
bcb 1
accbaabbaaaaccaaba 1
cbb 3
ccbcbbccbcbccabcac 2
baabccb 1
bb 1
c 3
bcbaacccbaabccbacbbb 2
cbbaabcbcccbaa 3
bcbabbbaaabcbbb 2
bbcccababbbbbcb 2
bacac 1
acaaabbcaaaacaabaa 2
aabbabbbcabccb 1
cbbacbccabbcbaab 1
abb 2
abbcb 3
abcc 3
bababa 1
cacaacab 3
bbabcbacbcacb 2
abaabacacbccbabbabba 2
accccbacbbbabcccbbcb 2
ccaccccbbbb 2
ccacaababcbcbccba 1
bbbbbbbcab 3
aababbbcaacaaccc 1
caaab 1
cabcabaacaabc 2
bbaabbcaacca 1
cabacbbc 3
ba 3
abbabcbccaccba 2
acbcaacabcb 1
bcbbcbccbbcbb 3
cacbcc 3
bcaaa 2
cccbbc 2
c 2
bcb 1
caabbac 2
bbbbabccbb 3
bcbcbbccccbcacbba 3
ab 3
acbbcbaacaaacccaaaca 2
aabcbbbcabcccccabc 1
abcacbcbbabbcbacaccb 1
bbcbcbcaabbaba 3
abcbccacaaaaa 2
baacbbbccccbaacca 2
bcbaaaaccccbcbacca 2
bbbbbcbcb 1
ccb 1
cccacbaabbbacccaba 3
aacbcbcccab 1
abaabacaa 2
acbcbabbbcacbccccaaa 1
bacacacbbbbbca 3
cbaacccab 2
abccccbaaacbc 1
bcccbcbbbbac 2
bbbbbac 1
acccca 2
acacb 1
cabca 3
cbcac 1
caabbab 3
cbabcbc 1
abaaccc 1
aacba 1
cbacaacaabbaaaacccc 3
acabccabbaaa 3
abcaba 1
aab 2
ccbaaaabacbcb 2
accb 2
cbbacbbbaacbcb 3
abaaac 2
acccbabacaa 3
a 1
abcaccac 2
babbbcbaaccccabcacb 1
bcabbacbccacabca 2
babaaabbbbc 3
cbcbbbbccabcca 1
cbccccc 2
babbca 3
cbaaaac 1
babcabcccbcbb 1
bbccc 2
accbcababbaabbbcab 2
ca 2
bbcbbbbabbbabbcbbbab 2
cc 3
aabccabccaabaab 3
cacacbbccabbccccc 2
bbbacabcaacbabb 2
cbb 3
acb 1
abaaccccbcaacb 3
c 1
ccaaabcaabcacccbcba 1
baaab 2
cabaccbaabacabbaaaab 1
acbaacacacbaab 2
baca 1
abaacaccb 3
cbbaaacbacbacabbaca 2
babbccabbacb 3
bbaaabccccbcbb 1
acbbaabcbb 1
caaaaabaaaacccbb 2
baccabcabacacc 2
caaabbacaa 2
aacaabbbaaaabacc 2
cccbacaaaabaabacaa 1
cacca 2
abacaaaabbcbbaccbaab 2
cacbbbacccaabca 1
acbcabacbcc 1
ac 3
cccbcbaccccbbcaccc 3
aaabbccaba 2
ba 3
acacbabacababbcbac 1
acaabcc 1
caabbabaa 1
bacabccbac 2
cbba 2
bbacbbcbcbccbcacca 3
baccbccbcbbbba 2
bccbbacc 3
cba 2
ba 2
aaabbcababbaccaacbcb 3
bbcccccaccaaacbbb 2
acbbbaa 2
ccbbaacaab 2
ccaaacbabaaacc 1
ccccaacbbacac 2
bccaaaccccccacabab 1
babccbaccb 3
b 1
cbaabbac 3
abbac 3
cababacbc 3
bbabaccab 2
bababaccabaaaaa 3
cbb 1
abaabaccbbca 3
caabcbcaabcacc 1
c 3
baacaacacacca 2
ccbbcbcababccaaa 3
cca 3
abba 1
bcabbbbbbbc 2
bcacabaccbbb 2
acacbbbbbbcbcac 2
accbccabacbc 3
bcac 3
baabbbcabcaaaaabcbca 2
acaaacaa 1
a 1
bcbb 1
aca 3
ababbcccbcbcabaacac 2
baccabcbaacc 2
cacccacbcc 1
cbcbaaaaacba 2
aacabaaacb 2
bccbbaa 2
aabcbabaaccaacbcccc 2
a 1
aaccacacb 3
bbbbbbbbcbacb 3
abcbcacbbcaacacabac 3
cabcbc 3
bbcbbbcbbbbbaaacba 2
c 2
caaabaaacac 1
bbbaccaccc 1
bbabbbabccbccccbbcc 2
bbcbbaaaaacbccaabb 3
ca 3
cbccba 3
acbb 2
cabcbcaaaaccbabcacac 2
cb 3
ccbaabaabbbac 1
bbabbbbabc 1
abbacccbbcc 1
aa 3
aaaccabacbccbcbbbcbb 3
cbbcabbbcaa 1
acacccbcaabac 3
ccacabcacaaacabc 1
aaccbcaccccaaab 1
cc 2
baabccbacccabccbbaa 2
b 2
accababa 2
cbc 1
bcbb 2
a 3
cccabcbcabbcccc 3
bcbcacbcac 1
acbcaaabb 2
bcccbacc 3
cccbabacabcabba 1
ccaacb 2
cbabbabcbba 1
bccccaccabbaa 2
bbcabba 2
accac 1
abbaaacbabacbaccc 2
cbabaabbcccabcaa 2
caaacab 1
acbbbbccb 1
baacbbcaccacbbaba 2
aabcc 1
cbcbacbcbcaaaaabab 2
cccbbbabbbbacccacaca 3
aabbababcabaababcc 2
b 1
bcbccaccbaaaaaaabc 3
ca 1
cccccbaaccbc 1
abaabbcbabb 1
bbcbabccbbcb 1
cbaababbcccbcacccba 3
aacccbcbaacaacaaba 3
aa 3
cbbbaaabacbbb 2
bc 2
bb 2
bcaaaccabcbbcb 1
aaba 2
cbccab 3
bbaaaabcccaaabc 2
ccca 3
abbccbacacccaaaab 3
acc 2
acbbcbacbcacb 2
aacacbccbaca 2
bcbaaccbbcaaaaaacbb 2
bcacccbbbcc 1
ca 3
aacbacbabccbb 3
bca 2
cbbbccabacacccccb 1
bbabaacb 3
bbccccaacbbaa 3
accbacacaacc 3
cbaaaacacbaabcbc 1
bacbbcbabcabccacbac 3
bbccb 2
babababacbbabcacba 1
bcccbacccbaa 3
abbcbabbbabbbcaa 1
caaaabcbba 3
abaacccbbcabccaaa 1
cbbb 1
aa 1
bac 1
caabaababcaababaca 2
abacac 1
abbbcccb 2
ba 2
b 2
caaa 1
bbabbabbaa 3
cabcacaacaaccbcbcbaa 2
cbbca 1
ccbacccacacccc 3
acb 1
aaaabbcbaaaaaa 2
aabacaaaacacaab 1
cbac 3
acaccbcbaabcc 2
bcbbaabbcaaaaaaabb 1
cbabcc 1
acccabababbaabaaacc 1
aa 1
bcccccba 2
acabaaaaccacc 1
bbababa 1
cabaabbbaacbaccaba 2
aaaaabaccacac 1
bbbcb 2
caccabbcacccbccb 2
ccaab 2
bbacbacc 1
acbcbccbabaacbaaabbc 1
cccaacaacaabcac 3
bbaccab 3
bcabbabaccaabacba 3
cccbacbbccaaca 3
acbaacbaacccccbac 1
ababccccccccbcbabca 2
caaabaaccbabacac 1
baccccccbbccbbbabcca 2
abcabaccab 1
cbcbabcaabcabaacab 2
acabcaababb 3
ccc 1
ab 3
baaabaacbbccbbbb 2
abbacaaabbb 1
cacacbcaabbbc 1
ccbabaaacbaabc 1
bbabcb 1
ccaccbcbcaccacbcbcbc 2
ac 3
bccacba 3
aacacbba 2
ccbbcacaca 3
cabbcaaa 1
bb 1
cacccac 1
cccbc 1
baacba 1
ccbbcccacbaabbcccbc 1
bcabbaabccccab 2
bcaaabbbbaca 1
abbbcbacbaccaba 1
bcaabacb 1
caacccbcbbbac 3
cbbaaacb 1
abacbcac 1
ccc 2
bbbcaca 3
cbccbabaacbcaaaaac 2
cbcabbcabbb 3
abba 2
cbab 2
bcccbbccccaacbbaabb 1
caccaccaccaaacccc 1
bcabccbacbabab 1
cbbabcaacababacc 1
ccabccc 3
bbccbbccaccbccbcb 1
ccbbabccbbbaaab 2
bccbccaabbcbac 3
cbcabb 3
acaaaaa 1
aacabacabaabbb 2
aaccbccb 1
ccbccbccacaacacac 1
bccbbbcacaabcbab 2
cbabbaababcbabaac 3
baccacabbaacbcbcbbbc 1
cbaacaacacac 1
ccaacccac 3
cbcbcbacbccabbccbaa 3
abbcbbcbababcccbb 2
bccacaabcabacab 1
a 2
bac 1
bccbabacbbbcaa 1
bababc 3
ccacccbbcabcca 2
aacc 1
caab 1
aabaccbbacabcbacba 1
aca 1
bbccbabb 1
ccbcccccaccaac 1
cabcbccacccccbc 2
baacabbcbacbaaab 3
bccaabbcaacaac 2
ca 2
accbaac 1
ccccababcabbcba 2
babacaccbbb 2
aaabbbcccbcbcb 3
babbbcbbbcbbbcccca 2
caacbaaabaaa 2
baaabbcb 2
babcbcbcccbcb 2
bcbcbbcabbcaaca 1
abbaaaabaaaa 1
bccccbb 3
cabccbbccbcbca 2
acccaacaaca 3
bacacbacbb 2
bbccacbc 1
bcaacbbcaaccaabcb 2
ccabacacccabbacbccbb 3
ccb 3
cabcababaabcbac 2
accccbacbaccaaaccbc 1
bb 1
abaca 1
cbac 1
cacccacb 1
babbababcbcc 1
ccaaaca 1
aaca 1
bbc 2
babbccacababbac 2
bccbbccbbbbca 2
cbbbbcabcbacbb 2
bacbbacaaaacabbba 1
aabaaccaa 2
abcabcbbaccaabcabb 3
bbaabcacbaaccbacbc 2
cccbbbb 3
abba 3
aaab 3
cabaacccacb 1
bbbaaabcabcaaab 2
cbba 1
baacaaacbbcccbaccbab 2
acbabacccacaccbcbac 3
bccacbcccaaca 3
baaabbaaa 2
ccbbabcccacbbcaabccc 1
aab 3
baaccaaaaccbc 1
cbbabcbacacacaaa 3
baaacbbcaabacabab 2
cabbaabcbaccbcc 3
cbbcacabba 1
bbccaaabcab 2
aaacaacaacbcacacacc 3
cabaabccccbaac 3
aabbccbaaccccac 3
baabcbaabccab 3
baa 2
abacbaaaaccabacbacca 2
aaabccbbbbbcacab 1
bbbaaaacaabc 1
cbaababbabacba 1
cbbcbacacaccb 2
ababbcbac 3
aaaaabbcbabacbcbbc 1
abccbbab 2
abcbcbaccbcaacaccbcc 3
baacbacccaacbcbbbac 1
caac 3
ccccacbaacccca 3
bcccbbbcccabbac 1
abbbccacaccbacbc 2
abacbaccbaa 3
aacbaccab 3
cbba 2
bbcabacbccbab 3
cbbcbbaccca 1
a 1
aaaabcaa 2
acbcb 3
bc 2
bb 3
caabc 3
acbcbca 1
baacccbaccb 1
b 3
ccaacacbbacba 2
cbbcbcbccbaacccacba 2
bcbcccc 1
cccbcaabccabcaca 1
accabc 1
aaba 3
cbcbabcaccccacbabaab 1
aaba 3
aacbaab 2
bcbcccaacca 1
ccbccaccacc 1
acc 1
aacaba 1
a 2
bcacccccc 2
bbcbcc 2
babbbabbbbbcbaba 1
caabbccbaac 2
bbbbcabacbbaaabbb 2
cbabbcbacaacaaabbc 2
aababcacaccabacbccab 3
aabbbababbbcccacbb 3
baca 3
aacca 2
acbccbacaabc 1
acbacb 2
bbcbcacccbaaaa 3
a 3
abbcca 3
accbaac 1
acacbbccbcaaacbcb 3
bcccccacaacaccaa 3
bca 2
ccabcabbcca 1
bcacbcaacaacb 1
baccccccaabbc 3
cbcbbccccbcbcbcb 2
cacb 2
acbbbcbacbcabacabc 2
baacccaccacaaabcaac 3
cbacbbaaa 2
acaabbaac 3
bbccaabbcaaabc 1
cbcbcbaabbaaacbacab 1
cbaacabaacccbca 1
bbcbcacb 2
bcccccaaccbb 2
bccaaabaaaaccacacacb 1
caaabbbcbbc 3
accaabaababcccca 2
bcaaababccabacbbcac 3
cbbabcacabaccacaab 2
ccac 1
cbabbab 1
accaaabcb 2
aabba 2
bbbc 2
bcacaba 2
abcbaccacbac 2
cacacbaaabbaba 1
bcaabccbaaab 3
acaccbcccbabbbbcc 3
babbcabba 3
abacacbb 1
caaaccacaaaaacacaa 2
cababac 3
cbaaabcc 3
caa 3
cbaaccacacabccaa 1
cbabcbb 3
ccbabbbcbba 2
bbbaacaabbabcbcca 2
ccacbcbaabcbbcabaa 2
babbc 3
ccccbcacabbcaaaaab 3
ccbbabbaaaacbb 2
aacbccacccca 2
aaacbcbbabcbbababb 2
caaccbababcbacb 1
abcbcaaabbcccbbab 1
bbaaacbbacacbcc 2
bba 2
bb 3
ccacacbbbbabacbc 1
ababab 2
bbaaacbacbbabc 1
bbbac 1
ccbbabbccbbac 3
bc 1
ababacaccaaccb 3
ccacbabbaabaa 1
cbccabcaacbc 3
ccbcbbaa 2
ccbbbca 1
aabaacaaacbcccacbca 1
acc 2
accbabbcbcaa 2
cccbbabbcc 1
cbaaaacacaababcc 3
bcbbaabbacaaaccbaa 1
abcabaaacaabcbaccab 1
ccbcbacbbbc 1
aacc 1
baaca 3
ca 2
aacabab 3
bb 2
acabbbbbcab 1
cacbaaccccb 2
cccbcaccabbcaacbabca 1
cacccbcabaaabaccbcba 2
ccabbcbaaacaba 2
cbbacabaaccbababbaa 2
cccbcccaacacbbbacac 1
bbabbabbbccabab 3
bcbabbaaaaccaaaac 3
c 3
cbcabc 1
bbbbacbaabbbbab 2
babcbaaccba 2
aaaaccccaccbcaa 1
ccacbab 2
bbababbbbacbcaac 2
b 3
abacbcccbba 3
baa 2
aaacbaccbabacb 3
bbaaaacacaccabbbbbca 1
bbabccaacaabbca 1
cacbbaabba 1
bbbcacbbbbbaabbc 3
bbcbaccccaca 1
acabacaabaacaacbbbc 1
cbbb 3
b 1
c 1
aacbbab 1
ababccbabaaccaaac 1
ccab 3
accaabbcccabca 3
acbbabcacaababcaac 1
cbbcbaaccaaacbbbcc 2
aaba 2
bcabccbbacbabbcaccbb 1
bcaccba 1
accbcacbacccaacc 1
ababccbbccabbccbc 2
cbbcb 1
accbcaccccbabaccbcc 2
ccb 3
cbbcaabcbccb 2
abcabaabbaabcaaa 2
cbbbaaacabc 3
caabbca 2
cbaccbcababbbaccbbc 1
acaaacbbabab 2
cbb 1
abaaccaaaaaaccbcba 2
baacaababacbbccaabb 3
aaccca 2
bcbbcbca 2
bacbb 1
bbcbbaacbbaaccc 3
bcaacbabc 1
bccbabaacbacabbbcb 2
cacbbaaaac 1
bccbccacacccbccca 2
aabcccbcacbbbabaca 2
bbbbbcacacbbacca 1
baab 1
bcaab 3
bccbbbba 1
bcbccaacaaaaaca 1
acacaacbaccbcacacaba 2
aababaabaaaacabbca 3
acaacacabbbcbbcb 2
accaabcacbaaacb 1
cbc 1
cbbbbbcaabbaccbabc 2
accaaabbbcaaccaaba 3
cccabcbcacccababbacb 1
cbaccbbcabaccbc 1
bcaacaacbbc 3
caacabcbbaa 1
aaccbccbaaabbaa 1
cacc 3
bcbaccbbbbbacbcab 1
cbabacaa 3
ccbbcccabbb 3
babcbba 2
acacbcaaccbca 1
bcaacac 2
abbcaaacacbcba 2
babca 2
c 3
babcaacccbaaabca 1
abcbbccaaaabcabcaaa 2
accbcaabaccabcccaaaa 2
aacbbccabbabac 3
abacacaacbbba 2
c 1
abbbcabaabbcc 1
cbbcaccccbbaaacaccaa 3
baaaccb 3
ccaaabb 3
cca 2
abcccabca 2
babcaacbcabbcababa 3
bbccababccbaab 1
acabccccbca 2
bcaabcccabaccabcbbc 3
bcbbabaaabaaaaaa 1
baabaa 1
bcacbcabaccba 1
baccc 3
abcaccacabcbc 3
acbacaabcccabbc 1
abcacbcbcbacbca 2
bccbcaaacabba 2
caacbacbbac 3
bccba 2
aabccaca 2
aacbabbaa 2
acababcccca 2
babaccccababcbb 2
abbbabb 3
ccccaacccac 3
ccacbbcac 1
cbb 3
bbbbbb 2
babbcccccccbb 1
bac 2
ccab 1
b 3
bbbbcabacb 3
abcbcbbaaca 1
ba 2
abaccbc 2
baabcaaaabaabcccbac 3
cbabcaaababccbb 1
cabcbab 1
bbbaabacacbcbb 1
ccabcccbacabcc 1
accbbccaabaabcbcba 2
bbcabcccabab 3
ccccbbcbccc 1
bbcaaaacbbacbcbb 3
cbbbaabaabaac 1
abbacccabbcaabb 1
aaaacabaacaaabcbb 3
bacccbcbbcac 2
cbacc 2
bbabbcccbb 2
acccabbcb 1
c 2
babcccaccaaabbcaa 2
aacabbaabcbca 1
abbbab 3
acccacbccbac 1
cbccbaccacaaa 1
aabcbccccbaab 3
bbacbbca 1
ccaabcbbbcabccab 3
bc 3
aaccaacbcbcb 2
bacccabcbbccbacbcca 2
baaaacbccaabbabbca 1
accbaca 1
caccaacbb 3
caa 2
ccabababababacc 1
acbacabbaaacbccc 3
baaa 1
bcbcbaaccbac 1
bbacababbaccbcabca 1
acccc 3
acbacbcb 3
abbcbbca 3
bacbabbbcccca 2
bbbbc 2
cabc 2
bbcbccab 2
acac 2
bbbcaccaaaccbbaacba 2
ccccbaccbcac 1
bbbccaccbcbcbbca 2
cbcccaacccbca 1
aaabbcccbabbacbcb 3
bbcccccccbbbbbcbbb 2
aab 3
abcabbabac 3
acccabcabbcabaabcccb 1
c 3
aabbcabccbbbcc 3
bbacccaccccaaaaa 3
abbcccbababbc 1
aababaaabcaaccbaabb 1
aacbacbab 3
bcacbc 3
abcbc 1
bccbcbacbbccccacc 3
cccaab 1
bbcccabbc 3
c 3
accaabacbabaccccabaa 3
acbbcaa 3
bbbaaabaabb 3
babccbbabaaabccba 3
acacbbaacccccca 2
abb 1
cbcacaabcbcacabaa 1
aabbaa 3
accacacbacbaaba 2
b 2
bbacccbbccabccbaba 1
cbcbbbbbcbbabbcaabcb 2
cabaaabaa 3
bbcbaccbbaabbaca 2
cabcacbaaca 2
cbbcabcac 3
baabbcbbbcabcc 3
aabbbccaaabaacabb 2
ac 1
baccacacacbccaabbaca 1
bcbacbbabcbc 1
bcaccaacbbccab 2
cc 1
aacc 1
babcb 2
aababaaabbcbabcabac 3
acababbcaaaaabbc 2
cabccccbbacccaccb 1
ccaaaabaaab 2
bbaacabaaccacabacbcb 3
abbbca 2
baccbcabcbcbbacabab 2
acbaaba 3
aacaacbacaabb 2
bcbaabbbcbb 3
cbbbacccababaccabc 3
ccbaacaacacc 2
acbbabaa 1
bccbabaccc 2
cbbabaaaca 3
acc 1
ac 2
bcbb 3
babbbabacb 3
abbbba 3
ccbaa 1
abaaaabcccacbbb 1
bbbccbcabb 3
cc 3
ca 2
bcbcaccccbcccbbaabac 1
abaccacbacbbbbaaaa 3
bbbbcc 1
cab 2
cbabca 3
cbbaacbcbbcb 2
cbacaaac 1
abb 1
babcacbccbcab 3
abcb 2
abacbccaabcbbca 2
bbbcabbcccaaa 1
abccabcaabbaaba 2
ccacaaccbac 1
cbabbbcccbacbbcbabc 2
ccbbbaabab 1
bbcaababccacacc 2
abbabcbaacaacbcabb 2
cbcb 1
acacbcca 3
bac 2
cbbacaabccaaaac 1
bacaabbaccabbbbccbca 3
bacaabccaabbcabbcaa 1
abaccbcccaaac 3
cbcccaabcb 2
ba 2
ccbcbababcbaa 2
ca 3
caacaccacabcbb 2
bbcbbabb 1
bbccaaabc 3
a 2
bacbb 2
acabccaaacbbcbcbaac 1
bacabacccb 3
a 1
ccbabcbcbbacbbaccbcb 3
bcacabcccc 2
aabcaba 3
bcaababcbcb 1
ccabbaccabaab 3
ba 3
ccccbacbabcaaccabc 3
cbbccabba 3
baaccababcb 2
caaabb 3
ab 2
ababbb 2
acccbabccaabbbccaac 3
abacbbcaccacac 1
b 3
bcaccbcabcbbcaacba 1
abaacac 3
ccbaaac 3
cbccabcbaa 3
cbbaaabbc 3
abababaccabbaccaabcc 1
ccaccbccbcbaaabccbc 2
cabbcbaabcbbcaaba 1
cb 1
c 2
caabcbcbbca 3
cbbac 3
cccbcaabbbbcabb 3
caacaa 2
bbccbacaaaabcabcabab 3
b 2
aaccbbcbc 2
aaa 2
bcbcaccbcbacbaccbaab 1
a 1
cbcbabbcacbaa 1
cbccb 2
caaacabb 2
acaababbcbbccc 3
cbbbbcbbca 3
bbabcbabbccaccca 1
bbcabaacabbbcb 2
cb 1
ba 3
aabcbcaaacaccbbbc 3
bbacbacccbcaa 1
acabaa 2
abcccacacbcac 2
bbacbbbbaaacbab 2
bbca 2
acbbcbbca 2
aacba 3
bbcbb 2
bccbaabbc 1
aaabcbb 1
cabaccccacabb 2
acc 3
cacbcbabbbca 2
baacbb 3
bcbcccac 3
aaacabbacbaabbaac 1
ba 3
cabccabbbabc 1
cacabcaaabb 2
baaababccccacbcabaa 3
cabcbbcbbaabacabba 1
caaacacbabb 1
ccabaccbbaacabcbbb 1
bcacccbaabbbbcc 2
ababbbaaccc 2
baacaaabccaacbac 2
acbaababbcbbccba 1
aa 2
c 3
cbccbbcbcaab 3
bbbcababaacaabacaaaa 2
cbacabacccaaaacc 2
ccabaaaaaaabc 3
abcabaaaaccaacc 3
baa 3
babcacbccaaacc 3
cccab 3
cb 3
aabbaaabcabacababaab 3
aaacaaaccaaab 1
acbcbacaacaacb 2
cabacacaccbbc 2
cbbacacaccaccccbbba 1
bcbbbb 2
ccba 3
bbcccccaccbcabbaaa 1
abaabbabababcca 2
cba 1
ccb 2
a 1
3000000000
```

```expected hidden
10488 35492
```
:::
