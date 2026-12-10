---
title: Hashing Patterns
summary: The four ways hash maps show up in interviews - complement lookup, frequency maps, grouping by a canonical key, and rolling hashes - plus what to say about worst cases, collisions, iteration order and hashing custom keys in C++.
---

"Can we do better with a hash map?" is the single most common optimization in coding interviews. A hash
map trades `O(n)` memory for `O(1)` average lookups, and almost every use falls into one of four shapes.

## 1. Complement lookup

*"Find two elements that sum to `t`."* For each element `x`, the partner it needs is `t - x`. Instead of
searching for it (`O(n)`), remember every value seen so far and **look the complement up**:

```cpp run
#include <iostream>
#include <unordered_map>
#include <vector>

// Returns indices (i, j), i < j, with a[i] + a[j] == t and the smallest possible j, or (-1, -1).
std::pair<int, int> twoSum(const std::vector<long long>& a, long long t) {
    std::unordered_map<long long, int> indexOf;     // value -> first index where it appeared
    for (int j = 0; j < static_cast<int>(a.size()); ++j) {
        if (auto it = indexOf.find(t - a[j]); it != indexOf.end()) return {it->second, j};
        indexOf.emplace(a[j], j);                    // emplace doesn't overwrite: keeps the first index
    }
    return {-1, -1};
}

int main() {
    auto [i, j] = twoSum({2, 7, 11, 15}, 9);
    std::cout << i << ' ' << j << '\n';
    auto [k, l] = twoSum({3, 3}, 6);
    std::cout << k << ' ' << l << '\n';
    auto [m, n] = twoSum({1, 2}, 7);
    std::cout << m << ' ' << n << '\n';
}
```

```output
0 1
0 1
-1 -1
```

Note the order: look up **before** inserting the current element, so an element can't pair with itself
(`{3}` with `t = 6` must fail), but two equal elements at different positions can pair.

Interview follow-ups: "the array is sorted" (two pointers, `O(1)` space), "count all pairs" (add the
complement's count instead of returning), "three numbers" (fix one, two-sum the rest).

## 2. Frequency maps

Counting occurrences answers "is `s` an anagram of `t`?", "first non-repeating character", "can the
ransom note be built from the magazine?". For a small alphabet, an `int count[26]` or `std::array` is
faster and simpler than a map, and comparing two arrays with `==` is one line.

## 3. Grouping by a canonical key

*"Group the words that are anagrams of each other."* Two words belong together exactly when some
**canonical form** of them is equal. Choose the key, and the grouping is a `map<key, vector<word>>`:

| Group by... | Canonical key |
| --- | --- |
| anagram | the sorted letters (`"eat"` → `"aet"`), or the 26 letter counts |
| same letter pattern (`"egg"` ~ `"add"`) | index of first occurrence of each letter (`"egg"` → `0,1,1`) |
| same shape under shifting (`"abc"` ~ `"xyz"`) | differences between consecutive letters mod 26 |
| same set of characters | a 26-bit mask |
| points on the same line through the origin | the reduced fraction `(dy/g, dx/g)` with a fixed sign |

Saying "I'll define a canonical key" out loud is itself a strong signal: it shows you recognize the
pattern, not just this problem.

## Hash sets for "does it exist?"

The **longest consecutive sequence** problem (*"length of the longest run of consecutive integers in an
unsorted array, in `O(n)`"*) is a classic hash-set problem. Sorting is `O(n log n)`; the trick is to start
counting only at values whose predecessor is absent, so every run is walked once:

```cpp run
#include <algorithm>
#include <iostream>
#include <unordered_set>
#include <vector>

int longestConsecutive(const std::vector<int>& a) {
    std::unordered_set<long long> present(a.begin(), a.end());
    int best = 0;
    for (long long x : present) {
        if (present.count(x - 1)) continue;          // not the start of a run
        int len = 1;
        while (present.count(x + len)) ++len;
        best = std::max(best, len);
    }
    return best;
}

int main() {
    std::cout << longestConsecutive({100, 4, 200, 1, 3, 2}) << '\n';
    std::cout << longestConsecutive({0, 3, 7, 2, 5, 8, 4, 6, 0, 1}) << '\n';
    std::cout << longestConsecutive({}) << '\n';
}
```

```output
4
9
0
```

The iteration order of the `unordered_set` is unspecified, but the *answer* doesn't depend on it: that is
the kind of reasoning to say out loud when you iterate an unordered container.

## 4. Rolling hashes

To compare many substrings of length `k`, hashing each one from scratch costs `O(k)`. A **rolling hash**
updates the hash of the window in `O(1)` as it slides: remove the leaving character's contribution, shift,
add the entering one. Rabin-Karp string matching is built on this; the **Algorithms** track (module 7)
covers polynomial hashing and collision probabilities.

In interviews, the cleanest rolling hash is an **exact encoding**: when the alphabet is tiny, a window fits
in a machine word with no collisions at all. DNA has 4 letters, 2 bits each, so any window of up to 32
letters is a unique 64-bit number:

```cpp run
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string s = "ACGTTGCA";
    int k = 3;
    auto code = [](char c) { return c == 'A' ? 0 : c == 'C' ? 1 : c == 'G' ? 2 : 3; };
    std::uint64_t mask = (1ULL << (2 * k)) - 1, h = 0;
    for (int i = 0; i < static_cast<int>(s.size()); ++i) {
        h = ((h << 2) | code(s[i])) & mask;          // shift in the new letter, drop the oldest
        if (i >= k - 1) std::cout << s.substr(i - k + 1, k) << " -> " << h << '\n';
    }
}
```

```output
ACG -> 6
CGT -> 27
GTT -> 47
TTG -> 62
TGC -> 57
GCA -> 36
```

## What to say about hash maps in C++

- **Average vs worst case.** `O(1)` is the average. Adversarial inputs can force collisions and `O(n)`
  per operation (anti-hash tests on competitive judges target `std::unordered_map`'s known hash for
  integers). Mention it, and that `std::map` (`O(log n)` guaranteed) is the safe fallback.
- **Iteration order** is unspecified and differs between standard libraries. Never print in it; sort or use
  `std::map` when order matters.
- **Custom keys.** `std::unordered_map<std::pair<int,int>, int>` doesn't compile: there is no
  `std::hash` for pairs. Encode the pair into one 64-bit integer (`1LL * x * BIG + y`), use `std::map`, or
  write a hash functor.
- **Reserve** with `m.reserve(n)` when you know the size, to avoid rehashing.

```cpp compile-error
#include <unordered_map>
#include <utility>

int main() {
    std::unordered_map<std::pair<int, int>, int> grid;   // error: no std::hash<std::pair<int, int>>
    grid[{1, 2}] = 3;
}
```

:::quiz
"Return `true` if any value appears at least twice in the array." What is the expected best answer in an
interview?

- [ ] Compare every pair: `O(n²)` time, `O(1)` space
- [x] Insert into a hash set and stop at the first value already present: `O(n)` average time, `O(n)` space; or sort for `O(n log n)` time and `O(1)` extra space
- [ ] Use a frequency array of size 2³²
- [ ] Binary search each element

The interviewer is checking whether you can state the time/space trade-off between hashing and sorting.
:::

:::quiz
Which key correctly groups `"abc"`, `"bcd"` and `"xyz"` together, but not `"acb"`?

- [ ] The sorted letters
- [ ] The set of letters as a bitmask
- [x] The differences between consecutive letters, mod 26
- [ ] The length of the word

All three shifted strings have differences `(1, 1)`. `"acb"` has `(2, 25)`. Sorted letters would group
`"abc"` with `"acb"` and not with `"bcd"`.
:::

## How to recognize this pattern

- "Find a pair / partner such that..." and the partner is determined by the element → complement lookup.
- "Anagram", "permutation of", "same characters", "most frequent", "first unique" → frequency counts.
- "Group", "bucket", "classify", "are these equivalent" → canonical key + map.
- "Exists?", "seen before?", "in `O(n)`" with no sortedness → hash set.
- "Repeated substring", "compare many substrings" → rolling hash (or exact encoding for small alphabets).

## Exercises

:::exercise Two sum, earliest pair {easy}
**Input:** `n` and `t` (`2 ≤ n ≤ 10⁵`, `|t| ≤ 2·10⁹`), then `n` integers (`|a[i]| ≤ 10⁹`).

**Output:** `i j` (0-based, `i < j`, `a[i] + a[j] = t`) where `j` is as **small** as possible and, for that
`j`, `i` is as small as possible; or `none`.

**Examples:** `4 9` / `2 7 11 15` prints `0 1`. `5 6` / `3 1 3 5 3` prints `0 2`.

One pass with a map from value to its first index. Use `long long` for `t - a[j]`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    long long t;
    std::cin >> n >> t;
    std::vector<long long> a(n);
    for (auto& x : a) std::cin >> x;
    for (int i = 0; i < n; ++i)
        for (int j = i + 1; j < n; ++j)
            if (a[i] + a[j] == t) {
                std::cout << i << ' ' << j << '\n';
                return 0;
            }
    std::cout << "none\n";
}
```

```cpp solution
#include <iostream>
#include <unordered_map>
#include <vector>

int main() {
    int n;
    long long t;
    std::cin >> n >> t;
    std::vector<long long> a(n);
    for (auto& x : a) std::cin >> x;
    std::unordered_map<long long, int> firstIndex;
    for (int j = 0; j < n; ++j) {
        if (auto it = firstIndex.find(t - a[j]); it != firstIndex.end()) {
            std::cout << it->second << ' ' << j << '\n';
            return 0;
        }
        firstIndex.emplace(a[j], j);
    }
    std::cout << "none\n";
}
```

```hint
The starter is a correct brute force, but it finds the pair with the smallest `i`, not the smallest `j`.
Scanning `j` from left to right and looking back with a map finds the smallest `j` first.
```

```checks
must unordered_map|\bmap\s*< :: Use a hash map (or std::map) for the complement lookup.
```

```stdin
4 9
2 7 11 15
```

```expected
0 1
```

```stdin
5 6
3 1 3 5 3
```

```expected
0 2
```

```stdin
6 10
1 4 6 5 5 9
```

```expected hidden
1 2
```

```stdin
3 4
2 1 1
```

```expected hidden
none
```

```stdin
3 -2000000000
-1000000000 5 -1000000000
```

```expected hidden
0 2
```
:::

:::exercise Group anagrams {medium}
**Input:** `n` (`1 ≤ n ≤ 10⁴`), then `n` lowercase words (each 1-100 letters; words may repeat).

**Output:** one line per group of anagrams. Within a line, the words are sorted alphabetically and
separated by single spaces (repeats included). Lines are ordered by their first word.

**Example:** `eat tea tan ate nat bat` prints

```text
ate eat tea
bat
nat tan
```

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> words(n);
    for (auto& w : words) std::cin >> w;
    for (const auto& w : words) std::cout << w << '\n';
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
    std::map<std::string, std::vector<std::string>> groups;   // canonical key -> words
    for (int i = 0; i < n; ++i) {
        std::string w;
        std::cin >> w;
        std::string key = w;
        std::sort(key.begin(), key.end());
        groups[key].push_back(w);
    }
    std::vector<std::vector<std::string>> lines;
    for (auto& [key, words] : groups) {
        std::sort(words.begin(), words.end());
        lines.push_back(words);
    }
    std::sort(lines.begin(), lines.end());   // vectors compare lexicographically: by first word first
    for (const auto& line : lines) {
        for (std::size_t i = 0; i < line.size(); ++i) std::cout << (i ? " " : "") << line[i];
        std::cout << '\n';
    }
}
```

```hint
The key is the word with its letters sorted. Don't print the groups in key order: `"aet"` < `"abt"` is
false, yet the spec orders lines by their first **word**. Sort the finished lines.
```

```stdin
6
eat tea tan ate nat bat
```

```expected
ate eat tea
bat
nat tan
```

```stdin
1
a
```

```expected
a
```

```stdin
7
listen silent enlist google banana silent gogole
```

```expected hidden
banana
enlist listen silent silent
gogole google
```

```stdin
5
ba ab ba c ab
```

```expected hidden
ab ab ba ba
c
```
:::

:::exercise Repeated DNA sequences {hard}
A DNA string uses the letters `A C G T`. Find every distinct substring of length `k` that occurs **more
than once** (occurrences may overlap).

**Input:** either `k` and the string, or the line `gen n k seed`, in which case the string has length `n`
and `s[i] = "ACGT"[next() % 4]` for `i = 0..n-1` with the track's splitmix64 `next()`.
`1 ≤ k ≤ 31`, `1 ≤ |s| ≤ 2·10⁵`.

**Output:** the number of such substrings, then the first `min(count, 5)` of them in lexicographic order,
one per line.

**Example:** `k = 10`, `AAAAACCCCCAAAAACCCCCCAAAAAGGGTTT` prints `2`, `AAAAACCCCC`, `CCCCCAAAAA`.

Use an exact 2-bit rolling code (`A=0, C=1, G=2, T=3`): a window of up to 31 letters is a unique 62-bit
number, so there are no collisions. A bonus insight: with that letter order, comparing codes compares the
strings lexicographically.

**Follow-up:** What if the alphabet were all 26 letters and `k` up to 10⁵? (Polynomial hashing modulo a
large prime, double hashing or verifying candidates, and the collision discussion.)

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string first, s;
    int k;
    std::cin >> first;
    if (first == "gen") {
        std::uint64_t n, state;
        std::cin >> n >> k >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (std::uint64_t i = 0; i < n; ++i) s += "ACGT"[next() % 4];
    } else {
        k = std::stoi(first);
        std::cin >> s;
    }
    std::cout << 0 << '\n';
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string first, s;
    int k;
    std::cin >> first;
    if (first == "gen") {
        std::uint64_t n, state;
        std::cin >> n >> k >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (std::uint64_t i = 0; i < n; ++i) s += "ACGT"[next() % 4];
    } else {
        k = std::stoi(first);
        std::cin >> s;
    }
    auto code = [](char c) -> std::uint64_t { return c == 'A' ? 0 : c == 'C' ? 1 : c == 'G' ? 2 : 3; };
    std::uint64_t mask = (1ULL << (2 * k)) - 1, h = 0;
    std::vector<std::uint64_t> windows;
    for (int i = 0; i < static_cast<int>(s.size()); ++i) {
        h = ((h << 2) | code(s[i])) & mask;
        if (i >= k - 1) windows.push_back(h);
    }
    // Sorting the codes groups equal windows together and orders them lexicographically.
    std::sort(windows.begin(), windows.end());
    std::vector<std::uint64_t> repeated;
    for (std::size_t i = 0; i + 1 < windows.size(); ++i)
        if (windows[i] == windows[i + 1] && (repeated.empty() || repeated.back() != windows[i]))
            repeated.push_back(windows[i]);
    std::cout << repeated.size() << '\n';
    for (std::size_t r = 0; r < repeated.size() && r < 5; ++r) {
        std::string out(k, 'A');
        for (int i = k - 1; i >= 0; --i) out[i] = "ACGT"[(repeated[r] >> (2 * (k - 1 - i))) & 3];
        std::cout << out << '\n';
    }
}
```

```hint
Keep `h` = the code of the last `k` letters: `h = ((h << 2) | code) & mask` with `mask = 2^(2k) - 1`.
Collect the codes of all windows, then sort them (or count them in a hash map, then sort the repeated ones).
```

```hint
Decoding: the letter at position `i` of the window is in bits `2(k-1-i)` and `2(k-1-i)+1` of the code.
```

```stdin
10 AAAAACCCCCAAAAACCCCCCAAAAAGGGTTT
```

```expected
2
AAAAACCCCC
CCCCCAAAAA
```

```stdin
10 AAAAAAAAAAAAA
```

```expected
1
AAAAAAAAAA
```

```stdin
5 ACGT
```

```expected hidden
0
```

```stdin
1 TGCAATGC
```

```expected hidden
4
A
C
G
T
```

```stdin
gen 200000 9 11
```

```expected hidden
46623
AAAAAAACT
AAAAAACAT
AAAAAACCG
AAAAAACGT
AAAAAACTC
```

```stdin
31 TACGTTGCAACGGTACCAGTTAGCATGCATGCAAAGTACGTTGCAACGGTACCAGTTAGCATGCATGCAAAGTG
```

```expected hidden
7
ACGTTGCAACGGTACCAGTTAGCATGCATGC
CGTTGCAACGGTACCAGTTAGCATGCATGCA
GCAACGGTACCAGTTAGCATGCATGCAAAGT
GTTGCAACGGTACCAGTTAGCATGCATGCAA
TACGTTGCAACGGTACCAGTTAGCATGCATG
```
:::
