---
title: Thinking Recursively
summary: Design recursive algorithms by trusting the recursive call, draw recursion trees to see their cost, keep the call stack in mind, and meet the first divide-and-conquer workhorse, fast exponentiation.
---

## The leap of faith

A recursive solution has two parts:

1. **Base cases**: inputs small enough to answer directly.
2. **The recursive step**: express the answer for a big input in terms of answers for **smaller**
   inputs, and **assume** the recursive calls return correct answers.

That assumption is the "leap of faith", and it is just induction: if the base cases are right, and
the step is right whenever the smaller calls are right, then every call is right. You never trace the
whole recursion in your head; you only check one level.

**Towers of Hanoi.** Move `n` disks from peg `A` to peg `C`, one at a time, never putting a larger disk
on a smaller one. Thinking about individual moves is hopeless. Thinking recursively: to move the
largest disk to `C`, the other `n − 1` disks must be out of the way, on `B`. So: move `n − 1` disks
`A → B` (trust the recursion), move the largest `A → C`, move `n − 1` disks `B → C`.

```cpp run
#include <iostream>

void hanoi(int n, char from, char to, char via) {
    if (n == 0) return;                       // base case: nothing to move
    hanoi(n - 1, from, via, to);              // clear the way
    std::cout << "disk " << n << ": " << from << " -> " << to << '\n';
    hanoi(n - 1, via, to, from);              // put the smaller disks back on top
}

int main() { hanoi(3, 'A', 'C', 'B'); }
```

```output
disk 1: A -> C
disk 2: A -> B
disk 1: C -> B
disk 3: A -> C
disk 1: B -> A
disk 2: B -> C
disk 1: A -> C
```

The number of moves satisfies `M(n) = 2M(n−1) + 1`, `M(0) = 0`, so `M(n) = 2ⁿ − 1`: 7 for three disks,
about `1.8·10¹⁹` for 64.

## Recursion trees

A **recursion tree** draws every call as a node, with its recursive calls as children. Its **size** is
the running time (times the work per call), its **height** is the maximum stack depth.

```
fib(5)                              Naive Fibonacci recomputes the same values:
├── fib(4)                          fib(3) appears twice, fib(2) three times...
│   ├── fib(3)                      The tree has about φⁿ nodes (φ ≈ 1.618),
│   │   ├── fib(2)                  but only n DISTINCT arguments. That gap is
│   │   │   ├── fib(1)              exactly what dynamic programming exploits
│   │   │   └── fib(0)              (the DP module).
│   │   └── fib(1)
│   └── fib(2) ...
└── fib(3) ...
```

Three shapes to recognize:

| Shape | Example | Nodes | Depth |
| --- | --- | --- | --- |
| a chain | factorial, linked-list recursion | `n` | `n` |
| a balanced binary tree over halves | merge sort | `2n` | `log n` |
| a full binary tree over `n − 1` | subsets, naive Fibonacci, Hanoi | `~2ⁿ` (or `φⁿ`) | `n` |

When the recursion **enumerates** objects (all subsets, all permutations), an exponential tree is
unavoidable: there are exponentially many answers. When it **computes one value**, an exponential tree
usually means repeated subproblems that memoization can collapse.

## The call stack

Each active call occupies a stack frame (its parameters, locals and return address). Depth, not the
total number of calls, decides whether you run out of stack. A balanced recursion over `10⁶` elements
has depth 20 and is harmless; a chain of `10⁶` calls (recursive DFS on a path, recursive linked list
traversal) can overflow the default 8 MB stack and crash with a segmentation fault.

> **Pitfall:** Passing large objects **by value** multiplies both time and stack use. A recursive
> function taking `std::vector<int> path` copies the path on every call. Pass by reference, modify it,
> and undo the modification after the call returns (that's backtracking, next lessons).

## Fast exponentiation

Computing `aᵇ` with `b − 1` multiplications is `Θ(b)`, useless for `b = 10¹⁸`. Recursively:

```
a^b = (a^(b/2))²          if b is even
a^b = a · (a^(b/2))²      if b is odd      (b/2 rounded down)
```

Each step halves `b`: `T(b) = T(b/2) + O(1) = Θ(log b)`. Compute `a^(b/2)` **once** and square it;
calling it twice would give `T(b) = 2T(b/2) + 1 = Θ(b)` again.

The iterative version reads the bits of `b` from the lowest: keep squaring the base, and multiply it
into the result whenever the current bit is 1. With a modulus, reduce after every multiplication.

```cpp run
#include <cstdint>
#include <iostream>

std::uint64_t power_rec(std::uint64_t a, std::uint64_t b, std::uint64_t m) {
    if (b == 0) return 1 % m;
    std::uint64_t half = power_rec(a, b / 2, m);     // computed ONCE
    std::uint64_t sq = half * half % m;
    return b % 2 == 0 ? sq : sq * (a % m) % m;
}

std::uint64_t power_iter(std::uint64_t a, std::uint64_t b, std::uint64_t m) {
    std::uint64_t result = 1 % m;
    a %= m;
    while (b > 0) {
        if (b & 1) result = result * a % m;          // this bit of b is set
        a = a * a % m;                               // a^(2^i) for the next bit
        b >>= 1;
    }
    return result;
}

int main() {
    const std::uint64_t MOD = 1'000'000'007;
    std::cout << power_rec(2, 10, MOD) << ' ' << power_iter(2, 10, MOD) << '\n';
    std::cout << power_iter(3, 1'000'000'000'000'000'000ULL, MOD) << '\n';
}
```

```output
1024 1024
246336683
```

With `m ≤ 2³²`, both factors are below `2³²` and the product fits in 64 bits. For larger moduli use
`unsigned __int128` for the product. The same algorithm works for anything with an associative
multiplication: matrices (Fibonacci in `O(log n)`, later this module), permutations, polynomials.

:::quiz
How many moves does Hanoi with `n = 10` disks make, and what is the maximum recursion depth of the
`hanoi` function above?

- [ ] 1023 moves, depth 1023
- [x] 1023 moves, depth 11
- [ ] 1024 moves, depth 10
- [ ] 100 moves, depth 10

`2¹⁰ − 1 = 1023` moves. The recursion tree has about `2¹¹` nodes, but each path from the root goes
through `n = 10, 9, …, 1, 0`: 11 nested calls at most.
:::

:::quiz
What is the running time of this function?

```cpp
long long p(long long a, long long b) {
    if (b == 0) return 1;
    if (b % 2 == 0) return p(a, b / 2) * p(a, b / 2);
    return a * p(a, b - 1);
}
```

- [ ] `Θ(log b)`
- [x] `Θ(b)`
- [ ] `Θ(b log b)`
- [ ] `Θ(2ᵇ)`

The even case makes **two** calls on `b/2`: `T(b) = 2T(b/2) + O(1)`, which is `Θ(b)` by the Master
theorem. Storing `p(a, b / 2)` in a variable makes it `Θ(log b)`.
:::

## Exercises

:::exercise Tower of Hanoi {easy}
Print the moves that solve Towers of Hanoi with `n` disks from peg `A` to peg `C` (using `B`), in the
order they are made, followed by the total number of moves.

**Input:** `n` (`1 ≤ n ≤ 12`).
**Output:** one line per move in the form `disk D: X -> Y`, then a line `moves: M`.

```cpp starter
#include <iostream>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <iostream>

long long moves = 0;

void hanoi(int n, char from, char to, char via) {
    if (n == 0) return;
    hanoi(n - 1, from, via, to);
    std::cout << "disk " << n << ": " << from << " -> " << to << '\n';
    ++moves;
    hanoi(n - 1, via, to, from);
}

int main() {
    int n;
    std::cin >> n;
    hanoi(n, 'A', 'C', 'B');
    std::cout << "moves: " << moves << '\n';
}
```

```hint
Move `n − 1` disks out of the way onto the spare peg, move disk `n`, then move the `n − 1` disks on
top of it. The base case is `n = 0`: do nothing.
```

```stdin
2
```

```expected
disk 1: A -> B
disk 2: A -> C
disk 1: B -> C
moves: 3
```

```stdin
1
```

```expected
disk 1: A -> C
moves: 1
```

```stdin
4
```

```expected hidden
disk 1: A -> B
disk 2: A -> C
disk 1: B -> C
disk 3: A -> B
disk 1: C -> A
disk 2: C -> B
disk 1: A -> B
disk 4: A -> C
disk 1: B -> C
disk 2: B -> A
disk 1: C -> A
disk 3: B -> C
disk 1: A -> B
disk 2: A -> C
disk 1: B -> C
moves: 15
```
:::

:::exercise Modular power {medium}
Compute `aᵇ mod m` with fast exponentiation.

**Input:** `q` (`1 ≤ q ≤ 10⁵`), then `q` lines `a b m` (`0 ≤ a ≤ 10¹⁸`, `0 ≤ b ≤ 10¹⁸`,
`1 ≤ m ≤ 2·10⁹`).
**Output:** `aᵇ mod m` for each line. (`0⁰ = 1`, and anything mod 1 is 0.)

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    int q;
    std::cin >> q;
}
```

```cpp solution
#include <cstdint>
#include <iostream>

std::uint64_t power(std::uint64_t a, std::uint64_t b, std::uint64_t m) {
    std::uint64_t result = 1 % m;
    a %= m;
    while (b > 0) {
        if (b & 1) result = result * a % m;
        a = a * a % m;
        b >>= 1;
    }
    return result;
}

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    int q;
    std::cin >> q;
    while (q--) {
        std::uint64_t a, b, m;
        std::cin >> a >> b >> m;
        std::cout << power(a, b, m) << '\n';
    }
}
```

```hint
Reduce `a` modulo `m` first: it can be `10¹⁸`. After that every factor is below `m < 2³¹`, so a
product of two fits in `std::uint64_t`.
```

```hint
Start the result at `1 % m`, not `1`, so that `m = 1` gives 0 even when `b = 0`.
```

```stdin
3
2 10 1000
3 0 7
0 0 5
```

```expected
24
1
1
```

```stdin
2
5 3 1
1000000000000000000 1000000000000000000 1999999973
```

```expected hidden
0
1999354079
```

```stdin
1
2 1000000000000000000 1000000007
```

```expected hidden
719476260
```

```checks
mustnot \bpow\s*\( :: Implement the exponentiation yourself.
```
:::

:::exercise No two ones in a row {medium}
Print all binary strings of length `n` that contain no two adjacent `1`s, in lexicographic order, then
their count. Generate them recursively, extending a prefix one character at a time and never extending
a prefix that already breaks the rule.

**Input:** `n` (`1 ≤ n ≤ 16`).
**Output:** the strings, one per line, then `count: C`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <iostream>
#include <string>

int n;
long long count = 0;
std::string cur;

void gen() {
    if (static_cast<int>(cur.size()) == n) {
        std::cout << cur << '\n';
        ++count;
        return;
    }
    cur.push_back('0');                                   // '0' first: lexicographic order
    gen();
    cur.pop_back();
    if (cur.empty() || cur.back() == '0') {               // a '1' is allowed only after a '0'
        cur.push_back('1');
        gen();
        cur.pop_back();
    }
}

int main() {
    std::cin >> n;
    gen();
    std::cout << "count: " << count << '\n';
}
```

```hint
At each position try `0` first, then `1`: depth-first generation in that order produces lexicographic
order automatically.
```

```hint
Keep one `std::string` and `push_back`/`pop_back` around each recursive call instead of passing copies.
A `1` may be appended only when the string is empty or ends in `0`.
```

```stdin
3
```

```expected
000
001
010
100
101
count: 5
```

```stdin
1
```

```expected
0
1
count: 2
```

```stdin
5
```

```expected hidden
00000
00001
00010
00100
00101
01000
01001
01010
10000
10001
10010
10100
10101
count: 13
```
:::

:::exercise Hanoi after m moves {hard}
In the optimal solution of Towers of Hanoi with `n` disks (moving all disks from `A` to `C` with
`B` as the spare, exactly as in the lesson's `hanoi(n, 'A', 'C', 'B')`), where is every disk after the
first `m` moves?

**Input:** `n` and `m` (`1 ≤ n ≤ 60`, `0 ≤ m ≤ 2ⁿ − 1`).
**Output:** one line with `n` letters: the peg of disk 1 (the smallest), disk 2, …, disk `n`.

Simulating `m` moves is impossible for `m ≈ 10¹⁸`. Use the structure of the recursion: the solution for
`n` disks is "solution for `n − 1` disks to the spare peg", one move, then "solution for `n − 1` disks
from the spare peg".

```cpp starter
#include <iostream>

int main() {
    long long n, m;
    std::cin >> n >> m;
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>

int main() {
    long long n;
    unsigned long long m;
    std::cin >> n >> m;
    std::string peg(n, '?');
    char from = 'A', to = 'C', via = 'B';
    // Solving k disks from 'from' to 'to' takes 2^k - 1 moves:
    //   2^(k-1) - 1 moves of the smaller disks (from -> via), then disk k, then 2^(k-1) - 1 (via -> to).
    for (long long k = n; k >= 1; --k) {
        unsigned long long half = 1ULL << (k - 1);       // moves before disk k moves, plus one
        if (m < half) {
            peg[k - 1] = from;                          // disk k hasn't moved yet
            std::swap(to, via);                         // the smaller disks are heading for 'via'
        } else {
            peg[k - 1] = to;                            // disk k is already in place
            m -= half;
            std::swap(from, via);                       // the smaller disks now go via -> to
        }
    }
    std::cout << peg << '\n';
}
```

```hint
Look at the largest disk `n`. It moves exactly once, as move number `2ⁿ⁻¹` (1-based). If `m < 2ⁿ⁻¹`,
it is still on the source peg and the first `m` moves all belong to "move `n − 1` disks from source to
spare". Otherwise it is on the target, and the remaining `m − 2ⁿ⁻¹` moves belong to "move `n − 1` disks
from spare to target".
```

```hint
That gives a loop over `k = n, n−1, …, 1` with three peg names that get swapped at each level: `O(n)`
in total. Use `unsigned long long` and `1ULL << (k − 1)` (an `int` shift would overflow for `k > 31`).
```

```stdin
3 0
```

```expected
AAA
```

```stdin
3 7
```

```expected
CCC
```

```stdin
3 3
```

```expected hidden
BBA
```

```stdin
3 4
```

```expected hidden
BBC
```

```stdin
60 1152921504606846975
```

```expected hidden
CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC
```

```stdin
60 576460752303423488
```

```expected hidden
BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBC
```

```stdin
45 12345678901234
```

```expected hidden
BACCAAAAAAAACBAAACCCBBCCCCBBCCCAACBAAACCAACBA
```


:::
