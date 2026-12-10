---
title: String Manipulation
summary: Interview string problems in C++ - character classification without undefined behavior, splitting and parsing with streams, building strings in linear time, palindromes with two pointers and expansion around centers, and anagram windows with letter counts.
---

String questions are popular in phone screens because they are short to state and full of edge cases:
spaces, case, punctuation, empty input. Most of them reduce to the patterns you already know (two
pointers, windows, counting), plus a little C++ string fluency that this lesson collects.

## C++ string fluency

**Characters.** `std::isalnum`, `std::isalpha`, `std::isdigit`, `std::tolower` (from `<cctype>`) take an
`int` that must be representable as `unsigned char` or be `EOF`. Passing a plain `char` with a negative value
(any non-ASCII byte on most platforms) is undefined behavior. Cast first:

```cpp
bool ok = std::isalnum(static_cast<unsigned char>(c));
char lower = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
```

**Letters as indices.** For lowercase input, `c - 'a'` is `0..25`: an index into a `count[26]` array.
Comparing two such arrays with `std::array::operator==` checks "same letters" in one expression.

**Splitting.** An `std::istringstream` splits on any run of whitespace, which also discards leading and
trailing spaces. `std::getline(stream, piece, ',')` splits on a delimiter and keeps empty pieces.

**Building output.** Append with `+=` or `push_back` (amortized `O(1)`); never `s = s + x` or
`s.insert(0, ...)` in a loop (each is `O(length)`). Reverse with `std::reverse` or the reverse-iterator
constructor `std::string(s.rbegin(), s.rend())`.

**Views.** `std::string_view` (C++17) is a pointer and a length: `substr` on a view is `O(1)` and copies
nothing. It must not outlive the string it points into.

```cpp run
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string line = "  the sky   is blue  ";
    std::istringstream in(line);
    std::vector<std::string> words;
    for (std::string w; in >> w;) words.push_back(w);
    std::string out;
    for (auto it = words.rbegin(); it != words.rend(); ++it) {
        if (!out.empty()) out += ' ';
        out += *it;
    }
    std::cout << '[' << out << "]\n";

    std::istringstream csv("a,,b,");
    for (std::string piece; std::getline(csv, piece, ',');) std::cout << '<' << piece << '>';
    std::cout << '\n';
}
```

```output
[blue is sky the]
<a><><b>
```

Notice that `getline` with a delimiter produced the empty field between the two commas but **not** a final
empty field after the trailing comma: a classic parsing surprise worth mentioning when you split CSV-like
input in an interview.

## Palindromes

**Checking** is two pointers from the ends. The interview version usually adds "consider only alphanumeric
characters and ignore case", so the pointers skip characters:

```cpp run
#include <cctype>
#include <iostream>
#include <string>

bool isPalindrome(const std::string& s) {
    int i = 0, j = static_cast<int>(s.size()) - 1;
    auto alnum = [&](int k) { return std::isalnum(static_cast<unsigned char>(s[k])) != 0; };
    auto lower = [&](int k) { return std::tolower(static_cast<unsigned char>(s[k])); };
    while (i < j) {
        if (!alnum(i)) { ++i; continue; }
        if (!alnum(j)) { --j; continue; }
        if (lower(i) != lower(j)) return false;
        ++i;
        --j;
    }
    return true;
}

int main() {
    std::cout << std::boolalpha << isPalindrome("A man, a plan, a canal: Panama") << ' '
              << isPalindrome("race a car") << ' ' << isPalindrome(" ") << '\n';
}
```

```output
true false true
```

**Finding** palindromic substrings uses **expansion around centers**: every palindrome has a center, either
a character (odd length) or a gap between two characters (even length). There are `2n - 1` centers; expand
from each while the ends match. `O(n²)` time, `O(1)` space, and it is the expected interview answer for
"longest palindromic substring" (Manacher's `O(n)` algorithm, in the **Algorithms** track, module 7, is a
bonus few interviewers require).

```cpp run
#include <iostream>
#include <string>

std::string longestPalindrome(const std::string& s) {
    int n = static_cast<int>(s.size()), bestStart = 0, bestLen = n ? 1 : 0;
    for (int center = 0; center < 2 * n - 1; ++center) {
        int lo = center / 2, hi = lo + center % 2;     // odd centers: lo == hi; even: hi = lo + 1
        while (lo >= 0 && hi < n && s[lo] == s[hi]) { --lo; ++hi; }
        int len = hi - lo - 1;
        if (len > bestLen) { bestLen = len; bestStart = lo + 1; }
    }
    return s.substr(bestStart, bestLen);
}

int main() {
    std::cout << longestPalindrome("babad") << ' ' << longestPalindrome("cbbd") << ' '
              << longestPalindrome("forgeeksskeegfor") << '\n';
}
```

```output
bab bb geeksskeeg
```

## Anagrams

Two strings are anagrams when their letter counts are equal. To find every anagram of `p` inside `s`, slide
a **fixed window** of length `|p|` over `s` and keep the window's counts up to date: one letter enters, one
leaves. Comparing two 26-element arrays per step is `O(26 · n)`, fine; the refinement interviewers like is
to maintain the number of letters whose counts currently match, making each step `O(1)`.

## Parsing

Parsing questions (*"compare version strings"*, *"decode `3[a2[c]]`"*, *"evaluate an expression"*) are about
handling the grammar precisely. Write down the grammar or the rules before coding, walk an index through
the string with a small helper for each token type, and test the empty and degenerate cases. Nested
grammars need a stack or recursion (module 3).

:::quiz
What does this print?

```cpp
std::string s = "abc";
std::string t;
for (char c : s) t = c + t;
std::cout << t << ' ' << t.size();
```

- [x] `cba 3`
- [ ] `abc 3`
- [ ] `cba 6`
- [ ] It does not compile: `char + std::string`

`c + t` is valid (`operator+(char, const std::string&)`) and prepends. The result is right, but each
iteration copies the whole string: `O(n²)` overall.
:::

:::quiz
Which approach finds every start index of an anagram of `p` (length `m`) in `s` (length `n`) in
`O(n)` time for a fixed alphabet?

- [ ] Sort every substring of length `m` and compare with sorted `p`
- [x] Slide a window of length `m`, updating letter counts as one letter enters and one leaves
- [ ] Generate all permutations of `p` and search for each
- [ ] Use a variable-size window that grows until it contains all letters of `p`

Sorting each window is `O(n · m log m)` and permutations are `O(m!)`. The window has a fixed size, so it is
a fixed sliding window over counts.
:::

## How to recognize this pattern

- "Palindrome" + check → two pointers from the ends; + "longest / count substrings" → expand around centers.
- "Anagram", "permutation of `p` inside `s`" → fixed window + letter counts.
- "Ignoring case / non-alphanumeric" → skip in the two-pointer loop, with `unsigned char` casts.
- "Reverse words", "split", "normalize spaces" → `std::istringstream` or a manual index walk; mention the
  `O(1)`-extra-space version (reverse the whole string, then each word) if asked.
- Nested brackets in the input → a stack or recursive descent (module 3).

## Exercises

:::exercise Reverse the words {easy}
**Input:** one line containing words separated by any number of spaces, possibly with leading or trailing
spaces (it may also contain no words at all).

**Output:** the words in reverse order, separated by single spaces, with no leading or trailing spaces.

**Example:** `"  the sky   is blue  "` prints `blue is sky the`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    std::getline(std::cin, line);
    std::cout << line << '\n';
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string line;
    std::getline(std::cin, line);
    std::istringstream in(line);
    std::vector<std::string> words;
    for (std::string w; in >> w;) words.push_back(w);
    for (int i = static_cast<int>(words.size()) - 1; i >= 0; --i)
        std::cout << words[i] << (i ? " " : "");
    std::cout << '\n';
}
```

```stdin
  the sky   is blue  
```

```expected
blue is sky the
```

```stdin
hello
```

```expected
hello
```

```stdin
   
```

```expected hidden

```

```stdin
a good   example
```

```expected hidden
example good a
```
:::

:::exercise Palindrome after one deletion {medium}
**Input:** several lines, each a lowercase string of length `1` to `10⁵`.

**Output:** for each line, `yes` if the string is a palindrome or becomes one after deleting **at most one**
character, otherwise `no`.

**Examples:** `aba` → `yes`; `abca` → `yes` (delete `b` or `c`); `abc` → `no`.

Use two pointers. At the first mismatch `s[i] != s[j]`, the only two candidates are deleting `s[i]` or
deleting `s[j]`: check whether `s[i+1..j]` or `s[i..j-1]` is a palindrome. `O(n)` per line; trying every
deletion is `O(n²)` and too slow for `10⁵`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string s;
    while (std::getline(std::cin, s)) {
        std::cout << "yes\n";
    }
}
```

```cpp solution
#include <iostream>
#include <string>

bool isPal(const std::string& s, int i, int j) {
    while (i < j)
        if (s[i++] != s[j--]) return false;
    return true;
}

bool almostPalindrome(const std::string& s) {
    int i = 0, j = static_cast<int>(s.size()) - 1;
    while (i < j && s[i] == s[j]) {
        ++i;
        --j;
    }
    return i >= j || isPal(s, i + 1, j) || isPal(s, i, j - 1);
}

int main() {
    std::string s;
    while (std::getline(std::cin, s)) std::cout << (almostPalindrome(s) ? "yes" : "no") << '\n';
}
```

```hint
Don't decide which side to delete by peeking at the next character: both deletions can match the next
pair and only one of them may work all the way through. Check both remaining substrings.
```

```stdin
aba
abca
abc
```

```expected
yes
yes
no
```

```stdin
a
ab
eccer
```

```expected
yes
yes
yes
```

```stdin
deeee
ebcbbececabbacecbbcbe
abcdea
abccbxa
cbbcc
abcxyba
```

```expected hidden
yes
yes
no
yes
yes
no
```
:::

:::exercise Anagram positions {medium}
**Input:** two lowercase strings `s` and `p` on one line (`1 ≤ |s|, |p| ≤ 10⁵`).

**Output:** the 0-based start indices of every substring of `s` that is an anagram of `p`, in increasing
order separated by spaces, or `none`.

**Examples:** `cbaebabacd abc` prints `0 6`; `abab ab` prints `0 1 2`.

Slide a window of length `|p|` with letter counts. `O(|s| + |p|)` with a matched-letters counter, or
`O(26 · |s|)` comparing count arrays: both are fine.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string s, p;
    std::cin >> s >> p;
    std::cout << "none\n";
}
```

```cpp solution
#include <array>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string s, p;
    std::cin >> s >> p;
    std::array<int, 26> need{}, have{};
    for (char c : p) ++need[c - 'a'];
    std::vector<int> starts;
    int m = static_cast<int>(p.size());
    for (int i = 0; i < static_cast<int>(s.size()); ++i) {
        ++have[s[i] - 'a'];
        if (i >= m) --have[s[i - m] - 'a'];
        if (i >= m - 1 && have == need) starts.push_back(i - m + 1);
    }
    if (starts.empty()) {
        std::cout << "none\n";
        return 0;
    }
    for (std::size_t i = 0; i < starts.size(); ++i) std::cout << (i ? " " : "") << starts[i];
    std::cout << '\n';
}
```

```hint
`std::array<int, 26>` supports `==`, so comparing the window's counts with `p`'s counts is one expression.
```

```stdin
cbaebabacd abc
```

```expected
0 6
```

```stdin
abab ab
```

```expected
0 1 2
```

```stdin
a ab
```

```expected hidden
none
```

```stdin
aaaaa aa
```

```expected hidden
0 1 2 3
```

```stdin
xyzzyxzyxzz zyx
```

```expected hidden
0 3 4 5 6 7
```
:::
