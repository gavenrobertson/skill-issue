---
title: Backtracking and Pruning
summary: The choose-explore-unchoose template, N-Queens with O(1) conflict checks and bitmasks, a Sudoku solver with candidate bitmasks and the fewest-candidates heuristic, and the pruning techniques that turn hopeless searches into fast ones.
---

## The template

Backtracking builds a solution one decision at a time and **abandons a partial solution as soon as it
can't be completed**. Every backtracking search has the same shape:

```cpp
void search(State& s) {
    if (complete(s)) { record(s); return; }
    for (auto choice : candidates(s)) {
        if (!consistent(s, choice)) continue;   // pruning: don't even enter dead branches
        apply(s, choice);                       // choose
        search(s);                              // explore
        undo(s, choice);                        // unchoose: s is exactly as before
    }
}
```

The generators from the previous lesson are backtracking with no pruning. The art is in the pruning:
the earlier you detect that a partial solution is doomed, the more of the exponential tree you skip.

## N-Queens

Place `n` queens on an `n × n` board so that no two attack each other (same row, column or diagonal).
Putting exactly one queen per row is the first, huge pruning: it shrinks the space from `C(n², n)` to
`nⁿ` placements. Then, for each row, only try columns that aren't attacked.

The attack test must be `O(1)`. A queen at `(r, c)` occupies column `c`, the "down-right" diagonal
`r − c` (constant along it) and the "down-left" diagonal `r + c`. Keep one boolean per column and per
diagonal:

```cpp run
#include <iostream>
#include <vector>

int n = 8;
std::vector<bool> col(n), diag1(2 * n - 1), diag2(2 * n - 1);   // r+c and r-c+n-1
std::vector<int> queen_col(n);
long long solutions = 0;

void place(int r) {
    if (r == n) {
        if (solutions++ == 0) {                                   // print the first one found
            for (int i = 0; i < n; ++i) std::cout << queen_col[i] << ' ';
            std::cout << '\n';
        }
        return;
    }
    for (int c = 0; c < n; ++c) {
        if (col[c] || diag1[r + c] || diag2[r - c + n - 1]) continue;
        col[c] = diag1[r + c] = diag2[r - c + n - 1] = true;
        queen_col[r] = c;
        place(r + 1);
        col[c] = diag1[r + c] = diag2[r - c + n - 1] = false;
    }
}

int main() {
    place(0);
    std::cout << solutions << " solutions\n";
}
```

```output
0 4 7 5 2 6 1 3
92 solutions
```

Because rows are filled top to bottom and columns are tried in increasing order, the first solution
found is the **lexicographically smallest** column sequence.

### Bitmask N-Queens

The three boolean arrays fit in three integers. Shifting the diagonal masks by one bit per row moves
the attacked squares along with the diagonals, and `free & −free` extracts the lowest available column:

```cpp
long long count(int n, unsigned cols, unsigned d1, unsigned d2) {   // d1, d2: attacked in THIS row
    if (cols == (1u << n) - 1) return 1;                            // every column used: n queens
    long long total = 0;
    unsigned free = ~(cols | d1 | d2) & ((1u << n) - 1);
    while (free) {
        unsigned bit = free & -free;                                // lowest set bit
        free ^= bit;
        total += count(n, cols | bit, (d1 | bit) << 1, (d2 | bit) >> 1);
    }
    return total;
}
// count(n, 0, 0, 0)
```

This counts the 14 200 solutions of 12 queens in a few milliseconds: the loop only ever visits free
squares.

## Sudoku

Fill a 9×9 grid so that every row, column and 3×3 box contains 1–9 exactly once. Backtracking: pick an
empty cell, try each digit that doesn't conflict, recurse. Two improvements make it fast:

1. **Candidate bitmasks.** Keep a 9-bit mask of used digits per row, column and box. The candidates of
   cell `(r, c)` are `~(row[r] | col[c] | box[b]) & 0x1FF`, computed in `O(1)`.
2. **Most constrained cell first** (the "minimum remaining values" heuristic). Instead of the next empty
   cell in reading order, branch on the cell with the **fewest** candidates. A cell with one candidate
   is forced (no branching at all), and a cell with zero candidates proves the current partial grid is
   dead immediately, before any further work.

```cpp
bool solve() {
    int best = -1, best_count = 10;
    for (int i = 0; i < 81; ++i)
        if (grid[i] == 0) {
            int cnt = std::popcount(candidates(i));
            if (cnt < best_count) { best = i; best_count = cnt; }
        }
    if (best == -1) return true;             // no empty cell: solved
    for (unsigned m = candidates(best); m; m &= m - 1) {
        int d = std::countr_zero(m);         // digit d + 1
        set(best, d);
        if (solve()) return true;
        unset(best, d);
    }
    return false;                            // includes best_count == 0
}
```

On typical puzzles this explores a few hundred nodes; plain reading-order backtracking can need
millions on hard ones.

## A catalogue of pruning

| Technique | Idea | Example |
| --- | --- | --- |
| Feasibility | stop when constraints are already violated | an attacked square, a digit already in the row |
| Bounding | stop when even the best completion can't beat the best answer found | "current cost + lower bound ≥ best" in branch and bound |
| Counting | stop when not enough material remains | `i ≤ n − k` in combinations, remaining sum too small |
| Ordering | try the most constrained variable first, the most promising value first | Sudoku's fewest-candidates rule; large items first in partition |
| Symmetry | explore only one of several equivalent branches | first queen in the left half only (then double); equal values once |
| Memoization | never solve the same sub-state twice | when states repeat, backtracking becomes DP |

> **Tip:** Sorting the input to put the "hardest" items first often prunes dramatically. When packing
> numbers into bins, placing the largest numbers first makes failures appear near the root of the tree,
> where they cut off the most.

:::quiz
In the boolean-array N-Queens solver, why is the down-right diagonal indexed by `r − c + n − 1`?

- [ ] To make it different from the column index.
- [x] `r − c` is constant along a down-right diagonal and ranges from `−(n−1)` to `n−1`; adding `n − 1` makes it a valid index.
- [ ] It is the same as `r + c` modulo `n`.
- [ ] It counts the queens already placed.

Moving down-right adds 1 to both `r` and `c`, so `r − c` doesn't change. Its range has `2n − 1` values,
shifted into `0 … 2n − 2`.
:::

:::quiz
A Sudoku solver picks the empty cell with the fewest candidates and finds one with **zero** candidates.
What should it do?

- [ ] Try all 9 digits anyway.
- [ ] Skip that cell and continue with the next.
- [x] Return failure immediately: the current partial grid cannot be completed.
- [ ] Restart from an empty grid.

A cell that no digit can fill makes the whole partial assignment unsolvable, no matter what happens
elsewhere. Detecting this at once is the main benefit of the fewest-candidates rule.
:::

## Exercises

:::exercise Balanced parentheses {easy}
Print every string of `n` pairs of balanced parentheses in lexicographic order (`(` before `)`), then
the count. Prune: never add `(` when `n` are already open-or-closed, never add `)` that would close more
than was opened.

**Input:** `n` (`1 ≤ n ≤ 10`).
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
std::string cur;
long long count = 0;

void gen(int open, int close) {
    if (close == n) {
        std::cout << cur << '\n';
        ++count;
        return;
    }
    if (open < n) {                 // we may still open
        cur.push_back('(');
        gen(open + 1, close);
        cur.pop_back();
    }
    if (close < open) {             // only close what is open
        cur.push_back(')');
        gen(open, close + 1);
        cur.pop_back();
    }
}

int main() {
    std::cin >> n;
    gen(0, 0);
    std::cout << "count: " << count << '\n';
}
```

```hint
Track how many `(` and `)` you've placed. `(` is allowed while `open < n`; `)` is allowed while
`close < open`. Every leaf of this pruned tree is a valid answer.
```

```stdin
3
```

```expected
((()))
(()())
(())()
()(())
()()()
count: 5
```

```stdin
1
```

```expected
()
count: 1
```

```stdin
4
```

```expected hidden
(((())))
((()()))
((())())
((()))()
(()(()))
(()()())
(()())()
(())(())
(())()()
()((()))
()(()())
()(())()
()()(())
()()()()
count: 14
```
:::

:::exercise N-Queens {medium}
Count the ways to place `n` non-attacking queens on an `n × n` board, and print the lexicographically
smallest solution as the queens' columns for rows `0 … n−1` (or `none` if there is no solution).

**Input:** `n` (`1 ≤ n ≤ 12`).
**Output:** line 1: the number of solutions. Line 2: the smallest solution (columns separated by spaces)
or `none`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <iostream>
#include <vector>

int n;
std::vector<bool> col, d1, d2;
std::vector<int> pos, first;
long long solutions = 0;

void place(int r) {
    if (r == n) {
        if (solutions++ == 0) first = pos;
        return;
    }
    for (int c = 0; c < n; ++c) {
        if (col[c] || d1[r + c] || d2[r - c + n - 1]) continue;
        col[c] = d1[r + c] = d2[r - c + n - 1] = true;
        pos[r] = c;
        place(r + 1);
        col[c] = d1[r + c] = d2[r - c + n - 1] = false;
    }
}

int main() {
    std::cin >> n;
    col.assign(n, false);
    d1.assign(2 * n - 1, false);
    d2.assign(2 * n - 1, false);
    pos.assign(n, 0);
    place(0);
    std::cout << solutions << '\n';
    if (solutions == 0) {
        std::cout << "none\n";
    } else {
        for (int i = 0; i < n; ++i) std::cout << (i ? " " : "") << first[i];
        std::cout << '\n';
    }
}
```

```hint
One queen per row; for each row try columns in increasing order. Mark the column and both diagonals
(`r + c` and `r − c + n − 1`) as attacked while recursing, and unmark afterwards.
```

```hint
The first complete placement found in this order is the lexicographically smallest: save a copy of it.
`n = 2` and `n = 3` have no solutions.
```

```stdin
4
```

```expected
2
1 3 0 2
```

```stdin
3
```

```expected
0
none
```

```stdin
1
```

```expected hidden
1
0
```

```stdin
8
```

```expected hidden
92
0 4 7 5 2 6 1 3
```

```stdin
12
```

```expected hidden
14200
0 2 4 7 9 11 5 10 1 6 8 3
```
:::

:::exercise Equal-sum groups {medium}
Can the `n` numbers be split into `k` groups with equal sums (every number in exactly one group)? Use
backtracking with pruning: the target sum per group is `total / k`; sort the numbers in decreasing
order; fill the groups one by one; and when a number doesn't fit into an **empty** group, give up on
that branch (placing it in another empty group would be the same situation).

**Input:** `n k` (`1 ≤ k ≤ n ≤ 16`), then `n` integers (`1 ≤ aᵢ ≤ 10⁴`).
**Output:** `yes` or `no`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int n, k;
    std::cin >> n >> k;
}
```

```cpp solution
#include <algorithm>
#include <functional>
#include <iostream>
#include <numeric>
#include <vector>

int n, k;
long long target;
std::vector<long long> a, load;

// Place a[i..n-1] into the k groups.
bool place(int i) {
    if (i == n) return true;                         // every group must then be exactly full
    for (int g = 0; g < k; ++g) {
        if (load[g] + a[i] <= target) {
            load[g] += a[i];
            if (place(i + 1)) return true;
            load[g] -= a[i];
        }
        if (load[g] == 0) break;                     // all later groups are empty too: symmetric
    }
    return false;
}

int main() {
    std::cin >> n >> k;
    a.resize(n);
    for (auto& x : a) std::cin >> x;
    long long total = std::accumulate(a.begin(), a.end(), 0LL);
    if (total % k != 0) { std::cout << "no\n"; return 0; }
    target = total / k;
    std::sort(a.begin(), a.end(), std::greater<>{});  // big items first: failures surface early
    if (a[0] > target) { std::cout << "no\n"; return 0; }
    load.assign(k, 0);
    std::cout << (place(0) ? "yes" : "no") << '\n';
}
```

```hint
Quick rejections first: if the total isn't divisible by `k`, or the largest number exceeds
`total / k`, the answer is `no`.
```

```hint
Recursion on the numbers: number `i` goes into some group whose load plus `a[i]` doesn't exceed the
target. If all numbers are placed, every group is exactly full (the loads sum to `k · target`).
```

```hint
Symmetry pruning: empty groups are interchangeable. If putting `a[i]` into an empty group failed,
putting it into any other empty group fails too, so stop trying after the first empty group.
```

```stdin
7 4
4 3 2 3 5 2 1
```

```expected
yes
```

```stdin
4 3
1 2 3 4
```

```expected
no
```

```stdin
1 1
7
```

```expected hidden
yes
```

```stdin
16 4
10 10 10 7 7 7 7 7 7 6 6 6 4 4 4 2
```

```expected hidden
yes
```

```stdin
16 8
9999 1 9999 1 9999 1 9999 1 9999 1 9999 1 9999 1 9998 2
```

```expected hidden
yes
```

```stdin
16 2
3 3 3 3 3 3 3 3 3 3 3 3 3 3 3 5
```

```expected hidden
no
```


:::

:::exercise Sudoku solver {hard}
Solve a Sudoku. Every puzzle in the tests has **exactly one** solution.

**Input:** 9 lines of 9 characters each: digits `1`–`9` for given cells and `.` for empty cells.
**Output:** the completed grid in the same format (9 lines of 9 digits).

The hidden tests include puzzles designed to be hard for naive backtracking. Use candidate bitmasks
and branch on the cell with the fewest candidates.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string row;
    for (int r = 0; r < 9; ++r) std::cin >> row;
}
```

```cpp solution
#include <array>
#include <bit>
#include <iostream>
#include <string>

std::array<int, 81> grid{};
std::array<unsigned, 9> rows{}, cols{}, boxes{};   // bit d set: digit d+1 is used

int box_of(int i) { return (i / 9) / 3 * 3 + (i % 9) / 3; }

unsigned candidates(int i) {
    return ~(rows[i / 9] | cols[i % 9] | boxes[box_of(i)]) & 0x1FFu;
}

void toggle(int i, int d) {                         // d in 0..8: set or clear digit d+1 at cell i
    unsigned bit = 1u << d;
    rows[i / 9] ^= bit;
    cols[i % 9] ^= bit;
    boxes[box_of(i)] ^= bit;
}

bool solve() {
    int best = -1, best_count = 10;
    for (int i = 0; i < 81; ++i) {
        if (grid[i] != 0) continue;
        int cnt = std::popcount(candidates(i));
        if (cnt < best_count) {
            best = i;
            best_count = cnt;
            if (cnt <= 1) break;                    // forced or dead: no need to look further
        }
    }
    if (best == -1) return true;
    for (unsigned m = candidates(best); m != 0; m &= m - 1) {
        int d = std::countr_zero(m);
        grid[best] = d + 1;
        toggle(best, d);
        if (solve()) return true;
        toggle(best, d);
        grid[best] = 0;
    }
    return false;
}

int main() {
    for (int r = 0; r < 9; ++r) {
        std::string line;
        std::cin >> line;
        for (int c = 0; c < 9; ++c)
            if (line[c] != '.') {
                int i = r * 9 + c;
                grid[i] = line[c] - '0';
                toggle(i, grid[i] - 1);
            }
    }
    solve();
    for (int r = 0; r < 9; ++r) {
        for (int c = 0; c < 9; ++c) std::cout << grid[r * 9 + c];
        std::cout << '\n';
    }
}
```

```hint
Store, for each row, column and box, a 9-bit mask of the digits already used. A cell's candidates are
the bits used by none of its three units: `~(row | col | box) & 0x1FF`.
```

```hint
At every step, scan the empty cells and branch on one with the fewest candidates. Zero candidates means
this branch is dead: return `false` at once.
```

```hint
`std::popcount` and `std::countr_zero` from `<bit>` (C++20) count candidates and extract the lowest
one. Iterate over the candidates with `for (m = cand; m; m &= m − 1)`.
```

```stdin
53..7....
6..195...
.98....6.
8...6...3
4..8.3..1
7...2...6
.6....28.
...419..5
....8..79
```

```expected
534678912
672195348
198342567
859761423
426853791
713924856
961537284
287419635
345286179
```

```stdin
.........
.....3.85
..1.2....
...5.7...
..4...1..
.9.......
5......73
..2.1....
....4...9
```

```expected
987654321
246173985
351928746
128537694
634892157
795461832
519286473
472319568
863745219
```

```stdin
8........
..36.....
.7..9.2..
.5...7...
....457..
...1...3.
..1....68
..85...1.
.9....4..
```

```expected hidden
812753649
943682175
675491283
154237896
369845721
287169534
521974368
438526917
796318452
```

```stdin
4.....8.5
.3.......
...7.....
.2.....6.
....8.4..
....1....
...6.3.7.
5..2.....
1.4......
```

```expected hidden
417369825
632158947
958724316
825437169
791586432
346912758
289643571
573291684
164875293
```

```stdin
..9748...
7........
.2.1.9...
..7...24.
.64.1.59.
.98...3..
...8.3.2.
........6
...2759..
```

```expected hidden
519748632
783652419
426139875
357986241
264317598
198524367
975863124
832491756
641275983
```
:::
