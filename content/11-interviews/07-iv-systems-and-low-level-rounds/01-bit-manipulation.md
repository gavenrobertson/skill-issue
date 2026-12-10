---
title: Bit Manipulation Questions
summary: The bit tricks that interviewers expect you to know cold - lowest set bit, popcount, power-of-two tests, masks and subset iteration, XOR cancellation for "single number" problems, Gray codes - with the C++20 <bit> functions and the signedness traps.
---

Bit questions appear in almost every systems, embedded, game-engine and trading interview, usually as a
warm-up. They are short, so the bar is high: the interviewer expects the one-line answer **and** an
explanation of why it works. Work on **unsigned** types unless the question says otherwise; the reason is
in the last section.

## The identities everything is built on

For an unsigned `x`:

| Expression | Result | Why |
| --- | --- | --- |
| `x & (x - 1)` | `x` with its **lowest set bit cleared** | `x - 1` flips the lowest `1` and all `0`s below it |
| `x & -x` (or `x & (~x + 1)`) | only the **lowest set bit** of `x` | two's complement negation keeps the lowest `1`, flips everything above |
| `x != 0 && (x & (x - 1)) == 0` | `x` is a **power of two** | exactly one bit set |
| `x \| (x + 1)` | lowest `0` bit set | the dual of the first row |
| `x ^ y` | bits where `x` and `y` differ | `a ^ a == 0`, `a ^ 0 == a`, associative and commutative |

Masks: set bit `i` with `x |= 1u << i`, clear with `x &= ~(1u << i)`, toggle with `x ^= 1u << i`, test
with `(x >> i) & 1u`. Extract bits `[lo, lo + len)` with `(x >> lo) & ((1u << len) - 1)` (careful when
`len` is the full width: shifting by the width is undefined).

C++20's `<bit>` has the standard versions, and in an interview you should name them and then show you could
write them: `std::popcount`, `std::has_single_bit`, `std::countr_zero`, `std::countl_zero`, `std::bit_width`,
`std::bit_ceil`, `std::bit_floor`, `std::rotl`, `std::rotr`. They compile to single instructions (`popcnt`,
`tzcnt`, `lzcnt`) when the target supports them.

```cpp run
#include <bit>
#include <bitset>
#include <cstdint>
#include <iostream>

int popcountKernighan(std::uint32_t x) {   // one iteration per set bit
    int n = 0;
    for (; x; x &= x - 1) ++n;
    return n;
}

int main() {
    std::uint32_t x = 0b1011'0100;
    std::cout << "x            " << std::bitset<8>(x) << '\n';
    std::cout << "x & (x-1)    " << std::bitset<8>(x & (x - 1)) << '\n';
    std::cout << "x & -x       " << std::bitset<8>(x & (0u - x)) << '\n';
    std::cout << "popcount     " << popcountKernighan(x) << ' ' << std::popcount(x) << '\n';
    std::cout << "countr_zero  " << std::countr_zero(x) << ", bit_width " << std::bit_width(x) << '\n';
    std::cout << "pow2(64) " << std::has_single_bit(64u) << ", pow2(96) " << std::has_single_bit(96u)
              << ", bit_ceil(96) " << std::bit_ceil(96u) << '\n';
}
```

```output
x            10110100
x & (x-1)    10110000
x & -x       00000100
popcount     4 4
countr_zero  2, bit_width 8
pow2(64) 1, pow2(96) 0, bit_ceil(96) 128
```

## XOR cancellation: the "single number" family

"Every number appears twice except one; find it in `O(n)` time and `O(1)` memory." XOR everything: pairs
cancel (`a ^ a = 0`) and the single number remains. The follow-ups escalate:

- **Two** numbers appear once: XOR everything to get `a ^ b` (non-zero since `a != b`). Any set bit of it,
  say the lowest, is a bit where `a` and `b` differ. Split all numbers by that bit and XOR each group
  separately: each group contains one of the two plus complete pairs.
- Every number appears **three** times except one: count, for each of the 32 bit positions, how many numbers
  have that bit set; the count mod 3 is the single number's bit. (A two-variable state machine `ones`/`twos`
  does the same in one pass.)
- "Find the missing number in `0..n`": XOR of indices and values, or the sum formula (mention overflow).

## Subsets as masks

Any set of up to 64 items is a mask, and "for every subset" is `for (mask = 0; mask < (1u << n); ++mask)`.
Two loops worth memorizing: iterating the **set bits** of a mask
(`for (m = mask; m; m &= m - 1) use(std::countr_zero(m));`) and iterating the **submasks** of a mask
(`for (s = mask; s; s = (s - 1) & mask)`, plus the empty set). Over all masks, the submask loop is
`O(3^n)` in total, a fact interviewers like.

## Gray codes

A Gray code orders `0..2^n - 1` so that consecutive values differ in exactly one bit (used in rotary
encoders and for asynchronous FIFO pointers that cross clock domains). The reflected binary Gray code is
`g(i) = i ^ (i >> 1)`. The inverse is a prefix XOR of the bits from the top:
`i = g ^ (g >> 1) ^ (g >> 2) ^ ...`.

```cpp run
#include <bitset>
#include <iostream>

int main() {
    for (unsigned i = 0; i < 8; ++i) {
        unsigned g = i ^ (i >> 1);
        unsigned back = 0;
        for (unsigned t = g; t; t >>= 1) back ^= t;
        std::cout << i << " -> " << std::bitset<3>(g) << " -> " << back << '\n';
    }
}
```

```output
0 -> 000 -> 0
1 -> 001 -> 1
2 -> 011 -> 2
3 -> 010 -> 3
4 -> 110 -> 4
5 -> 111 -> 5
6 -> 101 -> 6
7 -> 100 -> 7
```

## Signedness traps

- `1 << 31` on a 32-bit `int` overflows (it's `int`, not unsigned): write `1u << 31`.
- Shifting by a negative amount or by `>=` the width is **undefined** for every type: `x >> 32` on a
  `uint32_t` is not 0, it is UB (x86 masks the count, so it often returns `x`).
- Right-shifting a negative signed value is arithmetic (sign-extending) since C++20, and was
  implementation-defined before. Left-shifting a negative value is well-defined since C++20.
- `std::popcount` and friends **only accept unsigned types**, on purpose.
- `x & -x` on a signed `INT_MIN` negates `INT_MIN`: overflow, UB. On unsigned it's fine.

:::quiz
What does `x & (x - 1)` compute for `x = 0b0110'1000`?

- [ ] `0b0000'1000`
- [x] `0b0110'0000`
- [ ] `0b0110'0111`
- [ ] `0b1001'0111`

It clears the lowest set bit (bit 3). `x & -x` would give `0b0000'1000`.
:::

:::quiz
`std::uint32_t x = 5; int s = 32;` What is `x >> s`?

- [ ] `0`
- [ ] `5`
- [x] Undefined behavior
- [ ] `2`

Shifting by an amount greater than or equal to the width of the (promoted) left operand is undefined. On
x86 the hardware masks the count to 5 bits, so you often see `5`, which is exactly why it's a trap.
:::

:::quiz
How many (mask, submask) pairs does the double loop "for every mask of n bits, for every submask of it"
visit, for `n = 10`?

- [ ] `2^10 = 1024`
- [ ] `4^10`, about a million
- [x] `3^10 = 59049`
- [ ] `10 * 2^10 = 10240`

Each bit is independently "not in mask", "in mask but not in submask", or "in both": `3^n` pairs.
:::

:::exercise Gray code {easy}
Answer Gray code queries for the reflected binary Gray code `g(i) = i ^ (i >> 1)`.

**Input:** lines `seq N` (`0 <= N <= 10`) or `rank G` (`0 <= G < 2^31`).

**Output:** for `seq N`, the `2^N` codes of `N`-bit Gray code in order, as decimal numbers separated by
spaces; for `rank G`, the index `i` with `g(i) = G`.

**Example:** `seq 2` prints `0 1 3 2`; `rank 3` prints `2`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    unsigned long long v;
    while (std::cin >> cmd >> v) {
        if (cmd == "seq") {
            for (unsigned long long i = 0; i < (1ULL << v); ++i) std::cout << (i ? " " : "") << i;
            std::cout << '\n';
        } else {
            std::cout << v << '\n';
        }
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    std::uint32_t v;
    while (std::cin >> cmd >> v) {
        if (cmd == "seq") {
            for (std::uint32_t i = 0; i < (1u << v); ++i) std::cout << (i ? " " : "") << (i ^ (i >> 1));
            std::cout << '\n';
        } else {
            std::uint32_t i = 0;
            for (std::uint32_t t = v; t; t >>= 1) i ^= t;
            std::cout << i << '\n';
        }
    }
}
```

```hint
The `i`-th code is `i ^ (i >> 1)`. To invert, XOR together `g`, `g >> 1`, `g >> 2`, ... until it
becomes zero: bit `k` of `i` is the XOR of all bits of `g` at positions `>= k`.
```

```stdin
seq 2
seq 3
rank 3
rank 4
```

```expected
0 1 3 2
0 1 3 2 6 7 5 4
2
7
```

```stdin
seq 0
rank 0
rank 2147483647
seq 1
```

```expected hidden
0
0
1431655765
0 1
```
:::

:::exercise Two single numbers {medium}
Every value in the array appears exactly twice, except two values that appear once. Find them in `O(n)`
time and `O(1)` extra memory (no hash sets, no sorting).

**Input:** `n`, then `n` integers (32-bit signed, `n <= 10^6`).

**Output:** the two values in increasing order, separated by a space.

```cpp starter
#include <iostream>

int main() {
    int n;
    std::cin >> n;
    long long x = 0;
    for (int i = 0; i < n; ++i) {
        long long v;
        std::cin >> v;
        x ^= v;
    }
    std::cout << x << ' ' << 0 << '\n';
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <utility>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::vector<std::int32_t> a(n);
    std::uint32_t all = 0;
    for (auto& v : a) {
        std::cin >> v;
        all ^= static_cast<std::uint32_t>(v);
    }
    std::uint32_t diff = all & (0u - all);           // a bit where the two singles differ
    std::uint32_t x = 0, y = 0;
    for (std::int32_t v : a) {
        auto u = static_cast<std::uint32_t>(v);
        if (u & diff) x ^= u;
        else y ^= u;
    }
    auto p = static_cast<std::int32_t>(x), q = static_cast<std::int32_t>(y);
    if (p > q) std::swap(p, q);
    std::cout << p << ' ' << q << '\n';
}
```

```hint
XOR of everything is `a ^ b`, which is non-zero. Its lowest set bit is a position where `a` and `b`
differ.
```

```hint
Split the numbers by that bit and XOR each group: duplicates land in the same group and cancel. Do the bit
work on `std::uint32_t` to avoid signed-negation overflow (`INT_MIN`), and convert back at the end.
```

```checks
mustnot std::sort :: No sorting: O(n) time.
mustnot unordered_set|std::set|std::map|unordered_map :: No hash sets or maps: O(1) extra memory.
```

```stdin
6
1 2 1 3 2 5
```

```expected
3 5
```

```stdin
4
-1 0 7 7
```

```expected
-1 0
```

```stdin
6
-2147483648 2147483647 9 -5 9 -5
```

```expected hidden
-2147483648 2147483647
```
:::

:::exercise Maximum XOR of two numbers {hard}
Find the maximum of `a_i ^ a_j` over all pairs `i < j`.

**Input:** either `n` followed by `n` integers in `[0, 2^31)`, or `gen n seed` which generates
`a_i = splitmix64(state) % 2147483648` (`state` starts at `seed`). `2 <= n <= 2 * 10^5`.

```cpp
std::uint64_t splitmix64(std::uint64_t& x) {
    std::uint64_t z = (x += 0x9E3779B97F4A7C15ULL);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
    return z ^ (z >> 31);
}
```

**Output:** the maximum XOR.

**Example:** `3 10 5 25 2 8` gives `28` (`5 ^ 25`).

The `O(n^2)` loop is the brute force to mention and dismiss; the tests need `O(n * 31)`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string first;
    std::cin >> first;
    std::cout << 0 << '\n';
}
```

```cpp solution
#include <array>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& x) {
    std::uint64_t z = (x += 0x9E3779B97F4A7C15ULL);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
    return z ^ (z >> 31);
}

int main() {
    std::string first;
    std::cin >> first;
    std::vector<std::uint32_t> a;
    if (first == "gen") {
        std::size_t n;
        std::uint64_t seed;
        std::cin >> n >> seed;
        for (std::size_t i = 0; i < n; ++i) a.push_back(static_cast<std::uint32_t>(splitmix64(seed) % 2147483648ULL));
    } else {
        a.resize(std::stoul(first));
        for (auto& x : a) std::cin >> x;
    }
    // Binary trie over bits 30..0; node 0 is the root, child index 0 means "absent".
    std::vector<std::array<std::uint32_t, 2>> trie(1, {0, 0});
    trie.reserve(a.size() * 31 + 1);
    auto insert = [&](std::uint32_t x) {
        std::uint32_t node = 0;
        for (int b = 30; b >= 0; --b) {
            unsigned bit = (x >> b) & 1u;
            if (!trie[node][bit]) {
                trie[node][bit] = static_cast<std::uint32_t>(trie.size());
                trie.push_back({0, 0});
            }
            node = trie[node][bit];
        }
    };
    auto bestWith = [&](std::uint32_t x) {   // greedily take the opposite bit when it exists
        std::uint32_t node = 0, result = 0;
        for (int b = 30; b >= 0; --b) {
            unsigned want = ((x >> b) & 1u) ^ 1u;
            if (trie[node][want]) {
                result |= 1u << b;
                node = trie[node][want];
            } else {
                node = trie[node][want ^ 1u];
            }
        }
        return result;
    };
    std::uint32_t best = 0;
    insert(a[0]);
    for (std::size_t i = 1; i < a.size(); ++i) {
        std::uint32_t v = bestWith(a[i]);
        if (v > best) best = v;
        insert(a[i]);
    }
    std::cout << best << '\n';
}
```

```hint
Decide the answer bit by bit from the top: a `1` in a high bit beats anything in the lower bits. For a
number `x`, you want a partner whose top bit differs from `x`'s, then the next, and so on.
```

```hint
A binary trie of the numbers seen so far (one level per bit, 31 levels) lets you walk greedily: at each
level go to the child with the **opposite** bit if it exists. Insert each number after querying it, so
every pair is considered once.
```

```stdin
6
3 10 5 25 2 8
```

```expected
28
```

```stdin
2
0 0
```

```expected
0
```

```stdin
3
2147483647 0 1073741824
```

```expected hidden
2147483647
```

```stdin
gen 200000 31337
```

```expected hidden
2147483647
```
:::
