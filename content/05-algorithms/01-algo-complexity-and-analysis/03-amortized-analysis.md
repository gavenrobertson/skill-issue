---
title: Amortized Analysis
summary: Why push_back is O(1) even though it sometimes copies everything, the aggregate, accounting and potential methods, the binary counter, a queue built from two stacks, and why a loop inside a loop can still be linear.
---

## Expensive sometimes, cheap on average

`std::vector::push_back` occasionally runs out of capacity, allocates a bigger buffer and copies every
element over. That single call is `Θ(n)`. Yet everybody calls `push_back` "O(1)", and a loop of `n`
pushes is genuinely `Θ(n)`. The resolution is **amortized analysis**:

> The **amortized cost** of an operation is the total cost of any sequence of `m` operations, in the
> worst case, divided by `m`.

This is a **worst-case** guarantee about sequences, not an average over random inputs. No matter which
sequence of pushes you make, the total is `O(m)`. Individual operations may be slow; the slow ones are
rare enough to be paid for by the fast ones.

## The aggregate method: vector doubling

Let a vector start with capacity 1 and double whenever it is full. Over `n` pushes, reallocations
happen when the size reaches 1, 2, 4, 8, …, each copying that many elements:

```
total copies = 1 + 2 + 4 + … + 2ᵏ < 2n        (2ᵏ < n)
```

Add the `n` writes of the new elements and the total is under `3n`. So `n` pushes cost `Θ(n)`, and one
push costs `O(1)` amortized. The program simulates this and counts:

```cpp run
#include <iostream>

// Count element copies for n push_backs under a given growth rule.
template <class Grow>
long long copies(long long n, Grow grow) {
    long long capacity = 0, size = 0, copied = 0;
    for (long long i = 0; i < n; ++i) {
        if (size == capacity) {
            copied += size;                 // move every element to the new buffer
            capacity = grow(capacity);
        }
        ++size;
    }
    return copied;
}

int main() {
    auto doubling = [](long long c) { return c == 0 ? 1 : 2 * c; };
    auto plus1000 = [](long long c) { return c + 1000; };
    for (long long n : {1000LL, 10000LL, 100000LL, 1000000LL}) {
        std::cout << "n=" << n << "  doubling: " << copies(n, doubling) << " copies   +1000: " << copies(n, plus1000) << " copies\n";
    }
}
```

```output
n=1000  doubling: 1023 copies   +1000: 0 copies
n=10000  doubling: 16383 copies   +1000: 45000 copies
n=100000  doubling: 131071 copies   +1000: 4950000 copies
n=1000000  doubling: 1048575 copies   +1000: 499500000 copies
```

Doubling stays below 2 copies per push however large `n` gets. Growing by a **fixed amount** (+1000) is
quadratic: the copies are `1000 + 2000 + 3000 + … ≈ n²/2000`. That is why every real vector grows
**multiplicatively** (libstdc++ and libc++ by 2, MSVC by 1.5). Any factor greater than 1 gives `O(1)`
amortized; the factor only trades memory for copies.

> **Tip:** If you know the final size, `v.reserve(n)` removes the reallocations entirely. Amortized
> `O(1)` is still slower than one allocation, and reallocation invalidates pointers and iterators.

## The accounting method

Pretend each operation **pays** a fixed fee; cheap operations overpay, and the surplus is stored as
**credit** on the data structure to pay for expensive operations later. If the credit never goes
negative, the total actual cost is at most the total fees.

For doubling: charge **3** per push. One unit pays for writing the new element. Two units are left on
it as credit. When the vector of capacity `c` fills up, the `c/2` elements pushed since the last
doubling each carry 2 credits, which is `c` credits: exactly enough to copy all `c` elements. So
3 per push always suffices.

## The potential method

The most general form: define a **potential** `Φ ≥ 0` of the structure (stored "energy"), with
`Φ = 0` at the start. The amortized cost of an operation is `actual cost + ΔΦ`. Summing over a
sequence, the `ΔΦ` terms telescope to `Φ_end − Φ_start ≥ 0`, so the total amortized cost bounds the
total actual cost.

For the vector take `Φ = 2·size − capacity` (after the first push). A normal push costs 1 and raises
`Φ` by 2: amortized 3. A push that doubles from `c` to `2c` costs `c + 1`, and `Φ` goes from
`2c − c = c` to `2(c+1) − 2c = 2`: `ΔΦ = 2 − c`, amortized `c + 1 + 2 − c = 3`. Every push: exactly 3.

## The binary counter

Incrementing a binary counter flips the trailing 1s to 0 and one 0 to 1. Incrementing `0111…1`
flips every bit, but over `n` increments starting from 0, bit 0 flips `n` times, bit 1 flips
`⌊n/2⌋` times, bit 2 flips `⌊n/4⌋` times, and so on: fewer than `2n` flips in total. Amortized `O(1)`
per increment, though a single increment can cost `Θ(log n)`.

## A queue from two stacks

Keep an `in` stack for pushes and an `out` stack for pops. To pop, take from `out`; if `out` is
empty, first move **all** of `in` onto `out`, which reverses them into queue order.

```cpp run
#include <iostream>
#include <stack>

class TwoStackQueue {
public:
    void push(int x) { in_.push(x); }
    int pop() {                        // precondition: not empty
        if (out_.empty()) {
            while (!in_.empty()) {      // Θ(size) now, but each element moves at most once
                out_.push(in_.top());
                in_.pop();
            }
        }
        int x = out_.top();
        out_.pop();
        return x;
    }
    bool empty() const { return in_.empty() && out_.empty(); }

private:
    std::stack<int> in_, out_;
};

int main() {
    TwoStackQueue q;
    for (int i = 1; i <= 3; ++i) q.push(i);
    std::cout << q.pop() << ' ';        // moves 1 2 3 to out, returns 1
    q.push(4);                          // goes to in, behind 2 and 3
    while (!q.empty()) std::cout << q.pop() << ' ';
    std::cout << '\n';
}
```

```output
1 2 3 4
```

A single `pop` can cost `Θ(n)`. But follow one **element**: it is pushed onto `in` once, moved to
`out` at most once and popped once. Three O(1) steps per element, so `m` operations cost `O(m)` in
total. This "charge the work to the element" argument is the aggregate method again, and it is the
standard way to analyze two-pointer and monotonic-stack loops:

```cpp
// Previous smaller element for every index: the while loop can pop many elements,
// but every index is pushed once and popped at most once, so the whole thing is Θ(n).
std::vector<int> st;
for (int i = 0; i < n; ++i) {
    while (!st.empty() && a[st.back()] >= a[i]) st.pop_back();
    prev_smaller[i] = st.empty() ? -1 : st.back();
    st.push_back(i);
}
```

> **Pitfall:** Amortized bounds can break when operations can be **undone**. If a vector halves its
> capacity as soon as it is half full, alternating push and pop at the boundary reallocates every
> time: `Θ(n)` per operation. Real implementations shrink only at one quarter full (or never shrink,
> like `std::vector`).

> **Note:** Amortized `O(1)` is not "every operation is fast". In a game loop or a trading system, a
> rare `Θ(n)` pause can still miss a deadline. Then you need worst-case structures (or `reserve`).

:::quiz
A vector grows by **adding** 1000 to its capacity whenever it is full. What is the total cost of `n`
push_backs?

- [ ] `Θ(n)`
- [ ] `Θ(n log n)`
- [x] `Θ(n²)`
- [ ] `Θ(n · 1000)`

Reallocations happen every 1000 pushes and copy 1000, 2000, 3000, … elements: about `n/1000` terms of
average size `n/2`, so `n²/2000 = Θ(n²)`. The constant 1000 delays the problem but cannot fix it.
:::

:::quiz
In the two-stack queue, what is the worst-case cost of **one** `pop`, and the amortized cost?

- [ ] Worst `O(1)`, amortized `O(1)`
- [x] Worst `Θ(n)`, amortized `O(1)`
- [ ] Worst `Θ(n)`, amortized `Θ(log n)`
- [ ] Worst `Θ(n)`, amortized `Θ(n)`

When `out` is empty, a pop moves all `n` elements of `in`: `Θ(n)`. But each element is moved at most
once in its lifetime, so any sequence of `m` operations costs `O(m)`.
:::

## Exercises

:::exercise Simulate vector growth {easy}
A vector starts with capacity 0. Before a push into a full vector, it reallocates to capacity
`max(1, g · capacity)` and copies all current elements into the new buffer. After `n` pushes, how
large is the capacity and how many element copies happened in total?

`n` is huge, so don't simulate pushes one by one: jump from one reallocation to the next (there are
only about `log n` of them).

**Input:** two integers `n` and `g` (`1 ≤ n ≤ 10¹⁷`, `2 ≤ g ≤ 10`).
**Output:** the final capacity and the total number of copies, separated by a space.

```cpp starter
#include <iostream>

int main() {
    long long n, g;
    std::cin >> n >> g;
}
```

```cpp solution
#include <algorithm>
#include <iostream>

int main() {
    long long n, g;
    std::cin >> n >> g;
    long long capacity = 0, copies = 0;
    // A reallocation happens when size == capacity and we still have pushes left.
    while (capacity < n) {
        copies += capacity;                       // size == capacity at this moment
        capacity = std::max(1LL, g * capacity);
    }
    std::cout << capacity << ' ' << copies << '\n';
}
```

```hint
Reallocations happen exactly when the size equals the capacity, at sizes `0, 1, g, g², …`. The one at
size `s` copies `s` elements. Keep reallocating while the capacity is still below `n`.
```

```hint
With `n ≤ 10¹⁷` and `g ≤ 10`, the capacity stays below `10¹⁸`: `long long` is enough.
```

```stdin
5 2
```

```expected
8 7
```

```stdin
1 3
```

```expected
1 0
```

```stdin
100000000000000000 2
```

```expected hidden
144115188075855872 144115188075855871
```

```stdin
1000 10
```

```expected hidden
1000 111
```

```checks
mustnot for\s*\(\s*long\s+long\s+\w+\s*=\s*0\s*;\s*\w+\s*<\s*n :: Don't simulate every push; jump between reallocations.
```
:::

:::exercise Queue from two stacks {medium}
Implement a FIFO queue using **two `std::stack<int>`** and the lazy transfer rule from the lesson:
elements are moved from `in` to `out` **only** when a `pop` finds `out` empty, and then all of them
are moved.

**Input:** commands until the end of input:

| Command | Effect / output |
| --- | --- |
| `push x` | add `x` to the back |
| `pop` | remove and print the front, or print `empty` |

**Output:** one line per `pop`, and at the very end a line `moves: K`, where `K` is the total number
of elements moved from `in` to `out`.

```cpp starter
#include <iostream>
#include <stack>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <iostream>
#include <stack>
#include <string>

int main() {
    std::stack<int> in, out;
    long long moves = 0;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "push") {
            int x;
            std::cin >> x;
            in.push(x);
        } else if (cmd == "pop") {
            if (out.empty()) {
                while (!in.empty()) {
                    out.push(in.top());
                    in.pop();
                    ++moves;
                }
            }
            if (out.empty()) {
                std::cout << "empty\n";
            } else {
                std::cout << out.top() << '\n';
                out.pop();
            }
        }
    }
    std::cout << "moves: " << moves << '\n';
}
```

```hint
`push` always goes to `in`. `pop` looks at `out` first; only if it is empty do you pour `in` into it,
and if both are empty you print `empty`.
```

```stdin
push 1
push 2
push 3
pop
push 4
pop
pop
pop
pop
```

```expected
1
2
3
4
empty
moves: 4
```

```stdin
pop
```

```expected
empty
moves: 0
```

```stdin
push 5
push 6
pop
push 7
push 8
pop
pop
push 9
pop
pop
```

```expected hidden
5
6
7
8
9
moves: 5
```

```checks
must std::stack :: Build the queue from std::stack.
mustnot std::queue|std::deque|std::list :: Use only two stacks.
```
:::

:::exercise Queue with minimum {hard}
Extend the two-stack queue so it also answers "what is the minimum element currently in the queue?"
in amortized `O(1)`. The trick: a **stack** can track its minimum easily if every entry stores
`(value, minimum of this entry and everything below it)`. A queue's minimum is then the smaller of the
two stacks' minimums.

**Input:** `q` (`1 ≤ q ≤ 2·10⁵`), then `q` commands:

| Command | Effect / output |
| --- | --- |
| `push x` | add `x` (`|x| ≤ 10⁹`) to the back |
| `pop` | remove the front and print it, or print `empty` |
| `min` | print the minimum of the queue, or `empty` |

**Output:** one line per `pop` and `min` command.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int q;
    std::cin >> q;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

class MinQueue {
public:
    void push(int x) { push_to(in_, x); }
    bool empty() const { return in_.empty() && out_.empty(); }
    int pop() {
        if (out_.empty()) {
            while (!in_.empty()) {
                push_to(out_, in_.back().first);
                in_.pop_back();
            }
        }
        int x = out_.back().first;
        out_.pop_back();
        return x;
    }
    int min() const {
        if (in_.empty()) return out_.back().second;
        if (out_.empty()) return in_.back().second;
        return std::min(in_.back().second, out_.back().second);
    }

private:
    using Stack = std::vector<std::pair<int, int>>;   // (value, min of this entry and below)
    static void push_to(Stack& s, int x) { s.emplace_back(x, s.empty() ? x : std::min(x, s.back().second)); }
    Stack in_, out_;
};

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    int q;
    std::cin >> q;
    MinQueue mq;
    std::string cmd;
    for (int i = 0; i < q; ++i) {
        std::cin >> cmd;
        if (cmd == "push") {
            int x;
            std::cin >> x;
            mq.push(x);
        } else if (mq.empty()) {
            std::cout << "empty\n";
        } else if (cmd == "pop") {
            std::cout << mq.pop() << '\n';
        } else {
            std::cout << mq.min() << '\n';
        }
    }
}
```

```hint
A min-stack: when you push `x`, store `(x, min(x, top's min))`. The top's second field is the minimum
of the whole stack, and popping restores the previous minimum automatically.
```

```hint
Make both `in` and `out` min-stacks. When you transfer, push each value into `out` **as a new entry**
so its running minimum is recomputed for the new order.
```

```hint
The queue's minimum is the smaller of `in`'s top minimum and `out`'s top minimum (either stack may be
empty). Each element still moves at most once, so everything stays amortized `O(1)`.
```

```stdin
8
push 3
push 1
push 2
min
pop
min
pop
min
```

```expected
1
3
1
1
2
```

```stdin
4
min
pop
push -5
min
```

```expected
empty
empty
-5
```

```stdin
12
push 5
push 5
push 5
min
pop
pop
min
pop
min
push 1000000000
push -1000000000
min
```

```expected hidden
5
5
5
5
5
empty
-1000000000
```

```stdin
14000
pop
min
pop
min
push -1479
push 6734
push -2676
pop
push -4459
min
push -3472
push 102041685
push -1130
pop
push -2133
min
push 4713
push -4408
push 1016
push -9408
push 6317
push 4653
min
push 4844
push 9744
min
push 7663
push -9989
push 8789
push -5005
push -3882
push 4601
push 9793
push -7217
push 2042
push -7119
push 2893
push 8744
push 7911
push -5785
min
push -5170
push 7973
push 5262
pop
pop
push -851
push -7236
min
push 3540
push 244
min
push -3989
push -1003
push -3940
pop
push -6199
push -449
push 6197
min
pop
push 150
min
pop
push -2433
push -117778276
push 7770
push 527
push 7958
push -933
push 8263
push -5379
pop
push 87239916
push 6092
push 5750
push -8731
push 678
push 3121
pop
push -930
push -78
push 8968
push -214
push 3889
push -3244
push -1964
pop
push -3477
push -1234
push 2503
push -7663
push 5700
push 1466
min
push -4235
push -1148
push -5473
min
push 6438
min
push 2721
push -9696
push -2132
push 2969
push -8283
push -2600
push -9263
min
push 2087
push -593
push -4884
push 4603
pop
push 6628
push 9207
push -3352
push 7278
pop
push -941
pop
push -3654
push -6038
push 2537
push 1063
push 5187
pop
pop
push -7230
push -3391
pop
pop
push 8186
push 1515
min
min
push -1184
push -8019
push -5483
push 4020
push -9666
pop
min
push -5295
push 1869
push -6752
push -242
push 9102
push -9293
push 4813
min
pop
push -9729
push -2947
push -189
push 8204
push 3275
push 4417
push -8962
push -451
min
push -5794
push -5985
pop
push -7223
push 42
push -7659
push -8173
push 7940
pop
push 5113
pop
min
push 8488
push -1001
push -2225
push -3888
pop
push 1837
push -95
push 6095
push 3009
min
push -2694
push 2482
push -4346
push 5276
push -3303
push -5385
push 2881
push -6414
push 605
push 7089
push -2156
push -1569
push -244392270
push 9158
push 6161
push 943118149
push -1517
push 9758
push -3990
pop
min
push 8448
push 8536
push 170
push -9498
pop
push 2034
push 6000
push -9315
push 3032
pop
push 9918
push -328
push 5052
pop
push 1065
min
push 6063
push -2062
push 8035
push -397116222
push 5938
push -8519
pop
min
push 1507
push -6001
push 8993
min
push 4543
push 6710
push 5786
push 2631
push -4649
push 1750
push 128
pop
push 2386
push 4706
push 1185
push -4518
push 3368
push -4209
push 755
pop
push 9220
min
push 1338
push -2445
push -289357883
push -2283
pop
min
push -9520
min
push 9613
push -5742
push -2364
push -9658
min
min
push -4345
pop
min
min
push -2939
min
push -4615
push 3876
pop
min
min
push 552
pop
push -2730
push 1174
pop
push -5962
push 3089
push 8316
push -4907
push 3000
push -5502
push 9933
push 961741965
push 4033
push -1770
push -7765
push 5960
push 3996
min
push -9512
push -7668
pop
push 2943
pop
push -7781
push 3651
pop
push -3950
push -90
push 5503
push -5356
push -1911
push -3997
push -1461
push 9739
push -6370
push 9582
pop
push 1879
push 6431
push 9272
pop
push -8091
push 6592
pop
pop
pop
push 2110
push 7088
push -7753
pop
push -8202
push -2976
push 8914
push -5711
pop
push -9826
push 1641
push 3076
push -1396
min
push 7566
push 5358
push 6465
push -366948030
push 2992
push -793
push -2406
push -9344
push -6170
push 6901
pop
push -6105
push 726
push 7963
push 4892
min
pop
push 9854
push 6437
pop
push -5629
push 9066
push 4176
push -8637
push 493
push 2252
pop
push 4483
push -2528
push -8169
pop
push -3361
push -981
push 2073
push 5102
pop
push -6148
push -896
push 7235
push 8971
push -3431
push 9038
push -9133
push 7404
push -9060
pop
min
pop
push -175
push -1627
push 5697
push -1731
push -2379
push 3209
push 643
push 1606
push 3125
push -3234
push -3252
push 9490
push 6820
push -2480
push 9345
push 346
push 7106
push 7652
min
push 6472
min
min
push -8142
pop
min
push -1588
push 8740
min
pop
push 2277
push -4948
push 3143
push 2685
push -9058
push 2295
pop
min
push 3106
pop
push 2353
pop
push -5577
push -602
push -4297
push -9104
push 9653
push -5283
min
pop
push -7
push -1001
push -2754
push 7198
push 9122
push -6629
push -7671
push 9483
push -2047
push 5033
push -9726
push -5217
pop
push -1612
push -8513
push -3970
push -3111
push 1094
min
push -6980
push -8839
push 7815
push -6658
push 112
pop
push 9919
push -8813
push -9663
push 434901951
push -2722
min
push -6257
pop
push -4219
min
push 6250
push -2193
min
push 2028
min
push -7358
push -2782
min
push -6245
push 1444
push 432935356
pop
push 4466
push -9437
push -5668
push 3472
push -9665
push -3140
push 1091
push -2956
push 2315
push 4103
min
push -8872
push 93
push -184
min
push -148049736
min
push -2328
pop
push -3904
push 3793
push -4143
push 4418
push -9771
push 6214
push 7805
pop
push 3981
min
push -4057
push 5852
push -964
push -4218
pop
push 2911
pop
push 2558
push 3039
push 9676
push 5290
push -1058
push -9392
push 8842
min
push 2700
push 6376
push -9870
pop
push -802
push 6629
min
push 6237
push -9757
pop
push -790810506
push 1718
push 139
push -8562
push 7892
push -59969697
push -7542
push 4716
push 9683
push 1670
push -4609
push 8174
push 3041
push -2141
push 5298
pop
push 9466
push 3601
push 7003
push -1868
pop
push 3124
push 7953
push -8216
min
push 1798
push -5544
min
push -4822
push -8296
push 1180
min
push 889161511
pop
pop
push -1654
min
push -4763
push 8317
push -8001
push 2669
pop
push 3957
min
push -1598
push -7549
push -3093
push -9299
push -282939937
min
pop
push -187
min
min
push -3525
push 971
push -9585
min
push -5903
push 8977
push -832282521
push -748953869
pop
push -7534
push -7430
pop
push -675861290
push -2653
push -6570
push -5792
push -5028
min
push 241
push 3206
push -957
pop
push -3126
push -5129
min
push -8924
push 8937
min
push 9923
push -9005
push 2449
min
push 9372
push -7350
push 1739
push -2261
push -922
push 9689
push -912
push 8528
pop
push -9085
push -8049
push 1678
push 8461
push 1090
push -407
min
push -4296
pop
push -3032
push -5636
push -7998
min
push 8661
pop
push -9891
push -9591
push -3098
push 8205
push -8505
pop
push -3083
min
push -6393
min
pop
push -8801
push 2809
push 6850
push 1928
push -1533
push -4493
push 9361
push -6917
pop
push -203
push -7009
push 7016
push -5422
push 8158
push 9869
push 3159
pop
pop
push 6545
push 1468
push 8465
pop
push 2772
push -2871
push -554832958
push 9785
min
push 7108
pop
push 5867
push 4986
push -6313
push 7276
min
push 5198
push 3123
push 7064
pop
min
push -7096
push 913
push -2276
push 3289
pop
pop
push 8505
push 1558
push -8172
min
push -8618
push -7110
push 2647
pop
push 7841
push -9865
push -1342
push 9791
min
min
push -430330563
push -9399
push -4823
pop
push 1383
push 6637
push 7650
pop
pop
push 3828
push 8405
pop
push -2540
pop
push -2170
push -4821
push -2838
min
push 8624
pop
push 612
push -93
min
push 7000
push -1902
push -9910
push -1675
push -6315
push 5901
push 6769
push -7533
push -9479
push 3135
pop
push 7399
push 1832
push 6062
min
push 1581
push -7066
push 9280
push -4013
min
push 9404
push -7191
push -8692
push 8301
push 9025
push 297
push 208
pop
min
push -7375
push 3501
push -1676
min
push -6101
push -8996
push -1787
min
push -2202
push 4759
pop
push 2444
push -814
pop
push 9814
push 7206
push 470
push -1475
push -2544
push 9198
min
push -3853
push -1824
push 403
min
push 3978
min
push -5508
push 375
push -6381
min
push -7527
push 3336
push -1353
min
pop
push 2294
push -1155
pop
push 5010
push 8647
push -1263
push -5747
pop
pop
push -4983
min
push 2737
push -4093
push -2498
push 1363
push -5666
min
push -2243
min
push 6561
push -6279
push 92
push 8712
push -3645
push 2361
pop
push -7781
push -2738
push 1658
push 9883
push -1788
push -4812
push 1790
push 9612
min
push -4896
push -111
push 3455
push 8243
push 9752
pop
push 4140
push 5756
push -9613
push 823
push -3728
min
push -1375
min
push -7280
push -9862
min
pop
push 2369
pop
push 330
push 5189
pop
min
push 128
push 7770
push -6967
push 2676
pop
pop
pop
push 2525
pop
push -462
min
push -7549
push -3602
min
push -439
min
push 6429
push 9058
pop
push -1706
push 8752
push -4215
push -6823
push -5571
push -9821
push 3089
min
push -4829
push 928
push 6729
push -329
push -1842
push 3611
push -458
push 24
push -6370
min
push -4130
push 1367
push -4033
push -5297
push 7226
push 708
push 6853
push 1883
push -4432
push 1614
min
pop
push 2994
push -1307
push -581
pop
push 351
push 2854
min
push -8433
min
push -2247
push 2614
push 6782
push -5203
push -5781
min
push -468813183
push 555
push -3559
push 4770
push 7808
push -1713
pop
push -1064
push 6365
push 9616
min
push -169
push 2396
push -4523
push -6911
push -2257
min
push -5041
push -2730
push -5968
push 5926
push 7465
min
push 1503
push -2953
push -4190
pop
push -8114
push -6635
min
push 606
push 2866
push -6857
push -4331
push -3789
push 8771
push 3957
pop
push 26
push 1022
pop
push 9841
push 4365
push -8852
push -1676
push 3397
push 2662
push -171
min
push -1460
push 1042
push -2163
push 7167
push 3842
pop
min
pop
push -1663
push -3887
min
pop
push 2268
push -7531
push -1240
push 4455
min
push -5677
push -3795
push -7897
push -9888
push -1340
push 5552
push -9745
push -2493
push -888
push 266943199
pop
push 6747
push 60
push 7836
push -9552
push 9294
pop
min
push 5164
min
push -5768
push -7659
min
push 1523
push -4053
push -6182
pop
push 5990
push 5834
push 5561
push -476
pop
push 3462
push -6971
push 6598
push -2119
push 3651
push -2192
push 8128
push -4950
push -1690
push -422
push 5312
push 9790
push -2015
pop
push 7552
push 9440
pop
pop
min
push -3440
push 152885161
min
push -2488
push 5094
push -7952
push 7546
push -8101
push 3947
push 3956
push -1901
min
push 8899
pop
push -1037
push -3344
push -8201
push -3376
push -4867
push -9403
push 9690
push -2
push -1095
push -4091
push -2275
push 8557
push 4609
push -4509
push -6340
push 8580
pop
push -386656537
push 2957
push 171
push 8989
min
push -3088
push -1472
min
pop
push 5336
push 5687
pop
min
push -7160
push 9832
push 3070
push 3740
push 1408
push 4385
push 4916
push 8189
pop
push 7874
push 4758
push 9625
push 3587
push -1242
push 5391
push -3420
min
push -9337
pop
push -9063
pop
push 2677
pop
push 7984
push 848
push -3166
push 2456
push -1048
min
push 1629
pop
push -6614
pop
pop
push -6184
push -7735
pop
push -4899
pop
push 4878
min
pop
push 6554
pop
push 8644
push 2336
push -2528
min
pop
push 3092
push 2419
push -3047
push -1493
push 3259
push -1503
push 2559
push 1580
push -649
push -5981
push -4353
push -6665
push -2906
min
push 4145
push 5689
push -2616
push 554
min
push 6738
pop
push 9289
push -2249
push -4899
push -8591
push -3726
min
push -5196
push 1835
push -8030
push -9592
push -366620806
push -3129
push -2430
push 6264
push 456
push 9538
push 5531
pop
pop
push -9930
push 9415
push 5201
min
push -2699
min
push 9535
push 8805
push 9139
push 6967
min
push 8748
push -50
push -4103
push -9703
push -7081
push -674
push 5459
min
push -521
push 2612
push -521933572
pop
push 8333
push 7354
min
min
pop
pop
pop
push 3723
pop
min
pop
push -4519
pop
push -2972
push 9661
min
min
push -8971
push -2201
push 7666
push -1051
push 9215
push 5647
push 6342
push -2208
push 2707
push 398
min
push 8886
push -9560
min
push -4339
push -9595
push -5759
push -525
pop
pop
push -800
push 8806
push -8463
pop
push 8330
push -5467
push 1565
push 2817
push 797868014
push 1989
push 7791
pop
push -2743
push 5387
push 2522
push 2705
push 6502
pop
push 1579
push -8574
push 626
pop
push 861
min
push 2505
push -9690
push -6807
push 3284
pop
pop
pop
push 8802
push 572624152
push 8749
push -4267
push -6787
push -6764
push 8224
push -5331
push 8294
push 3272
pop
push -5372
push 9486
push -3850
push -2546
push 9426
min
push -5796
push 8740
push 298
pop
push 9178
push 2365
min
push 3762
push 1173
push -1370
pop
pop
push 7714
push -552
push 9041
push -501
push -1899
push 717
pop
push -8718
push -5269
push -4677
push 6556
push -7575
push 9464
min
push -7584
push 691
push -7915
push -912
push -9088
push -2289
push 4972
push 3283
push -4531
push -1333
min
push -5396
push 7798
pop
pop
push -9989
push 2884
push -664450937
push 7319
push -1784
push -8606
push 1133
push 6126
push -5506
push -1605
push 4780
push -9266
push -6854
push 874
push -9749
push -1049
push 8382
push -5821
push 7763
push 1885
min
min
min
push -8170
push 508
push 4487
push -8545
push -7448
push -6990
push 4589
push -5093
push 1086
push -4992
push -1452
push -8095
push -308
push 5119
push -4144
push 3968
push 6416
pop
push -36
pop
push -7459
push 6576
push -7545
push -8761
push 8520
push 1708
push 8203
pop
push -4947
push 2503
pop
push -9805
push 5819
push -4313
push 1548
push -1262
push 9789
push -3039
min
push 9937
push 4152
pop
push -5698
push -8630
push 3274
push 2306
push 4394
pop
push 2349
push 2759
push -2781
push -9
pop
push -4879
push -4020
pop
push -6126
push 4428
push -8767
min
pop
push -2821
push -6529
pop
push -8972
push 6080
push 1822
push 4335
push 57724974
push 1
push 3984
push 1078
pop
push 5738
pop
pop
push -296
push -8109
pop
min
push 4901
push 1300
push 1999
push -5562
min
push 6934
push -1171
min
push 88
push 905
push 8244
push 2432
push -5671
push -8890
pop
push 58
push 9472
push -507
pop
push 8863
push -2710
push -5977
push -7937
push -9902
push -9037
push 1464
push 6257
push -5761
push -567
push 4330
push 480
push -2247
push -5176
push -3345
push -1826
push 6935
push 630
push 3232
push -3296
push 2264
pop
push 2469
pop
pop
push 5574
push -7765
push -2547
push 8974
push -672
push -1110
push 5562
push -309518208
pop
push -6079
pop
push -3739
pop
push 6527
push 3550
pop
push -8844
push -2532
push -9958
push -8932
push 7629
pop
push 7023
push 9815
push -9521
push 1773
push -3648
push -3890
push 4842
push 813
push -247746786
pop
push -8278
push 9317
push 4021
min
push 9111
push -9977
push 889
push 9963
push 9340
pop
pop
push -2086
push 6326
push -1355
push 6953
min
push -9631
push -146737761
min
push -1237
push 9252
pop
min
push 4284
min
push 3790
push -1249
push 166103521
push -1122
pop
min
push -8669
min
pop
push 8224
push 2880
push -5212
pop
pop
push 6370
min
push 1756
push -7688
pop
pop
push -4451
min
push 6419
push 5348
push 4332
push 643
pop
pop
push 4140
pop
push -4088
push -9050
push 4125
push 3923
push -5132
push 5142
push -5007
push -528
push 6401
pop
push -2298
push -395601761
push -7771
push 3188
push 9197
pop
push 8095
push 2372
push 8978
pop
min
push -5416
push -2245
min
push -8589
push 7018
min
push 1165
push 5041
push -8735
push -4084
pop
push -9794
push 5914
min
pop
push 8762
push -8497
min
push -6467
push -5052
push 1555
push -2714
push -5754
push -3919
push -9816
push 8713
pop
push -6202
min
push -6412
push -2301
min
push 7977
push 7857
push 2671
push -7581
push 5943
push -9663
push 5037
pop
push -2851
push -1142
push -5795
push -9544
pop
push 4879
push -3817
push 9603
push -5765
push 1235
push 8623
pop
push -3500
push 1191
push -4708
push 9344
push -8784
push 5883
push 3422
push -2431
push 4306
push -4969
push -3940
push -1828
push -454
push -4140
push -4168
push 6157
push 7558
push -751
push -6575
push -2737
push 6865
push 9459
push -7514
push -777404397
push -2610
push -8640
min
push 2135
min
pop
push -1003
push -95
push -6727
push 157
push 3088
push -2757
push 4021
pop
push -7479
push -279
push -7198
pop
push -2958
push 1428
min
push -1516
push -2312
min
push 8713
push -3569
pop
push 7505
push 5637
pop
push 6160
push -7943
push -526
pop
push 7706
push -792
push 6873
push -4835
push 3052
push -1532
push 9906
push 4604
push 1494
pop
pop
push 1327
push 2641
pop
push -2106
min
push -2456
push 9790
push -868
push -1360
push -6897
push 6650
push 8390
push -4637
push 8646
pop
push -7066
push -9930
pop
pop
push -8405
min
push 3423
push -3200
min
push -1104
pop
push -2084
push -1104
push 7469
push -1517
min
min
min
push 6827
push 767
pop
push 4248
pop
push 5434
push 6960
push 776388263
pop
push 5177
push 1971
pop
push -3553
push 8185
push -4452
push 7923
push -1630
push 3235
push 9568
push -8275
push 8706
push -4512
push 3087
push 4436
push 6921
push -5854
push 3414
pop
push 6961
min
pop
push 695
push 6673
min
push 998
push 3750
push 1692
push -8510
push -9947
push 1530
push 1
push 8554
push 1037
min
pop
push -2001
min
push 6949
push -5392
push -2012
push -7607
push 9575
push 3008
push 9731
push -6890
push 426
push -7703
pop
pop
push 894
min
push -1408
push -8679
push -9362
push 6762
push 661
push -6127
push 657330717
push -2784
push -4202
pop
push 1815
push -9023
push -5240
min
pop
push 7299
push -2382
push 5308
push 6610
push 1294
push 5766
push -6497
push 5081
push -154
push -7870
push 805
push 7284
push -7337
push -219
pop
push 6795
push -641
push 6591
push -9955
push -2520
push 2196
push -3767
pop
push 8288
push -9968
push 6673
pop
push -8390
push 7820
push -9740
push 8961
min
push -1619
push 4296
pop
pop
min
push 6558
push -7654
push 5800
pop
push 5086
min
push 7109
push 1059
push -6645
pop
push -9174
push 5812
push 3317
pop
push 2957
push 4706
push 4200
push 6839
min
push -5443
push 3022
push 1525
push -9450
push 9264
push 7664
push 7909
push 1633
push 9694
pop
push 3078
push 6718
push 7367
min
push 1069
push -8895
push 4809
push -3532
pop
min
push -4627
push -7029
push -5197
push 3201
min
push -70
push -11645594
push -2349
push -3511
push -2801
push 5424
push 9209
push 3996
pop
push 8851
min
push 2491
pop
push 479
push -3212
push 2522
min
min
push -406222466
push -6720
pop
pop
push 6987
pop
min
push -8462
push 9518
push 5516
push -8448
push 6310
push -6467
push 6129
pop
push -2557
pop
push 8211
push -8329
push -4008
push 609
push 7504
push -9517
push 6955
push -9650
push 5420
push 7620
push 7506
push 4781
min
push -523220275
push 5309
push 6889
push 7265
push 2606
push -3251
push -4448
push -3153
push 8516
push 5204
push 2095
min
push 6149
push 8292
push 8787
push -3018
push 7768
push -4013
push -7803
push -4140
push -2956
push 8174
push 3117
push -2258
push -2655
pop
push 496
push -608979567
pop
push 2995
pop
push 5631
push 6356
push -7125
push -6673
push -2071
push -9834
push 7186
push -3958
push -1669
push -1085
pop
push -4353
push -165
push -3793
min
push 9022
push -8411
push -1511
push 217
push -8940
push 5195
pop
push -6468
push 7807
push -7597
pop
push -1012
push -8763
push -133
push 3229
pop
push 592
push 482268091
push 5217
push -3764
push -4150
push -9270
pop
push 903
push -6308
push -882
push 5731
min
push -4211
push -840
push 659
push -8635
push -2758
min
push -363
min
push -9607
push 8222
push -5032
push 3321
push -1259
min
push -9434
push 3951
push 3383
pop
push 8737
push 6511
push 7309
push 4865
pop
push 1602
push -1359
min
min
push 8799
push -2572
push 5232
push -4914
push 311
push -8452
pop
push -4861
push 6088
pop
push 6828
push -988
push 9273
push 7552
min
push -5391
push -7411
min
min
pop
push -8049
push -400
pop
push -7540
push -9405
push -5312
push 5828
push 3043
push 1335
push 9866
pop
push 4033
push 3723
push -2529
push -6120
min
push 3995
pop
push -202
push -6503
push -3756
push 9290
push 5114
push 4255
pop
push -9336
push 8357
push 6227
min
pop
push 3387
push -3355
min
push 4482
pop
min
push -8920
push 9550
push -520
push 9012
pop
min
min
pop
push 744
push -7977
min
push 3720
push -5
push -2036
push -7597
push 9864
push -8655
push 5822
push -9160
push -1106
min
push -4261
pop
push 3433
pop
push -8135
push 7906
pop
push -5416
push -6003
push 2068
push 8902
push 9250
push 7855
push 794
push -5102
push -243
push 2443
min
push -3677
push -5235
push -2043
pop
push 7223
min
push -1575
push -7854
push -2269
pop
min
push 8477
push -6394
push -6089
min
push -6043
push 1466
pop
push 4255
push 2553
min
pop
push -9855
push 6686
push -7212
push 9998
push -143
min
push -2628
push 5358
push 7662
push 9175
push -3896
push -7584
push -6691
push -1781
push -3184
push -9956
push 6485
push 887
push -8339
push 1691
push 6803
push -2538
push -3490
push 1284
push -8614
push 2121
pop
push -3343
push -2141
push 5479
push 4387
push 9723
push 7628
push 3168
push 274
push 7341
push 5982
push 344750624
push 9641
push -3954
push 6371
push 7569
push -5581
pop
min
push 5426
pop
pop
push 8359
pop
pop
pop
push 6884
push -4401
push 7661
push 2238
push -930499158
push -9476
push -4876
push 156
push -413
pop
push -8287
min
push -8824
push 1881
push 5740
min
push 850
push 6003
push 669139939
push 9356
push -5156
min
push -9222
push -8895
push 6552
push -3582
push -6089
push 7525
push -738
push 556
pop
push 5782
push -411
push -6412
push -9850
push -2347
push 1758
push 838
push -9433
push 4462
push -8336
min
pop
push 507
push -7247
min
min
push -6259
push 8422
push -7564
pop
push -7097
push 5624
push -684366108
push -7029
push 9935
push 545370092
min
push -217738010
min
push 4530
min
push -1705
push 6245
push -5243
push 1654
min
push -4429
push 2367
min
push 4482
pop
push -2698
push -4896
min
min
push -817703013
push 7557
push 7161
pop
push -5343
push 4542
push -4347
push 4850
push 3591
min
push 4697
push -917
push 4600
push 2511
push 9249
push -870294992
push -6663
push -8203
push -9882
push -54
push -4658
push -8560
push 9219
push -3332
push -3327
push -5616
push -6639
min
min
pop
push 997
push -895
push -1778
pop
push 3464
push 8067
push 903
push -712327033
push 2390
push 6207
push -931
push 3163
push 1470
min
push -4268
push 5482
push 5613
push -7103
push -4295
push 8316
push 7787
push 7677
min
push -7986
push 1147
push 5787
pop
pop
push -3738
push -6194
push -5404
pop
push 2248
push 7384
push -6986
push -851
push -1003
push -3269
push 7120
push 6910
push -4450
push 4513
push 2459
pop
min
push 6705
push 9376
push 7737
push -983
push -5844
push 1071
pop
min
pop
push 1783
push -8156
push -8260
min
push 364
push 8343
push 4339
push -8401
push -4275
push -8198
pop
pop
push 1888
push -8760
min
min
push -7063
push -7933
push 9245
push 5270
push 9633
pop
push -526
push -4235
pop
min
push -4518
pop
push -2470
push -8741
push -8814
push -3656
pop
min
push -4652
push -3542
push 6425
push -4976
push 8271
pop
push -6681
push -7289
push 3373
pop
push -6057
min
push -1066
push -461645518
push -542506176
pop
min
push -2514
push 31
push -771
push 6780
push -8965
push -3880
pop
push -2006
push -7506
push -4200
push -3575
push -9411
push 7282
push 5551
push -5835
push -4603
push -6519
push 5724
push -7438
push 6044
min
push -1278
push 1259
pop
push 3315
push 9599
min
push -3433
push -9253
push -5262
push -671
push -7742
min
min
push -784
push 4994
push -7722
push -1886
push 1696
min
push -3147
pop
push -9172
push -6841
push 1134
push -5500
push -532
push 395
pop
push -2360
pop
push 2522
push -9966
push -1099
push 428
push 2994
push 4369
pop
push -918051346
push 6205
push 4804
push -5866
min
push 9557
push -4738
push 596
push 1173
push -287200787
push 7250
push -8710
push 2579
push 1315
min
push -6757
push 2282
push 6200
push 9665
push -5817
push 2053
pop
push -9235
push 7681
push 9198
min
pop
pop
pop
push 2415
push 9004
min
push 5641
push 6167
push -5526
push 6155
push -2497
min
pop
push -6784
push 2955
push 8169
min
push -820
pop
min
push 4543
push 4802
push -7705
min
push -2257
min
min
push -6369
push -6392
push -8169
push 2305
push -9792
push 7558
push -8281
push 5806
push -4653
push -3555
push 4930
push 5058
push 8506
push 5872
push -5187
push 7688
push -3113
push -994
push -635
push 661
push 380
push 3954
push -2515
push 6067
push 1283
push 1834
push -763
push -1255
min
pop
push -3300
push -6393
push -8056
push -1435
pop
min
push -8731
pop
push -3813
min
push 4549
push -6597
push -8380
push -288
push -299
push 628
push 4045
min
push 2576
push 8183
push 4607
pop
min
pop
push 9397
min
min
pop
min
push -9683
push 7281
min
push -3
min
push 9076
push -9815
push -1580
push 7117
push 3936
push -1772
push 4119
push 4501
pop
min
push -2525
push -4619
push -7206
push -6463
push 3997
push 8494
push -543
pop
min
push 3549
push 733
push 7203
pop
push 7557
push 2609
push -8427
push -2252
push -8034
push -4261
push -278
min
push 7423
push -7216
push 7937
push -6132
pop
pop
push 6675
min
push -4596
push -7228
push -7245
push -3506
push -1094
push 7238
push 8516
push -7240
push 7335
push -4471
push 8667
push 2612
push 5281
push 6067
push -9204
push -682228098
push 7155
push 423
push -2599
push 7822
pop
push -7968
push -2243
push 1735
push 5425
push -6626
push 7080
push 6162
min
push 4958
min
push 9544
push 3745
pop
min
push -2424
min
min
pop
pop
push -5112
pop
push 2425
min
push -1841
pop
push -9525
push 1547
push 2461
push 3097
push 6898
push -313
push 5690
push 3626
push 7009
push 5833
push -3411
pop
push -2044
push 3970
push -6835
min
push 6204
push 9319
pop
push 3066
push -5681
push 394834514
min
push -3892
push 9761
push 4122
min
push -5282
push 6116
pop
push 104
push 367985701
push -9196
push -6274
push 542
push 7409
min
min
push -8802
push -3122
push -7531
push 1287
push 1060
pop
push -7796
push -4193
pop
push 8627
push -3694
min
min
push 2146
push 720
min
push -6691
push -9137
push 3772
push 1114
push -9580
push 1708
push 6253
push -8955
push 5821
push -3386
push -2354
min
push -3452
push 5721
push 2899
push -7189
min
push 8304
push -7723
push -6996
push 5139
push -8579
min
push -9198
push -582
push -6508
push 799
push -7527
push 9619
push -7727
pop
push -8649
push -4897
push 6675
min
push -4203
push -2732
min
push 9941
push -6313
push 2928
push 9854
push -7110
push 298
pop
push 6682
push 9505
min
push -7722
push -7268
push 6323
push 602
push -1888
push -6907
push 655
push 9229
push 2959
push 340
push -6219
push 8644
push 1347
push 8685
pop
pop
push -9602
push 584
push 297819816
push 6920
push 5610
push 9673
push -7563
push -9748
push 4989
push 7798
push -9660
push -9170
push -9799
push 7128
push 6737
push -5527
min
pop
push -6764
pop
push -3311
pop
push -4793
pop
push 9192
push -8962
min
push -698181293
push 2680
push -5240
push 9014
min
min
min
push -14
push 4461
push 3177
pop
pop
push 7423
pop
push 9051
push 357411991
pop
push 9912
push 3579
push 3819
push 170
push 7399
min
push 9047
push -1540
pop
push -5297
push 2789
push -7458
push 5584
push -179
min
push 1902
push 6825
min
push -6499
pop
push 6951
min
push 1705
push 9588
pop
push -3315
push 9553
push -9556
push -5736
push 1669
min
push 590
min
push 2035
min
push -4964
push -9870
push -2363
push -314
push -4746
push -3368
push -2488
push 6009
pop
push -8555
min
push -809
pop
push 3566
push 8547
push 1158
push 8374
pop
min
push -8686
push 2383
push 154
push 8823
push 5361
push -6931
pop
push 6956
push 6626
min
pop
push 1726
push 8638
push 4131
pop
pop
push -6792
push -93593309
push -1780
push -6152
push -6745
push 2691
push 55
pop
pop
push 3448
push -9505
pop
push 8538
push 1425
push 3105
min
push -3677
push -6790
min
push -9143
push 6699
push 721930516
push 9407
push -4727
push 9181
push -8218
push -5292
push -6919
push 1289
push -563
push 3963
push 8485
push 3993
push -5533
push -6871
pop
push 8323
push -6716
pop
push -585666238
push -4838
min
push -747
push -2095
push -2107
push -3736
pop
pop
push 4977
min
push -5526
push 2487
min
min
min
push -618
pop
pop
push -5952
push -9771
push 1963
push -1701
push 2350
push 8826
push -9029
push -3538
push -9419
push 7011
push -9421
push 20181205
push -9087
push 1505
push 5480
push -2880
push -2882
push 3051
min
pop
min
push 234
min
pop
push -906136390
min
pop
push -3297
push -8768
pop
push 4615
push -2852
push -8612
push -8690
push -7762
push -4891
min
push 8876
push 8693
push 6918
push -7852
push -7331
push 1755
push 2458
push 353685426
pop
push 2625
min
pop
push -6142
pop
pop
pop
push 1286
push -8141
push 8431
push -570
push 753
push 5102
push 7470
pop
push -1347
push -2988
push 5590
push -6606
push -1550
push -2599
push -7970
push 132
push -1141
push -8927
min
push -8352
push 186
push 7604
push -448
push -273
push 5339
push -856
min
push 8200
pop
pop
push -6368
push -769
push -2320
push 6413
push -7571
push 3864
push -1686
push 5880
pop
min
push -128606151
pop
push 4056
min
push 8914
push 5681
push 224
min
push -3525
push 1373
push 6141
push -7951
push 402
push -4096
push 673
push 4104
push 3274
pop
min
push 8508
push -4359
pop
push 850
push 5967
push -7818
push 1752
push -1562
push 6059
push 857
push -6085
push -7054
push 4034
push 720
pop
push -2560
push 9691
push -4960
push -3476
push -9274
push 9368
push -4275
push 20
min
push 5033
min
push 6314
pop
push 8418
push 4979
push 6094
push 6685
push -1965
push 3072
pop
push -1395
push -5520
push -7342
push -7280
min
push -8701
push 810
push 9875
pop
pop
push 4199
push -2855
push 9472
push -5200
pop
push -1770
push 8329
push 4560
push 6629
push 8162
push 2684
push -3335
push -2011
push 7138
push 3321
push -777
push -8830
min
min
push 4288
push -9253
push 8482
push 3611
pop
push -2801
pop
push -5972
pop
pop
min
pop
push -4518
push -508
push -7184
push 9408
push -3003
push -9590
push -25
push -2121
push 9972
push -1928
push -3238
push 9755
push 4730
min
min
push -9558
push 7996
push -6075
push 7462
min
min
push 787056725
push -9267
pop
push -5120
push -6192
pop
min
push -331
pop
push -4928
push -6324
push -6299
pop
pop
push -8642
push 2168
push 6640
push 3204
push -115
push 9723
push 1655
push 7061
push 9376
push 4184
push -763
min
pop
push -3383
push -501
min
push 8650
push -9217
push 3883
min
push 3587
push -6542
push -4608
push -8949
push 5833
push 4108
push 5751
push 2245
push 8412
push 6369
push 1630
push -484
push -3897
push 5182
pop
push -5165
pop
push -706
push -5032
push -7131
push -3951
push 319057663
pop
push -9308
push 6079
push 4964
push -428
push -5642
push 7483
push 8334
push 7542
push 7850
min
push -7670
push -5974
push -1969
pop
push 6315
push 8918
push 8815
min
push 1320
push 4827
push 9751
push 4303
push 2125
push -2273
push 6171
pop
push -2091
min
push 4562
push 3277
push 4255
min
push -9599
min
push 5019
push 8703
push -2978
push -16781883
push 7631
push -6185
push -4312
push -7976
pop
push -246285125
push -9029
push -4696
pop
push 4098
push -7182
push -5180
push 6466
push 2242
push 5886
push -3201
push 4824
push 8979
push -8481
min
push 1235
pop
push -4106
push 97
push -4819
push 7229
min
push 666
push -5870
push -8858
min
push -5705
push 1828
push 9933
push -6999
push 437911962
push -5835
min
push 4253
push 9297
min
push 5435
push -7725
push -7785
min
push -6055
push -9996
push -5831
push -8830
pop
push 5375
push 97096983
push 5502
push -7007
pop
push -8555
push 5058
push 8722
push -7319
push -1811
push -3766
pop
push 4778
min
push -1348
push -6905
push -7027
push 3430
pop
push 9864
min
push 8700
push 7198
push -5882
push 5612
push -5596
push 347
push -7454
min
push 1089
push -1468
push -6932
min
push 5292
push -733
pop
pop
push 1308
min
push 7414
push 4041
min
push -9226
push 4378
push -6789
push -3017
push 505
push 764
push -465
push -1712
push -1616
push -7427
push -6895
push -1508
push 8186
push -620
push 8940
push 1105
push 5467
min
pop
push -502
push 2273
push -6601
push -8871
push -8033
pop
push 6280
pop
push -2482
min
push -4814
push 962
push -6933
pop
push 876
push -7832
pop
min
push -8532
pop
push 6625
push -1421
pop
pop
push -7812
push -340
min
push -3414
pop
push 6569
push -1561
push -1602
push -2599
min
push 19562377
push 625
pop
push -5869
pop
push -5047
push 9931
push -6787
push -4589
min
min
push 6926
pop
push -6982
push -9279
push 1527
pop
push -8479
push -1271
push -1775
push -3494
push 2329
push -9899
push -6997
min
push -7423
pop
pop
push 4693
push -4293
push 2848
push 2521
push 5062
push 4906
pop
pop
min
push -627
min
push 2433
push 4033
push 4172
push -2728
pop
push -553700516
push 1054
push 453939736
pop
min
push -6258
push 9440
push -953
push -8738
push -5826
push -7174
push -717894045
pop
push 3952
push -7842
push -8322
push -8619
push 2334
push 3463
push -2240
push 3042
pop
min
pop
min
push 3530
push 5971
min
push 5704
push 1944
push -8299
push 7061
push 8010
min
push -9182
push 9895
push 9712
pop
push 8293
push 8115
push -4009
push 6696
pop
pop
push -7439
push 7103
min
min
pop
push 7712
push 7167
push -1513
push 2934
push -1862
pop
push -7587
push 299
pop
push -1517
push 3669
push -3274
push -7923
push 4022
push 3708
push 1800
pop
push 2298
pop
push 616
pop
pop
push 6873
min
push 1896
push -9500
push -5665
pop
push -458
push -1048
push -8309
push 8300
push -2424
push -3149
push -6422
push 8799
pop
push 9238
push 8297
push -9479
push -9905
push -3652
push 8722
push -4195
push 5620
min
push 5096
push -7440
push 7507
min
pop
push -4879
pop
push 5572
push 6955
min
push 8748
push -8202
push 3654
push 5203
pop
push -2793
push 3092
push -1645
push -541
push 6729
push 7867
pop
push 5192
push -5092
push 7482
push 8113
push -9586
push 3535
push -767
push 1885
pop
push 1593
push -1012
push 187
push -1490
push 9944
push 1572
pop
pop
push -3149
push 353
push -4709
min
push 8313
push 5608
push -5638
min
push -9953
push 5780
push 3331
push -2518
push 1731
push 6599
push 4361
pop
push -8719
pop
pop
min
push -6685
push -1325
push -5388
push -281748644
min
push 436799732
push -2765
min
push -5000
push 8092
pop
push 5079
pop
push 6919
min
push -8282
pop
push 5713
push -1637
push -7253
push 346834143
push 2955
push -3489
push -3091
min
push 5693
push -3571
push -191
push -8759
push 6397
push 8164
min
pop
pop
push 544
push 7905
push 6438
push 1849
push -347
push 8550
push 5568
pop
push -2508
push -1091
push 3564
push 8454
push 5860
push 7524
push 5140
push -1394
push 1361
push -1023
push -8781
push 5897
pop
push -4145
push -3513
push -9517
pop
push -5188
push -1456
push -1562
push -4647
push 7233
push -81
push -514
min
push -9559
pop
min
push -1864
push -9877
push -6997
push -6514
push -5276
push -2245
push -9618
push -6973
push -3563
push -8091
pop
push 3038
pop
push 4107
push -6575
min
min
push 2783
push 7957
push -4541
push -3235
push 4505
push -4630
push 6404
min
push 31
push 9036
min
push -819203828
push -1990
pop
push 4466
push -2815
min
push 3415
pop
push 3855
push 5786
push -2750
min
pop
push 4459
push -3974
push 7498
push -7738
pop
push -1013
pop
pop
push 6996
push -9088
push -618269605
min
min
min
pop
push -9552
push 1036
min
pop
push 5452
push -9948
push 7219
push -9792
push 3532
push -6428
push 8718
push 3802
push 655
min
push 4603
push 696
push -7491
push 5467
min
push 6197
min
push 916
push -2289
push 7127
push 2555
pop
push -5148
push 1528
push -7111
push 4271
push 8993
push 9808
push -8922
push 4499
push -5262
push 1081
push -4505
pop
push -5089
push 452
push 8322
pop
push -1292
push 9840
min
push -9569
push -7577
pop
push -3522
push -8170
push 9897
push -9841
push -68
push 2203
push 7715
min
push 292
min
min
min
push -3159
push -1632
pop
push -8630
push 1222
min
push -2030
push 5867
push 1632
push -7141
push -9521
min
push -4069
min
push 7772
push 6843
push 9242
push -5341
push -9678
push -8301
push -1397
min
push 7665
push -7735
push -7466
push -373
min
push -3567
push 7382
push -1658
pop
push -7974
push -4556
push -5389
push -1263
push -1497
push 9762
push 2350
push 1658
pop
push 9765
push 4601
push -2779
push 7692
push 7277
push -7346
pop
push -5524
pop
push 2871
push -1397
push 5128
push -3702
push -9701
push -9083
push 4274
push -491687648
push -7027
push 1587
min
pop
push 787
push -1708
push 5197
push 846518261
push -404
push -3322
min
pop
pop
push -4505
min
push -3873
push 6843
push 633
push -5665
push 2546
push 7773
push 9122
push -7526
push -8090
pop
push -5788
push 4914
push 6213
pop
push -9535
pop
min
pop
push 8647
min
push 1929
push 6031
push 5408
pop
min
push -7806
push -1075
push -1514
pop
push 5441
push 5427
push -7871
push -3569
pop
push -4118
push -9781
push 4563
push 389
push 418935721
push 3602
push 7289
pop
pop
min
push 6595
push -308
push -6920
push -3800
push -5019
push -6958
push -2759
push 1595
push -1209
push 7284
push 7183
push 856
push 8902
push 1280
push 7412
push 6580
push 3641
push 9753
min
push -4277
pop
min
pop
push 3893
push -776
min
push 4172
push -4929
min
push -7807
push -811862853
push 7829
push 3216
push -7427
push -9640
pop
push 532
push 5194
min
push 297
push -332
push 536
push -7417
min
pop
pop
min
push -7708
push -9845
push -1297
pop
pop
push 975227568
min
push -3073
push 8761
push 7740
push 1679
push -9484
min
push 2410
push 4433
min
pop
push -8081
pop
push 26
push 4119
pop
push 8729
push -547
push 5067
push -3754
push -6219
push -2721
push 7117
push -9229
push -6605
push 6138
pop
pop
min
push -7230
push -9083
push -7136
push -591
push 7803
push -954771074
push -7989
push 7623
push -9517
push 192
push 765
push -2260
push 8040
push 9007
pop
push 3670
push 5883
push -396
push -496313123
push 6102
pop
push -2992
push 8435
push -8824
pop
push 5099
push -2364
push -5216
pop
push 132
min
pop
min
push 4283
min
push -5005
push 1158
pop
push -2115
push 5956
push 580
push 8785
pop
push 5950
push 3300
push 2260
push 6451
push 1638
push -8885
push -7003
push 8685
push 304
push 7051
push -1087
push 2350
push 6705
push -6014
push -4890
push -1321
push 1460
push 1121
push -2702
push 4207
push 1723
push -2573
push 1606
push 6601
pop
push -2608
push 5080
push 6679
min
push 4611
pop
push -8907
push -5458
push 8517
push -628
push 7821
push 5674
push -5431
push 3961
push -685
push -2475
push 6720
push 2793
push -5120
push -5384
push -6643
push 8136
push 6181
push -3695
push -2746
push -640
push 9669
push 9126
push -8838
push 6349
min
push -3104
push -2967
push 6572
push -8400
push 5859
pop
min
push 4748
pop
push 9491
push -2466
pop
min
pop
push 7914
min
min
push 8727
push -874
push -3012
pop
push -1764
push -6414
push -3661
push 4518
push -807
push 3574
pop
push 139
push -1470
push 9894
push -2158
min
push 8046
min
min
pop
push 1904
push -6506
push 7417
push 4816
push -489
push 389419381
min
push -4373
push -4389
min
push -1859
push 6578
pop
pop
push 7496
push 752421715
push 2949
min
push 7859
push -1301
push 7339
push 8548
push 3337
min
push -3508
min
push 4264
push 8047
push 9089
pop
push 9777
pop
pop
push 4885
push -9546
push 9783
push 9654
push -4221
push 4532
push -4704
push -8055
min
push 7300
push 5391
push -3028
push -9977
min
push -9611
pop
push -1652
push -4920
push -1958
push -3976
pop
push 3445
push 2807
push -5974
min
pop
push 5792
push 8355
min
push 9185
push 2334
min
push 9410
push 4977
push 951
push -3277
push 1618
push 6360
push -7252
push -4743
min
push 3828
min
min
pop
push 7938
push -5689
min
push -861
push -1434
push 7406
push -7472
push 32
pop
push -6199
pop
push -1423
push 6798
push 8192
push -5905
push -8735
push -9775
min
pop
pop
push -4218
push -6542
push 5485
push 7523
push -3604
push 2097
push -2268
pop
min
push -9988
min
push -149
push -6623
push -5373
push -3657
min
min
min
push -9644
push -2950
push -4997
push 852
push 9573
push -2870
pop
pop
pop
pop
push 9192
push -7872
push 8655
push -7910
push 318230254
pop
push -7523
push -6272
min
pop
min
pop
push -7503
pop
push 5297
push -3728
push -8658
push -841
push -8348
min
min
push -8576
push 5123
push -1830
pop
push 7520
push 7665
push 2999
push 4
push 7375
push 1633
pop
push -6947
min
push -5640
min
push 8732
push -2333
push -4446
push 9427
push -7329
push 3320
push -920
push 604352955
push 7176
push -1750
push 2742
push -2226
push 8192
push 769
push 8274
push 94
push -1430
push -3564
push 3319
pop
push 6022
push 1549
push 4496
push 8595
min
min
push -8219
pop
push -3036
push 2108
pop
pop
push 3532
push -7005
push 2439
push -2117
push 1400
min
push -5196
push 5855
push -1526
push -3996
push -3928
push 4928
pop
push -4032
pop
push -3750
push 8146
push 3905
min
push -561
push 5405
pop
push -3654
push 563
push 5915
push 5664
min
push 2901
min
push 3126
min
min
push -6697
push 4909
push -6718
push 4064
push -2045
push 5397
push 9710
push 6321
push 9455
push -5737
pop
push 3803
push -5963
push 6106
push -31248153
push 9936
push 3347
push 1880
push -2009
push 9557
push -7144
min
push -3478
push 1429
push -7512
push 8378
push 7579
push -8295
push 3634
pop
min
push 3405
push -2581
push -8028
push 9861
pop
pop
min
push -2828
push 7052
push 811
push -8096
push 3550
push 7567
push 8842
push 6016
push -9259
push -729
push -1229
push -132
pop
push -1089
push -6813
pop
push 1262
push 1510
push -6230
push 5854
push 2341
push 4260
push -134
push -843
push 7276
push 9882
push -3717
push 8394
push 5681
pop
push 8035
push -900
pop
push -5224
push 4507
pop
push -763
push 7924
push -7350
min
min
push -4410
push -9517
min
push 1185
push 8267
push 8480
push 3392
pop
push 5263
min
push -4454
push -5146
min
push 3190
push -8266
push 8032
push 1734
min
push -6296
push 3702
push 2680
push 4965
push -5262
push -2806
push 1394
push -4102
push -8925
push 6347
push -541
push 1044
push 9353
push 9599
min
push -8161
push 5300
push 7467
push 1818
push 6212
push -4246
push -1267
min
pop
push -4359
push -583733319
push 8206
pop
push 4952
push -1730
push -3404
push 9156
min
push -9814
push -6268
push 2587
push 3673
pop
pop
push -9597
push 4719
push -9772
min
push 4126
min
push -4282
push 9801
pop
min
push 6460
push 1519
pop
push -3616
push -9055
min
push -4127
min
min
push 39
push -58
push 6753
push -4253
push -7206
pop
push 715
push -5389
pop
push 316
push -6101
pop
pop
push -7971
push 3448
push -6263
push -1299
min
pop
pop
push 4095
push -8768
push 9702
push -8713
push -683
push 2718
push 7878
push -3063
push 539152841
pop
push -9162
push 4190
push -1008
min
min
push -8119
push 5037
pop
push -9682
push -1271
pop
push 5992
push -5201
push 979
push 2102
push 5267
min
push 6380
pop
push 764
push 2615
pop
min
push 8695
push -1706
pop
push -5986
push 8281
pop
push 1986
pop
push -7856
push -5357
push -6932
push 325
push -3747
push -87
min
push 5735
pop
push -3213
push 4402
push 6817
push 1662
push 4857
push -6736
push 5525
min
push -7731
push -97
push -9614
min
push 4959
pop
push -3294
push 8866
push 7329
min
push 4259
push -1823
min
min
push -2186
push -2007
push -6515
push -3184
push 737
push -8591
push 678
push -534
push 9228
push 4172
pop
push -8889
push 1012
push 3412
push -2491
push 9758
pop
pop
pop
push -448316875
push -4557
min
min
push -9476
push 621
push -3533
push -8637
push 9425
min
push 3433
push 7831
push 1721
push -8529
push -6948
push 4480
min
push -6798
push -1629
push 1980
push -6047
push -9797
push -8012
pop
push -1710
push 4655
push -389
push -7700
push 6775
min
push 9264
push 7599
push -1137
push 7612
push 5220
push -792
push 7639
push -161
push -7584
push -7530
pop
push -8214
push 51
push -2571
push 1029
push 9760
push -6028
push 3460
push 9694
pop
push 4898
push 195
pop
pop
min
push 748
push -7907
push -4271
push -1540
push -7913
push -7456
push 9331
push -8621
push -7660
push 1203
push 378
push -4902
push 7096
pop
push 7491
push 5925
push 6807
push -3576
pop
push 665
push -9603
push -8548
push -3241
push 5728
push -9075
push -3884
push -7522
push -7128
push -7405
push 8802
pop
push 2426
push -6347
push 3488
push 4277
pop
min
push 7463
pop
push -6716
push 5533
pop
push 2725
push 7663
push -9597
push -5405
push 6160
push -4575
pop
push -8875
push 4122
push 6216
push 8971
push -8953
push 4114
min
push 291
push -210
push -1771
push 6645
push 649
pop
push -4597
pop
push -9444
push 3431
push -5169
push -5936
push 9012
push -6452
push -7770
push -477732689
min
min
pop
push -909
pop
push 3263
push 305
min
pop
pop
push -1637
push -7403
push 5663
push -4641
push -4036
pop
push 6370
push 4868
push -4832
push -7227
min
push 7006
push 2597
push 9182
push -7946
push -8782
push -2321
pop
min
push -7634
push -2950
push -1175
push 761
push 7832
push 4164
pop
min
push -6662
pop
push -6639
push 7610
push -9420
min
push -6337
push 9850
push -4723
min
push 1533
push 8059
push 8178
push -1878
pop
push 6755
push -344
push -5698
push 628396180
push 605815997
push -2454
push -3360
min
push -3318
min
push -8509
push 272
push -5522
min
push 6111
push 7291
push -226
pop
pop
pop
min
push -3063
push 5983
push -4712
push -1796
push 6332
min
min
push 5087
push 9191
push 3120
push 2268
push -8662
push 4106
push 2348
push -5613
min
push -5182
push -740
push 7827
push -5977
min
min
push -2185
push -5650
push 5104
push 4790
push -5286
push 1567
push -4085
push -1440
push 5240
push -7128
pop
push -3965
push 3390
push 8791
push 4667
push 6993
push -3948
push -2306
push -8325
min
push -869
push -3287
push -5038
push 9323
push -7866
push 893
push -1290
push -7522
min
push -8851
min
push -4396
push 2616
push -9141
push 9744
pop
push 1636
push -7749
pop
min
pop
min
min
push -9494
push -5640
push -253
pop
push -3633
push 3593
push 6126
pop
push -3403
min
push -2166
push -8201
push 4286
push 7366
push 7377
push 8817
min
push 8297
push -9518
push 4309
push 478003832
push -1824
min
push -1293
push -7643
min
push 8299
pop
pop
push -6927
pop
push 3710
push -9365
push 564
pop
push 1130
push -8044
push -8955
push -5627
push -5668
push 6421
push 8919
push -904
pop
push -3597
push -2965
pop
push -6136
min
push 313
push -1162
push -9806
push 7360
push -6687
pop
push -1650
push 9687
pop
push -35
push 5739
push 2235
push 6694
pop
push 7604
push -9086
push -1230
push 929038974
push 343
push -2130
push -1207
push 3108
push 5253
push 8579
pop
push -7268
push 921
push -5624
min
push -799
min
push -9170
push -2733
push -7314
push 9143
push -46
push 5872
push 6313
push 9369
push 41
min
push -6912
push 9230
push 1485
pop
push -5390
min
push -5422
push -2429
push 5511
push 9445
push 5060
pop
push 8189
push -1189
push 6770
min
push -8108
min
push -3059
push -1104
pop
push 4535
pop
push -3061
push 4449
pop
push 803
min
min
min
push 2712
push -884140503
push -3449
push 9820
push -8689
push 2248
push -3458
push 3309
push -705
push -4727
push -7067
push -575
push 2450
push -176
push -9499
push -2643
min
pop
push -4260
push -5059
push 7998
push -3638
push -3323
push -9983
push 7333
push -7585
min
push -5270
push 339643810
pop
push -7641
push -6224
push -3460
push -2665
min
push 5105
push -798
push 3738
push -8518
push -3387
push -7232
min
push -3166
push 5483
push -6803
min
pop
push -4929
push -8211
push -6549
min
push 1048
min
min
pop
min
push -522245069
push -5782
pop
push 2879
push 3140
push -3723
pop
pop
push 1279
push 8018
push -183
pop
push -9276
pop
push 8717
push 232
pop
push 879
push 1728
push -6523
push 2110
push 9253
pop
push 5828
push -3488
pop
pop
pop
push 3754
push -2566
push -2588
push 292
push -342
push -562
pop
push 8590
pop
push -6549
pop
push 2337
push 973631937
push -1701
push -1245
push 8500
push -4946
push -8363
push 6445
push 8608
min
push 890810277
pop
push -7550
pop
push 2428
push -9200
push 9665
push 5820
push -2156
push 4657
push -5498
pop
push 9518
push -6185
push 663
push -6040
push -8173
push -6945
pop
min
push -8817
push -803
push 4807
push 6427
push -6317
push 6855
push 2461
push 4715
pop
push -4955
push -2636
pop
push -5716
push 3178
push -1033
push 5439
push -2560
push 292904186
push 6605
push -8762
push 4777
min
push -780
push -730856230
push -4212
push 876
push 8978
push 9690
push -941
push -4150
push 8762
min
push -7632
push 1809
push 330
pop
push 563340448
push -4333
push 7242
push 28
pop
pop
push 4864
push -5406
push 546828693
min
push -4867
push 5469
push -6830
push 6551
push -8060
push 259
push 166
push -6774
push -6311
min
push 561
min
push -751
min
push 4649
push -1334
push 6983
pop
push 9701
min
push 3759
min
push -5699
push 2750
push 9753
pop
push 4969
push -5940
push 6395
pop
push 7979
push 8059
push -1655
push -5045
push -727242657
push 6088
push -7497
push 6655
push 5848
push -8233
push -3453
min
push -4209
push -4625
push -5107
push 3750
push -6464
push -8695
pop
push -4676
push -2781
push -5844
push -7218
push -4219
min
min
push 8307
push -2678
push 2107
push -3148
push -3640
push 509
push -7207
pop
push 8463
push -6536
pop
push -4220
min
push 7814
pop
push -3230
push -5895
push 8647
min
push 2296
push -4114
push -9793
min
push 3130
push -6731
push -6829
push -6693
push 2595
push -4594
push 2206
push -2796
push -2828
push -2402
push 5165
push -1968
pop
pop
min
min
push 2552
min
pop
push 8010
pop
push -7678
push -9622
min
push 5008
min
pop
push 1697
pop
push 7725
min
push 5447
push 5102
push -3514
pop
push -9444
min
push -4373
push 7139
push 4211
push -2673
push 1359
min
push 274
pop
push 4175
push 7266
push 873
push -4935
push 2744
min
pop
push -4161
pop
push 6198
push -3536
push 1900
push 4284
push -5947
push 4330
push -3618
push 2714
push -1721
pop
pop
pop
push 1010
pop
min
push -5604
push -7934
push -5176
push -779617267
push -4614
push -4174
push -5777
push 1015
push -9826
push -9801
push 3173
push -6226
push -4976
push -2687
push -2110
push 6068
push 2533
min
min
min
push -6112
pop
push 3122
push -7981
push -9265
pop
push -3602
push 753
pop
push 3482
push 8723
push 1912
push -6462
push -7998
pop
pop
push -265
min
pop
min
pop
push -4218
push -7388
push -5502
push 1954
min
min
push 3512
push -4095
push -2521
min
min
push -9306
push 136
push 6304
pop
push -6393
push 3125
push -1325
push -6506
push -306
push -7654
push -5025
push 713268525
min
push -455864923
min
push -9452
push 513
pop
push 2161
push -6369
push 1208
pop
push 1741
min
push -3763
push -9924
push 7215
push 9266
push 8863
pop
push 4375
pop
push 1036
push 928
push -7070
push -791007960
min
push -6122
push 2202
min
push -3733
push -1264
push 5882
push -5422
push 3186
push 3825
push -9441
push -6173
pop
push -5657
push -5508
min
push 3488
push 7909
push -593
push -8173
push -7982
push 169
push 5301
min
pop
push -2607
push 3593
push 6283
push -6607
pop
push -572
push 6186
push -4647
push 591683071
push -4713
push 130241706
push -2434
push -3186
push 730
push 899
push -7460
push 7174
push -1280
push 3141
pop
push -2439
push -1155
pop
min
push 4772
push 6283
pop
push -7727
push 6355
push 4393
pop
push -4490
push -9693
push 5595
push 7998
push -7897
push 1934
push -1667
push 926
min
push -8930
push 1145
push 6799
push 991
push -6425
pop
pop
push -2738
push -5073
push 5183
pop
min
pop
push -3204
push -3849
push 370
push -3337
push 6454
push 992
push 5640
push 2920
push 2502
push 620
push 1034
push 1999
pop
push 210
min
pop
push 5664
min
push 9930
push 8898
push 3569
push -1224
pop
push -557
min
push -5730
pop
min
pop
pop
min
push 4991
push -3467
push -1464
min
push -2296
push 8195
push -1856
push 5465
push 198
push 9456
push -141
push 7509
push 7273
push 5415
pop
push 8158
push 4484
push 5260
push 2570
push 3496
push 8156
push -2528
push -74002987
push -4475
min
push 7222
min
push -5850
push 5605
push 2563
push 9262
min
pop
push -6390
pop
push -4395
push -6376
pop
push -612052327
push -3388
pop
pop
min
push -8866
push -5310
push -8069
push 2868
push -7197
push -28
min
push 1882
min
push -8465
min
push 845
push 8833
push 492628620
push 4331
push -5257
push -868720711
min
push -7062
push 5977
pop
push 2021
push 4754
pop
push 4988
min
push 9500
push -4619
push 5455
push -776
push 8223
push 899
push 1436
push 26
push 87
min
push -6019
push 6033
pop
push -4804
pop
push 1252
push 9814
push 710
min
push 3437
pop
min
push -305
push -8294
push 6956
push -7022
push -5658
push -4079
min
push 893
push -3172
push 1967
min
push -773
pop
pop
push 2310
push 5604
push -5619
push -4890
push -3570
push -6463
push -7306
push -2280
min
pop
push -146806637
pop
push 7403
push -8780
push -6260
push 5830
min
push 3203
push 9875
push -5618
push 830
push -6819
push 3653
min
push -9773
push 3834
push 3792
pop
push 5923
pop
push -9140
push 8580
push 8963
push -6752
min
push -5909
min
push 53086679
push -1789
pop
push 9432
pop
pop
push -6171
push -6069
push 6961
push 1442
push -5650
push -4246
push 7322
pop
push 990321524
push -2043
push -5530
push 5716
push -6248
push -7182
push -3392
min
push 7890
min
push 1339
push 2867
min
push -7004
push -1386
push 1716
push 420
push 4071
min
push -4956
push -5967
push 1495
push -6256
push 5235
min
push -220
push -7667
push -2580
push -3633
push -5241
pop
push -2447
push 5864
push 5165
pop
push 606154992
min
push 2261
push -8221
push -8270
push -9856
push 9584
push 3591
push -5674
push -495
min
push 2675
push -534
push 7187
pop
push 8253
push -8487
push 5071
push 1790
pop
pop
push 596
push 8552
push -8439
pop
min
push 2282
push 3169
push 7340
push -226
push -587
pop
push 2758
push 9779
push -968
push 1575
push 5901
pop
push -4594
push 4504
min
push -7360
push -8647
push 5957
push 9385
push 6297
push -9660
push 9803
push -7849
push 7446
push -8704
push 432
push 32
min
min
push 9793
push 9741
push -3021
push -6184
pop
push 7918
push -2609
push 1120
pop
min
push 6060
push -4286
push -8023
push 5813
min
push -5717
push -7709
pop
push 4330
pop
push 5945
push -1364
pop
push -3388
push -5569
push -7676
push -8774
push -2147
push 2335
push -1
push -4867
push -9251
push -8927
push -7277
push 9805
push -7953
push -4931
min
push 2892
min
push 7462
push 3212
push -8301
push 2060
pop
min
min
push -49
push 5786
pop
push 2782
push 5570
push -4071
push -4177
push -4330
push 6799
push -1111
pop
push -704408103
push 1722
push 6218
push -408
min
min
pop
push -1421
push -9830
push 9051
push -3701
push 9289
push -9493
push 4728
push 7423
pop
push 980703306
push 498
push 7284
push 1642
min
pop
push 479780236
min
min
push -5844
push -2508
push -8031
push 8990
push 5854
pop
push -90977147
push -6862
min
push -5215
min
push -8167
push 8951
push -461
pop
push -7265
push -303
push 6219
min
push -899174244
push 8248
push -640
push 6025
pop
push 6431
push 4422
pop
push 3844
push 1004
push -6426
push 7397
push 3243
min
push 6605
push 8615
push -4333
pop
push -2334
push 1308
push 6801
push 353
push 5333
push -2904
pop
pop
pop
push -3758
push -3895
push 7252
push -5097
push 3027
push 7806
min
push -7423
push 2992
push 7097
push -3555
min
push -6558
push 3835
push 2700
push -176
push 9729
push -3044
push 8000
min
push 5044
push -9684
push -9567
push 7797
push 4480
push -7408
push 4053
push 4449
push 7624
pop
push 1735
min
push -4983
pop
push 4971
push -3961
push 9647
push -9461
push 9359
push -163
pop
push -7705
push 4161
push -8751
push 8604
min
push 2297
push 5189
push 6212
min
push -128
push -6707
push 656219412
push -2634
pop
push 8345
push 2589
push -5416
min
push 9315
push -6794
push -5056
push -5989
push 6698
pop
push 7149
min
push -9591
push 2548
push -9601
push 2
push 3525
push 4394
min
push 178
push 455
push -3416
push 2313
pop
push -3128
push -3740
push -4120
push 2277
min
push 8930
push 4400
push -6921
min
push -4858
push 3435
min
push 1914
min
min
push 4254
push 3624
push 2329
push -489
push 3821
push 7106
push -6153
push -3889
push 7828
push -3471
push 9716
push 5358
push -4318
pop
push 5244
push -5359
push -81
push -9513
push -3823
push -9415
min
push 6004
push 179
push 2467
push 2760
push -8523
push 3514
push -8231
push 7463
push 608653012
min
push -3716
pop
push -9897
push 7568
min
push 5026
push 2547
push 2459
push -9261
push 3302
push -7641
push -6779
push -3391
push 6746
push 3007
push 1292
push 1559
push 9365
push -1624
min
push 2273
push -4668
pop
push -1719
push 2119
min
push 8297
push -4783
push -8729
push 3499
push 6762
push -8785
push -7920
push -302766117
min
push -6733
pop
push -8080
push 680
push -4758
push -2048
push 2677
push -2377
pop
push -2279
push 749
push -3468
pop
push -7272
min
min
push -4761
push 9769
push -5629
push -274
min
push 2878
push 8462
push -6984
push -5141
push -1372
pop
push 1280
push 2742
push 5022
push 8674
push -5923
min
push -7303
push 9523
push -296
push -371
min
push 2801
pop
push 1328
push 3439
pop
push -650
push 4444
push -639
push 8281
push -4860
pop
min
push -7472
push 6396
pop
push -2452
push -6005
min
push 9615
push -2495
push 268
push 7945
push -5808
push -2115
push -1591
push 6515
push -3861
pop
push 7056
min
push -1223
push -1280
push -4839
push 6461
push 544
push 5059
pop
min
push 1155
push 8584
pop
pop
push 3753
push -236
push 209
push -2662
push -742
pop
push 5732
push 756045892
min
push 2029
push 6313
push -2092
push 3619
min
push -3108
push -5770
push -7088
push -5099
push -1354
push -3607
pop
push -4125
push -4289
push 7452
push -3857
push 4394
push -28
min
push -2405
push 1591
push 4297
pop
push -5596
push -2515
push 7649
push -3043
push -5265
pop
push -5792
push 625
push 6752
push 7424
min
push 219
pop
push -3365
min
push 6549
push -8532
push 1269
pop
push 9682
push 6006
push -1284
pop
pop
push 6463
push 5774
push -8359
push -3866
push 3970
push -9005
push 790
min
push 6846
push -5145
push 4318
min
push -537109926
push 9532
min
push 7445
push -5721
push 9716
push -2192
pop
push 467070786
push -7043
push -4226
min
push -3078
pop
push 879
push 5904
push -3097
pop
push 82
push -7246
push -8595
push 4616
push -3477
min
push 2602
push 7187
push 5237
push -4557
push -8746
push -4669
push 4984
push 1784
push 8211
push 20440403
push 3559
pop
push -409
push 5418
push -7024
pop
push 6600
push -4562
push 3280
push 8095
push -5399
push -224
min
push -5720
push 5064
push -8368
push 5355
pop
push -7115
push -9149
push 3381
push -9032
min
push 6375
push -8786
pop
push 5500
push 4476
push -3346
push 3955
push 1055
push 1739
push 8514
push 5426
pop
push 3783
push 891
push -3315
push 3803
pop
push 2840
push -1174
push 6593
push -2756
push 6301
push -1705
push -6005
push 925720678
pop
push -6604
min
min
push 7942
push 1554
push 4012
push 549
push -3167
min
push 942
push -7130
push -5332
push -5100
push 5190
push 2427
push 194
pop
push -6269
push 3688
push -9660
push 6855
push 1159
push 842890474
push -1774
push 8387
min
push -1899
push -9732
pop
pop
push -4522
push -1100
push 1819
push -5830
push 8786
push -887
push -41
min
push 815919551
push -8601
min
min
push -3323
min
push -69879848
push -9980
pop
push -9085
push 722371153
push -4142
push -4477
push -122
min
push -5748
push 4910
push 2636
min
push -7338
push -7669
push 9732
min
push 3521
min
push 4071
push 6641
push -1334
push 331
push -6652
push -5955
pop
push 3755
push -6183
push -3323
push -7503
push -3155
push -1720
push 9560
min
push -6480
push 5334
min
push -6936
push -5423
push -3515
push -6794
push 2577
push 8508
push 3799
pop
pop
push 8773
push -9774
push 3372
push -8449
pop
push 6824
push -2046
push 7193
push -659
push 5257
push -6524
push 4883
push -879
push 3613
push -2911
min
push 3144
push 8042
push 9458
push -787371240
push -9930
push -6972
push -7908
push -616
push 2571
push -286
pop
push -9220
push 9977
push -7862
push 2413
push 6616
push -3521
pop
pop
push -6466
push 9364
push -53
push -4573
push 9496
push 9475
push 9527
min
pop
push 3690
push 4991
push -6421
push -7919
push -7958
min
push 1864
push -4956
push -3655
push 5558
push 7840
min
min
push -7429
push -8245
push 8019
pop
push 6573
push 4390
push 5383
push -3644
push -1013
push 6787
pop
push 9632
push -9674
min
push 8486
push 7419
push 5812
push -9775
push -8908
push -8290
pop
push 2289
push 9789
push 7611
min
pop
push 7578
min
push -2970
push 6057
push -6859
min
push -5932
push 5351
push 6662
push 4488
push 7539
push -3033
push -3921
push 6573
push -4299
min
push 6511
min
min
min
min
push 9317
pop
push 8248
push -4399
pop
push -5243
push -4600
push 2596
pop
push 4978
push 8014
push 2171
push 4947
push -4232
push -2187
push 5882
push -8788
pop
push 553
push -4122
push 6862
push -980
pop
push -1647
push -8352
push 1804
push 7409
push 7559
pop
push 5011
push -7638
push -2742
push -5201
push -4179
push -5418
push 7215
push -1418
push 6436
push -6594
push 6648
push 5829
push 8220
push 1003
push 4441
push 6654
min
min
push 6632
pop
push -892
push -6319
push 4172
push -8017
push -4990
min
push -2495
push 8336
push -8426
push 6255
push 4909
push -3197
push 5808
push 4438
push -309
push 1812
push -1259
push -1175
pop
push -457
push -7232
push 6791
push -322332770
push -8585
push -9344
push 8612
push -722
push -6302
push 7358
push 353
push 9324
push 244
min
push -5781
push 7702
push 7606
push 1911
min
push 147
push 6624
push -604
push -5475
pop
push 7929
pop
push -6500
push 6048
push 6321
push -3104
push 5636
push 9566
min
push 2938
push 1618
push -649297567
push 2641
push -4625
min
push 9654
push -4419
push -8350
push -1367
push -2839
push 416
pop
push 8147
push -4621
push 8840
pop
push 9710
push -3148
min
push -1828
push -565039312
push 707
push -9297
push -3748
push 7340
min
push -1004
push -8575
push 5945
push 6357
push -4345
pop
push 4787
push -9172
push 4261
push -4036
pop
push -2719
push 2329
push -9131
push -7317
push -5948
push -4460
push 8553
push 5041
pop
push -3316
push 8483
pop
push -8276
push 512
pop
push -5203
pop
push -2264
pop
push -9039
push -6945
push -5832
push 5531
push 8979
push 4822
push 6436
push 1128
push -9197
push 4011
push -2264
min
push -7030
min
pop
push 6779
push -9391
push 4178
push 3675
push -2975
push -6540
push -8755
push -1882
push -3632
push -1891
push -1938
push 9375
pop
push -6306
push -8141
push 3724
push -2988
push -2641
push -6337
push -4488
push -1427
pop
push 7654
min
min
push 8469
push -5923
min
push 2118
push -3596
push -6639
push -3145
pop
min
push 6096
push -5255
push 4260
push 209
pop
push 6188
push 1631
push -8366
push -9593
min
push 1909
pop
min
push 5829
push 5021
min
pop
pop
push 4561
push -3485
push -1908
push -8074
push 6432
push -7218
push -5692
push 9993
push 6465
push 8207
push -9951
push 7922
push -9117
push -8478
push 4470
push -7396
push 2396
push 5125
push -3163
push 332
min
push 9711
push 2356
push 3963
push 473
pop
push -3749
push 3068
min
push 2748
min
push -9146
pop
push -4753
push 9662
push -5885
push 8473
pop
push -9695
push 4741
push 5581
pop
push 710095328
min
min
push -9218
push 433
push -5934
push -6035
push -1345
pop
push -1762
push 3394
min
push -8432
pop
min
push 9850
push -1363
push -299
push 4590
min
push -2499
push 4775
push -6577
min
pop
push 6595
pop
push -4305
push 5935
push 749396445
push -3690
push -4864
pop
push -3646
push 7592
push 8584
push 875
push 929
push -5331
min
push -3547
push 5219
push -4453
min
push 2315
push -118
push 388
push -6942
push 9467
push -783581174
pop
pop
push -1874
push -5153
push -721
push -1413
push -3374
push 1891
push -1946
push 8938
pop
push -7330
min
push 1839
push -5458
push -3969
push -2415
push -3729
push -5600
min
pop
push 5147
push 690
min
push -5691
push -467
push 7062
min
min
push 3813
push -9262
min
push -9825
push -896
push -9569
push 7495
push -7791
push -363
push -955
pop
push -63015660
push -9383
push 5867
push -4400
push -9544
push 9548
push -9152
push -5867
push 1643
min
push -3333
pop
push 9194
min
push -435464822
pop
push -5726
push 5583
push -4101
push 8482
push -215
push 8387
push 879
push -5643
min
pop
push 5822
push 6477
push 7114
push 9259
push 8183
min
push -7029
push -2029
push -5321
push -9338
push 993
push -10
push -5499
push -2234
push 1421
push 560
push 7293
push -6478
min
push -6352
push -8380
min
pop
push -9426
min
pop
push -9368
min
pop
push -9434
min
push 4398
push 2024
push -126
pop
pop
push -9416
push 4793
pop
push -319
push 4776
push -2846
push -7063
push 3402
push -4597
push -5528
min
push -582
push 6116
push 9519
push -7259
push -6084
push -4665
pop
push -2820
push -5787
min
push 8415
push -192
push -5644
pop
min
push 4137
push -1541
push 144
push -9245
pop
push 1091
push -3815
push 9391
push -2938
pop
push -5425
push 9948
push -322543285
push 8951
min
pop
pop
push -5158
push 4001
min
pop
push -9595
push 5405
push -796
push -3398
push -8076
push -5089
push 361
min
push -4018
push 320
pop
min
push 9911
min
push -1476
push -1539
min
min
push -8997
push -8879
push 808
push 3208
pop
push 5835
push -7199
push -7921
push -6037
push -6639
push 2494
push 1716
push 5353
push 9667
push -7585
push -4610
pop
pop
push -7021
push -1572
min
push 4381
push -3289
push -770
pop
pop
pop
push -8948
push -2485
push 5304
pop
push -1736
pop
push 9070
min
push -7833
min
push -9202
push 7522
push 571
push 2921
push 9405
push 8845
push -713
pop
push 1927
pop
push -1017
push 9746
push 5391
min
push -574
push -7709
push 2520
push -1818
push -2888
push 520227613
push 2189
min
push 361
push -1
push 3568
push -5184
push 7830
pop
push 4169
pop
push 8749
push 8015
min
push 769
pop
min
push 5264
pop
push 282030549
push 2104
min
push 1769
push -5950
push -7843
push 1069
push -1720
min
push -8672
push 4709
push 8096
push -3355
push 4570
push -231
push 3404
push 9870
pop
push 582
min
push -4376
push -698
push -1068
push -3474
push -5887
pop
min
push 4670
push 6473
push -9719
pop
push -8795
min
push 7302
push 8909
push 9992
push 7755
push 595
push 31718153
push -2244
push -8268
min
push -5521
push 6993
min
min
push 621
push 9955
push 3804
push 4830
push 5944
pop
push -4212
push 7080
min
push 9470
pop
pop
push 5538
pop
push 4865
push 38225726
push 7016
push -4401
pop
min
pop
min
min
push 3595
push 73
pop
min
push -2857
pop
min
push 9040
push 3721
push 7189
min
push -6861
push -9363
push 5645
pop
min
push 1745
push 6371
push -275
push 1946
push -6763
push 7047
push 8256
push 5203
push -9182
pop
min
push -8173
push -9174
pop
push 8002
min
push -2603
push -9271
pop
push -6923
push 4471
push -8975
min
push -5114
push 6017
push 8544
pop
push 9269
min
push 3637
min
push -4897
push 997
push 899203766
min
min
push 1802
push 8713
push -9297
push -6887
push 5862
push -3143
min
push 2402
min
push 9341
pop
pop
push 5587
push 4815
push 297066304
push -1915
push 760
push 5261
push -6603
push -8593
min
min
push -1328
push 6433
pop
min
push -817129618
push 5471
push 870
push 4379
pop
pop
min
push 1363
push -5917
push 363
push 7248
push 9063
push -7100
push -6196
push 9095
push -5390
push 9693
min
min
push -166
push -8941
push -8067
push -2112
push -9073
min
min
pop
min
push -5127
push -5600
min
push -8325
push -6625
push -385
pop
push -244
push -4757
min
push 8412
push -98
pop
push 2009
min
push 1678
push 468
pop
push -8305
push 1228
push 6928
push 4925
push 730
push 2822
push -520
push 8595
push 3397
push -4083
pop
push -4152
push -8083
push -13
pop
pop
push 4239
push 5005
push 2412
pop
min
push 6088
push 2163
push -5493
min
push 2721
min
pop
push -4842
min
push -3139
push 262324656
push 8449
push 6353
push 1691
push 4602
push -5957
min
pop
push 9586
push -5450
push -1070
push -3759
push -3825
push -5708
push -670923872
push 2883
push -880432340
push 6486
push 3784
push 9061
pop
push -6859
push -2376
push -1153
push -6786
push 7751
push 4903
push 4020
push -6522
push 4138
min
push -5956
push -4562
push -9494
min
min
min
min
min
min
push -2838
push -6188
pop
push 6422
push 5233
push 2663
push -5584
push 8470
push -915
min
push 5988
push 1397
push -934
pop
push 8160
pop
push 2786
push 7826
push -2312
push 3008
push -633
push 4335
pop
min
min
push -169818651
push 4388
push -5013
push -354109683
push 9758
push 6242
push -7167
push 277432387
push 4055
push -2389
push -8151
push 1128
min
push 4449
push -9710
push 394580912
push -8673
push 8599
push -8249
pop
min
push 2175
pop
push -3620
push -7114
min
pop
push 5195
push 5940
pop
min
push 6270
push 6297
push 3567
push -6330
pop
push -1170
min
push -2875
min
push 3486
pop
push 25
push 4769
pop
push -4958
push -9558
push -5181
push 1293
min
min
push 9515
push -2298
push -4524
push -6894
pop
push 2332
push -467049108
push 9775
push -5796
push -3268
pop
push -9903
push 874
push 5556
push 9012
push 92
push -359
push 8549
push 2104
push 5836
push 4723
push 5523
push -3186
push -9367
push 445
pop
push -4420
min
push 764
push 5266
min
push -9203
push 8152
pop
push -5854
push -7389
push 9504
push -697
min
push 2243
push 7768
push 3636
push -2910
push 6911
min
push 5630
push 6746
push -2461
push -1841
push 8908
push 7806
push -9622
push -643
push -566
push -8817
push 3297
pop
push -6255
push -1487
push -4876
push 9805
push 2517
pop
min
push -9246
pop
push -112
push -7546
push 4293
pop
push -2479
push -174
push -8664
push -4398
push 3363
min
push -269
push -2086
push -7487
min
push -7123
push 7148
push 404
push -9603
min
push -3002
push -3793
push -7770
push 5143
push 1540
push -8748
push -3368
push 7065
pop
push -9643
min
pop
push 7013
push -1755
push 1644
pop
push 3753
pop
push -9479
push 7154
push -574
push 7635
push 9271
push -6105
min
push -6717
push 1078
push 4472
push -3674
push 4144
push -467
pop
push 5451
push -3654
push -5656
push -5581
push -2193
min
push -9894
push -6050
push 7854
push -8934
push -62
min
pop
min
push 7293
push 6018
push -2324
pop
min
push -2178
push -5640
pop
push -4931
push -3812
min
push 2533
push -3124
push -9684
push 8050
push -5552
push 422
push -129007296
push 6396
push -3664
push -604
push 7456
push -7815
push 3730
push 52389626
push -3463
push -345
push 2967
min
push -3827
push -8061
push 5084
push -4610
min
push -606
pop
min
push 4976
push 5679
push -8715
push 9402
push 3982
push -6872
push -3323
push -994
push -7543
push 8990
push 1474
push 6017
push -2504
push 5699
push 1840
push 3993
min
push -8555
push -5836
push 723599841
push 1557
push -4644
push 5885
min
min
pop
pop
push 1902
push 9249
push -9626
pop
push -9922
pop
push -3501
min
push 7809
min
push 6632
pop
push -630
push -9886
push 1429
push 4003
push 4495
push -7763
push 476
pop
push 8649
push 2013
push 2694
push -1293
pop
push 106
min
pop
push -2554
min
push -105
push 7088
min
min
push -3165
push -1239
push 4886
push -9218
push 3245
push -27368471
min
push -4200
push 3664
push -1516
push -6389
push -6469
push 5268
push 7298
min
push 5646
pop
push 237
push 2676
push -8790
min
push 1709
min
push 9664
push 7496
push 5693
push -1301
push -134
push -5463
pop
min
push -1583
push -1807
push -1339
push 7972
push 9448
min
push -5834
push -3556
pop
push -8356
push -3625
push 6550
push 6188
push -1072
push -1956
push -7163
min
push 9161
pop
push 6052
push 9548
push 5249
push 1182
push 957
push 2141
push -8071
push 5680
push -3689
min
push -2041
push 9374
pop
push -549
push 9375
min
push -4949
push -541
push -1253
push 2891
push -8745
push -8927
push 3847
push -6661
push 3884
push -1775
push -6793
push -788
push -8465
push -2053
push -5861
push -5242
pop
push -3375
push 6747
push 2984
push -4098
push -6907
push 5017
push -709124436
min
push 5141
push 9222
push -5053
push -2601
push 1365
push 9380
push -9135
push -4188
min
min
push -1683
push -6428
pop
push -1866
push 5814
push 6136
push 9506
min
push -3374
min
push -5749
push 8549
push 9103
push 492
push -6171
push 3090
push 4602
push -6329
min
push 4073
push -1508
pop
push -2009
push 258
push -3539
pop
pop
push 6533
pop
push -1635
push 9935
push 491
push 692
min
push -4633
pop
push 6477
pop
push 3978
pop
push 7667
push -1999
push 8023
min
push 9334
push 1623
push -2400
min
push 5368
push -198
min
push -8995
min
push -1730
push 7685
push -5927
push 2053
push -291
push -1251
push -867
min
pop
push -7027
push -5702
push -5919
push 2217
push -835
push 8714
push -4831
push -3537
pop
push -400
push 995270859
push 6961
push -3878
min
push -6981
push 7876
push 1921
push -4879
pop
push -1921
push -6330
push 4615
min
push -6996
push -6435
push 7604
push 4498
push 3978
push -6335
push 3571
push -3865
push -1624
push 6630
push -4291
push 8435
pop
push -5080
pop
min
push -8004
push -998
push -3164
pop
push -1445
push -248
push -5019
min
push -1924
pop
pop
push 3099
min
push 1969
push -9492
min
push -1311
push -3574
push -416
push -8307
push -4987
min
push 7530
push -4836
pop
push -5838
push 1277
pop
push -4343
pop
push 5790
push -724349171
pop
push -8132
min
push 1121
push -1651
push 9524
push 400
push -28
push -6502
push -4427
min
push -7120
push 5945
push -6591
push 8509
push 9714
pop
push -3679
push 8045
push 9795
push -7027
push -5719
push -2442
push -7822
push 4000
push 1697
pop
pop
push -7366
push 2523
push 398
push -4361
push 6969
push 8007
push -3148
push -720
push 7809
push 2186
min
push -5683
push -3110
push -9473
push -8864
push 6305
push -1020
push 7602
push -9446
push 958
push 5370
push -6056
pop
push -5947
push 1221
min
min
min
push -7054
push -9043
push -7430
pop
push -6697
pop
push -3160
push 4074
push 5043
push -9795
min
push -2109
push 6279
min
push 8044
min
push -6972
pop
push -5116
push 3927
min
push 7359
push 9201
push 6802
push 933
push -5405
push 3844
push -9474
push 8657
push 256
push 4129
push -6021
pop
push -200
push -756
push -8539
push -2780
push -2648
pop
push -7284
pop
push 5348
push -2148
min
push -228
push 5399
push 4998
push -5198
pop
push 2457
push -2479
push 8132
push -8549
push -7240
push 6036
push 8972
push 601
push 376
push 7152
push -85444937
pop
push -9802
push 1221
push 4342
pop
min
pop
push 2892
push 9831
push -61
push -5957
push 9012
push -9092
min
push -9778
pop
push -5530
push 8751
push -4652
push -8503
push -1275
push 2782
push -7794
push -756
push -7091
push 9886
push -99
push 4955
push 5520
push 7107
push -7708
push 1578
min
push -6441
push -7354
push 6598
push -4655
push -9417
push 9872
push -6806
push -9410
push 9088
pop
push 2287
min
min
push 4301
push -4904
min
push 2017
push 4626
push 5919
push 5394
push -1480
push 9641
push 8079
push -4335
push 1212
min
push 5913
push 6353
push 9638
push -6438
push 8624
push -214
push 8680
push 278
push 9418
push -1707
push -5331
push 7081
min
push -1911
min
min
pop
push -3246
push -1053
push 2891
push 8988
push -3092
push 1937
pop
push -2208
push 62
push -417
push -9640
push 616
push 7520
pop
push -3975
pop
push 8133
push 4709
push 9519
push -4613
push 3803
push 5021
push -1660
push -4898
push 2375
push 6699
push -4064
push -2199
push 489
push 9852
push -7777
push -2717
push 8660
push -8744
push 7361
push -7895
push -7879
push -9561
push -9851
push 5052
push 1749
pop
pop
pop
pop
push 9742
push 2312
push 9957
push -2779
push -642
min
min
push -2559
push 8021
pop
push 5632
push -6531
push 6390
push -441
pop
push -7551
pop
push -4370
push -9226
push 5278
push 4351
push -918
push -5738
push 433
push 4861
min
push -122
pop
pop
push -2175
pop
push 529
push -5403
push -7993
pop
push -999
push 4381
pop
push -9473
push 1932
min
push -1599
pop
pop
push -1399
push -1405
push 9152
push 5055
push 8548
push -100991863
push -2295
min
push -5594
push -5750
push 7365
pop
push -3963
push -3472
push 9784
push 8878
push -2469
pop
min
push -1271
push 5062
pop
push -4050
push -7666
min
push 1668
push -852
pop
pop
min
pop
push 9179
push -5649
push 6879
push 3964
push -618
push 9068
push -8019
push 805
pop
push 4335
push -2595
push -1297
push -9637
push 2269
push 3159
push 8149
min
min
push -8209
push 2558
push -5723
push -8199
push -2127
push -566
push 8503
push 2069
push -8928
push -2024
push -2357
push 5942
push -3980
push -9371
push -7344
push 6519
push 7536
push 8739
push -1461
pop
push -8205
push 4574
push 3065
push 6917
push -4834
push 6925
push -6173
push -627336770
push 7667
min
push 8535
push -9722
push 7229
pop
push 9643
push 8742
push 5418
push 8881
push 6248
pop
min
push -8969
push -2569
push 251730054
push -4444
push -3893
push 7643
push 4690
push -2056
push -7363
push 4322
push -5864
push -6821
push 5285
pop
push 5061
push 8777
push -2241
push 6456
push -2137
push -3096
push 7392
push -2826
push 4301
push -9418
push -8008
min
min
pop
push 5623
push -9700
push 6081
push -7160
push -2464
push -8221
push -5744
pop
pop
push 8702
pop
push 7577
min
push 5757
push 10
push -8464
pop
push -3268
push 3617
push -2083
push 6403
push 7932
push 583484806
push 1331
push 3871
push -3865
push 5533
min
min
push 3563
push 6477
push -2471
push 6579
push 7726
pop
push -3721
push 8138
push 3894
push 2582
pop
push -7501
push -3285
push 4894
pop
push 4681
push -987
push 29
push 9581
push -8122
push -2190
push -5579
push -3457
push -5748
push 2024
push 122
push -6382
min
push -9066
push 8380
pop
pop
push 187
min
min
push 1227
pop
push -185
push -3343
min
push -4369
push 9905
push 4762
push -8451
push 7999
push 3607
push 46972659
push 9437
push 6078
min
push 3704
push -302
push -7545
push 2720
min
push 5808
push 512938064
pop
push 1402
pop
push -4643
min
pop
push 9877
pop
pop
push 1646
push 3564
min
push -878
push 2212
push -2568
push 1191
pop
push 8014
pop
push -9601
push -5199
pop
push -591
min
push 9938
push 1897
push -66
pop
push -5923
pop
push 2040
push 8460
push 1013
push -6544
push -5825
min
push -9039
push 166
push 8678
push -4805
push -4743
push 3861
push -2028
min
push 9771
push -2506
push -5341
push -5084
push 9902
push -8782
pop
min
push -7681
push -4814
push 8913
push 7520
push -624
min
push -5907
push -7762
push -8481
push -1600
push 7732
push -166
push 5015
push -5216
push -3325
push -3059
pop
push -4116
pop
push -4264
push 5782
push -6440
min
min
push 8481
push -4620
push 5682
push -1230
push -3311
push -5859
push -4990
push -2587
push -6063
push 8254
push -4012
push 6528
min
push -6579
push -4735
push 2724
push 4935
push 3567
push 6058
push -6508
push 5250
min
push 5610
push 1560
push 6648
push 7963
push -2171
min
push -503182394
push -1217
min
push 7440
push 9185
push 3695
push -7737
push -226
push -8825
push -455
push 7890
push -8470
push -4613
push -6827
push 7556
push -5187
push 216
push 2389
push 4079
push -3560
pop
push 3777
push 7004
push -3201
pop
push -997
push -8332
pop
push -5328
push -1514
push -582
push -168
push -5191
push 4531
push -3755
push -8974
push 3582
pop
push -1798
min
push -7013
push 4684
pop
push -183
push 4153
push 1879
push -3684
pop
pop
push -5025
push -2720
push 2511
push 903
push 4243
pop
push 2192
pop
pop
push 7693
push -9643
push 4762
push -8594
push 5268
push 2432
push 9408
push -7164
pop
push 6601
push -1333
push 5856
push 9076
push -8030
push -2951
push 7170
pop
push -1715
push 2582
push 8068
pop
min
push -8350
push -7992
push 2168
min
push 478
push 9684
push 8251
push 8855
push 7815
push 67
pop
push 4765
pop
push -8677
push 9590
push -7598
push -1947
push -9137
pop
push 8711
push -8844
push 471
pop
push -7374
push -5747
pop
pop
push -9596
push 8674
push -1826
push -263850598
push 1746
push 2951
push -1439
push -5892
push -1796
push 7636
push -2286
min
push 9148
push -1503
push -9973
push 907
pop
push -1404
push 7525
push 7084
min
push 7980
push -2673
push -8503
min
push -1427
push 90
push -4465
pop
push 180
push 9185
push -8545
push -1242
push 9420
pop
min
push -9583
push -9714
push 3428
push 1451
min
push -7093
push -4250
push 2899
push 1254
push 6717
push -7261
push -2669
push 827
push -650
min
push 124706286
push 5005
min
push 8670
push -1171
pop
push 6704
push 8392
push -6293
push -294
push -9274
min
push -5579
min
push -7113
pop
push -7243
pop
pop
pop
push 8630
push 7513
push -5242
push -6828
push 8274
push -2683
push 9116
push 5216
push -8963
push 2610
push -2703
push 3561
push -3758
push 1706
push -6074
push -1542
push -633440181
push 2594
push -298
push 3741
push -2267
push 4868
pop
push 2008
push 1215
push -5383
push 3360
push 5029
push 5870
min
pop
push -6980
push 2789
push -3498
min
push 2176
push 5607
min
push 7354
push -6329
push 909076992
push -2670
push 9715
push -980735346
min
pop
min
push 4620
push -2907
push -9224
min
push 7156
push 2902
min
push 5829
push -5985
push -160
push 2893
push 3189
pop
pop
push -6698
push -9399
pop
push -3171
push -8321
pop
push 1862
push 9212
min
push 1276
push 207
push -7319
push -1510
push 6149
push 7174
push -8292
min
push 3878
push 3794
pop
min
push -378152934
push 4230
pop
pop
push 3800
push -674
push 5848
pop
push 2938
push 365452036
push 8549
push 8112
pop
push -7040
push 9856
push -4379
push -8566
pop
push -9612
push -5457
push 5173
push 524
push -3857
pop
push -981
min
push -8862
pop
push 7473
push 4736
pop
push -24
push -5742
push -5645
push -9527
push -9943
pop
min
push 5259
push 466
push 3715
push -7103
pop
push -7335
push 1604
push 444
push -1835
min
push 3947
push -1835
push -9035
push 2533
push -3582
pop
push 6570
push -6037
push 8702
push -1387
push 1862
min
pop
push 4843
push 1738
push -8678
push -1050
push 309
pop
push 6293
push 530
push 4233
pop
push -2245
pop
pop
push -3349
push 2808
push 9096
push -8767
push 6316
push -7837
min
push 2812
push -2231
push 1786
push -5073
push -7685
push 3604
push 3081
push -9813
push -5577
push 8822
push 9360
push 9372
push -6242
push 8407
pop
push -3444
push 3764
pop
push 811
min
push -9263
push -702229320
push -6190
push -5562
push -489
push -2344
push 7825
min
push -9013
push -4237
push 9538
push -6474
push 8869
push -9949
push 345
push -921258348
push -3138
push 6288
min
push -7346
push 3911
push -2868
min
push 7035
min
min
pop
push 7629
push 3481
push -4680
push 9655
push 7873
pop
min
push -3931
min
push 8274
min
min
push 1480
push 7392
push 7747
push 8504
push -8079
push 3342
push -8528
min
pop
pop
push 5230
push -7430
push -6072
push -1970
pop
push -6140
push 6046
min
push 2585
pop
push -873
pop
push -7420
push -3239
push 8249
push 7335
push -6852
push 3236
push 9514
push -1842
push -2248
pop
push 3800
push 6421
min
push 3574
push 7743
push -8948
push -8844
push 1467
push -6934
push 7252
push -6652
push 869
push -3708
push 4247
push 3506
push -7848
push 7633
push -9111
push -7493
push 5070
push 587
push -5483
min
push 6457
push -1492
push -555
push -3500
push -4568
push -9193
pop
push 4643
push 7657
min
push -6712
push 5645
push -2362
min
push -5534
push 433859615
min
push -952
push 83
push 6895
push -9157
min
push 8861
push 7389
push -9809
push -7672
push -9224
push -1400
push -5019
push -1245
push 9404
push 8111
push -4033
push -5261
min
push -3142
push 8496
push -7604
push 8128
pop
push -8867
push -429
push -610
push 9864
push 397
push 9093
push 7469
push 2233
push -7559
pop
push -1423
pop
push 2109
push -449
push -8274
push -4264
push -8213
push -5522
push 6308
push -1425
min
pop
push -3671
push 2719
push 5847
push -4845
min
push 2773
push -9179
push 5296
min
push -3816
pop
push -2203
push -1919
push -214
push -2271
push -1191
pop
push -9100
push -4028
push -7546
push -3890
min
push -2564
push 6878
push -7354
push -9395
push 5712
push -1943
push 9301
push 6808
push -8746
min
push -3039
push -5541
push 5415
push -2895
push 2496
pop
push 809
push -1451
push -7317
push 6887
min
push 6840
push -8869
push -9300
push -9180
push 3598
push 7594
push -4443
push 4666
pop
push -1948
push -997
pop
push 6745
pop
push 733
push -6236
min
push -180
push 4580
min
push 8831
push -4055
push 9205
push 8432
push 7917
push -3107
push -5824
pop
push 7395
push 2232
min
push -7336
push 2473
push 5874
push -1571
pop
pop
min
push 1337
push 4980
push 959
push 9603
push 7136
push -919
push -136258121
push -1618
push 1848
push -1738
push 9104
push 101824471
push 4390
min
push -4046
pop
push 5960
push 9210
push 9460
pop
push 8205
push -1003
push 4411
min
push -4242
push 915
push -3340
push 7714
pop
min
push 9339
min
push 5533
push 3695
push 7177
push -8307
min
push 1599
push 8452
pop
push 1226
push -3465
min
push -941
push 1866
pop
push 3348
min
push 9230
push -4577
push 436
push 950
push 120
push -4632
push 7671
push 2729
push -7712
push 9253
push 3478
min
push 4148
push 3460
pop
min
pop
push 2157
min
push -6190
push -6754
min
pop
pop
pop
push 2266
push 6545
pop
push 9602
push 674
push -2695
push -7593
push -764065380
push -7527
push -9826
push 7709
min
push -6180
push 3486
push -2315
push -8800
pop
min
pop
push 4665
push -2817
push -9798
push -7959
push -7374
min
push -584
push 6619
push 9002
pop
min
push 5152
push -6364
push 1040
min
pop
push -7787
push -4712
push 3286
push -4476
push 2403
push -5989
push -6322
push 1515
push -4012
push 8759
push 8515
min
push -6779
push 1407
pop
push -9340
push 9021
push -804421102
push -4280
push 7192
push -8894
min
min
push -1576
push -2615
push 5294
min
pop
pop
push 5533
push 187389245
push -3194
push -2298
push 4779
push -2271
push 5267
push -6535
min
push 8593
push -1274
push 4145
push -2183
pop
push 3798
push -4771
push -2886
push 6123
push 8517
push 8260
push -2572
min
min
push -2398
push -2938
push 5656
push 3753
push 8625
pop
push -8612
push -9240
push 152832077
pop
pop
push 9169
push -5171
push -2187
push 2885
push -9254
push -8523
push -9401
push 1117
min
push 6868
push -9523
pop
push 1559
push -6376
push -5599
push -8004
min
push 9227
push -604512971
push -7613
pop
push -8135
pop
min
push -3129
push 90
push -9791
pop
push -7362
push -717
push -5035
push 141
push -7060
push -2177
push 7956
push -4830
push -7557
push -668
push 5907
push -3295
push 3218
pop
pop
push -6261
pop
push -2007
push -2643
min
push 4785
push -4241
push -9856
push 8828
push 6768
push 2
push -4532
pop
push -8726
pop
push -4349
min
pop
push -6445
push -8730
push 3289
push -6901
pop
push 684126848
pop
push 1441
min
pop
push 5757
pop
push -8407
push -4413
push -3647
pop
push 1417
push 2434
min
pop
push -6698
pop
push -902
push 2457
push 7227
push -7092
pop
push 9574
push 3746
push -6974
min
push -2029
min
push -2099
push -9627
push 9140
pop
push -4203
push -8221
min
push -5013
push 1253
push 129
push 9195
push -6727
push 7333
pop
push 7826
push -530756565
push 3885
push 9710
push -8153
push 6688
min
push 7801
push -3214
push 735
push 7611
push -7069
pop
push -9318
min
push -5492
push -4147
push -2959
push 2378
pop
push -7671
min
push -4868
push -4744
push -4503
push -4722
push -347571812
push -6281
push 283
push 7943
push 85
push 8390
min
push 3742
push -3669
push 211
push 1891
pop
push -837
push 6774
pop
push 1891
push 8744
push -7665
push 7077
push -5531
push -9177
push 88
push 5901
push 8173
push -2542
push -783
pop
pop
push -635221995
push -8842
push -4216
push -3217
push 4698
min
push -937
push -4339
push 528
push 3608
push 4558
push 4998
push 5638
push 2902
push -7729
pop
push 6271
push -9284
push -4944
push 9635
push 5758
push -3594
min
pop
push -148106179
push -8751
push 8583
push -1748
push 6976
push 6275
push -8131
push -1547
push 276
min
push 6957
push -1608
push -4340
push 1852
push -2942
min
push 8954
push 988
pop
push -9421
push 255
min
push 8945
push 9054
push 8409
min
pop
push 1162
min
push 9753
push 6644
push 1740
push -2525
push -6283
push 4061
pop
pop
push -9288
push 9814
push 4067
push -1616
push -1935
push 5727
pop
push -4367
min
push 1470
push 8888
pop
min
push -4301
pop
push 9559
push -9598
push -8645
push -737
push 3774
push 7703
push -961135645
push -7708
min
push 3937
push -2770
push 2229
push 7555
push -5445
push -130
push 3423
push -7043
min
pop
min
min
push 7060
push -8552
push 9526
push 4134
pop
push 5523
min
push 9210
push -681
push 3384
push 2044
push -974
pop
push 4841
push 5404
push -9323
push -631
push 2807
pop
push 9761
push -7475
push 1951
min
push -5179
min
push -7744
push 7341
push 2543
push -9002
push 7435
pop
push 6531
min
pop
push 1866
pop
push -339
push -3051
push 19
pop
push 548
push 5514
min
pop
push -1793
min
push -7940
min
push -6196
push 8032
push 9834
push -964
pop
push -4973
push -2690
min
push -851
push -3291
min
push 6332
push -3970
min
pop
push -1610
min
push -6423
push -6196
push 5271
push -7096
pop
push -3651
push -452940126
push 7654
push -4295
push 1533
min
push -6895
push 1040
min
push 3954
min
push 7830
pop
push -4427
push 9912
push -777
pop
push 1198
pop
push -2234
push 6463
min
push -2614
min
push 9084
push -3602
push -7393
push -2443
min
push 2388
push 6179
push 8710
pop
push -1074
push 3050
push 3138
min
push 6050
push 7611
push 4955
push 3073
push 9915
push 6780
push 5659
push -9012
min
pop
push -9335
pop
push -2375
push -2836
pop
min
push 6400
push 213
push 8435
push -8104
push 6370
push 4229
pop
min
push -7652
push 3733
pop
push 4509
push -8454
push 1650
push -2689
push 3180
push -3948
pop
push 1110
push 5064
push -8765
push 5904
push 6617
push -5863
push 5433
push -1266
push -6422
push 8520
min
push -7923
push 3606
push 3442
push -537297600
push 8935
push -8279
push 6412
pop
push 4721
pop
push 1356
push -458
push 887
push -6643
pop
push 1417
push -5793
push 7562
push 9557
push 1484
push -4945
push 9146
push 3249
min
push 9761
pop
push 928
push -2096
push 9233
push -5892
pop
pop
push 736
push 2393
min
push 8524
push -2615
push 685388436
push -4411
pop
push 65020253
push -2947
push 646617880
push -3767
push 386
push -3059
push 7224
pop
push -4751
push -9953
push 5371
push -8229
min
push -7966
pop
push -9483
push 4610
push 3970
push 3753
min
pop
push -600
push -8136
min
push 1275
pop
push 2266
push -3602
push -516
push 3673
push -7682
push -2163
min
push -2751
push 985195044
push -859719673
pop
push 822
pop
push 6119
push 2675
push -9560
pop
push 8557
pop
min
push -4904
push -4596
push -9192
push 744015917
push 8890
push 571342409
min
push -3349
push -2461
pop
push -9428
push 3529
push -3217
pop
push 2211
push -2583
push 6992
push 211
push 8581
push -430
push 2002
min
pop
push -7849
min
min
min
push -4954
push -899
pop
min
push 7443
push 3152
push -1398
pop
push 5084
push -8478
min
push -1349
push -8890
push 3070
push 5425
push 7264
push -727
min
push -8586
push -9302
min
push -2397
push 7145
push 5716
push -5436
push -1689
push 50
push 8346
push 1366
push -8636
push -5875
push -3261
min
push 5337
push -3284
pop
push 4132
push -6314
push 1807
push 6231
pop
push -6561
push 8122
min
push 4425
push -7687
push -626
push -4482
push -5943
push 9016
push -7137
push 6262
push -569
push -4894
push -3812
push -4187
push 30
push -2368
push -7156
min
push 1627
push -6503
push -7010
push 7686
push -8100
push 6139
push 8557
pop
pop
push 421
push -9670
push 395435516
min
min
push 81
pop
push -5606
pop
push 6424
pop
push -5718
push -8706
pop
min
push -1598
push 4197
push 5655
push -3868
push 3003
pop
push 382
min
min
push 1948
push -8811
push -4357
pop
push -5229
push -3900
min
push -2038
push 5706
pop
push -7202
push 3912
pop
min
push -9738
push -2750
push -1954
push 4169
push -4556
push -6955
push 2845
push 8740
push -9934
push -20
push -1781
push -7783
push 4535
push -6629
push 1638
push -738055956
push -9464
pop
push 6684
min
push -8810
min
push -9840
push -523126763
push 4802
push 9044
push -1637
push -7942
push -2620
push -1167
pop
min
pop
pop
push 9503
push 5211
push 9816
push -5400
push -4773
push -189
pop
push -941
push -3013
push -7413
push -6576
pop
push 8204
push 366
push 6158
push 832
min
push -8256
min
pop
push 9355
push 5653
min
push 4060
push 9378
push 1333
push 23
push -5924
pop
pop
min
push 5898
push 7091
push 6368
push -239
push -6745
push -1271
push -7704
push -8492
push 712
min
push -4937
push 9358
push -7277
push 8948
push 3038
push -5599
pop
push 6969
push -7220
push -9627
push 5061
min
push 7053
push 4776
push -7045
push 2367
push 8350
push -2349
push 4753
push 8580
push -4880
push -973
min
push 4957
push -3478
push 2022
pop
pop
min
push -1171
push 3395
push -1830
push 931
push -3123
pop
push -3926
push -1190
push 8034
push 799
push 3429
push 6618
push -1253
push -6351
push -5173
push -2901
push 2451
push 5043
push -7816
push 2752
pop
min
push -1649
push -4449
push -2246
push -7191
min
push -84
push -3149
push -7197
push -8570
push 5771
push -9539
push -241901837
push 3023
push 2757
push -5295
push 5807
push -2501
push -9949
push -4702
push -192
pop
push 2651
pop
push 4082
pop
min
push 5784
push -4197
min
push -1850
push 660
push 5531
push -4801
min
push 4258
push 6612
min
pop
push -1285
push -8987
min
push 4012
push 824
pop
push 752
push -6592
push -7270
push -7746
push 4203
push 7773
push 3444
push 2020
push 317
push 9658
pop
push 2693
push 7834
pop
push 2057
push -9202
min
push 5206
push -2455
push -4015
push -4037
push -6755
push 4493
push -8582
push -1875
push -9305
push 6303
push -8279
push -5495
push -1725
push 8559
push 3234
pop
push 8078
push 5452
push -8489
push 3947
push -4848
push 6147
push -5358
min
push -1820
push -9223
push -8232
push -3584
push -1797
push 16441964
pop
push 1457
push 3024
min
min
push -8081
push -2707
push 671
min
push 8664
push 1226
pop
push 655807177
push -9504
push 2977
push -4594
push -1082
push 3981
push 3636
push -3932
min
push 3888
push -6874
push -5869
push -8151
min
push -9984
push 8372
push 4230
min
push 864
push -461
push -7709
push 4471
pop
push -5620
push -9427
push 7390
push 8469
pop
push 2723
push -5096
push 6769
push -1274
push -4825
push -9191
push -4085
push -8047
push 8839
push -2856
min
push -9589
push 2025
push 4698
push 2577
push 5177
push 6535
push -2656
push -5236
push 4635
push -642
pop
pop
push 9362
pop
push -5367
push -2605
pop
min
push -8656
push 6081
push 7435
push 3604
push -9351
push -1676
push 1152
push -3505
push -5186
push -1465
push 423
push 9536
push -7513
min
push 2188
min
push -2101
push -9195
push 7233
push 4210
push -9395
push 2789
push -6251
push 7892
min
push 4722
push -3577
pop
pop
push -4466
push -2692
push -5252
push -2511
push 8867
push -6247
push 4679
push 9710
push -532
pop
push -56
push -2826
push 2209
min
push 9290
push -7703
push 3064
push 6007
push 4256
push 6513
push -4133
push 688838409
push -8564
min
push -6205
push 4738
push -8824
push -807659429
push 1843
push 5709
pop
min
pop
pop
push 8711
push 5486
push 5637
push 1986
push -4274
push 4915
push 8587
push 4991
min
min
push -5873
push -6122
push 5579
min
push -8392
pop
push 190
pop
push -6710
push 9539
push -5969
push 4130
push 4059
push 2582
push 8960
push -4659
push -2537
push 2186
push -2876
min
push -2046
push 1998
push 6775
push -8006
min
push -8810
push -8810
min
pop
pop
push -1927
push -1321
push -2058
push -3234
push 7720
push -1528
min
min
min
push -703
pop
push -3387
push -6501
push 9298
push 2809
push -6471
push -7054
push 4246
push 7431
push 4485
push -7429
push 3952
pop
push 3736
min
push 3177
push -9467
pop
min
push -4880
pop
min
min
pop
push 3343
push -6887
pop
min
push 526
push -9818
push 857
pop
push 3260
push 4824
push -3381
push -1018
push -6694
push -910
push -9874
push 4107
pop
push -5277
min
push -314
push -5084
push -1133
push 989
push -3384
push 6763
push -8870
push 2417
push -2025
push 3334
min
push 891
push -3591
push -2064
push 2220
push 4109
push -9686
pop
push 2620
min
push 9616
push 7668
push 3905
push -5336
push 4237
push 2095
pop
push -3006
push -6865
push 5395
pop
push 2821
push 5170
push 339
pop
push -3987
push 9660
push 6257
push -8917
push 4859
push 7716
push 5920
push -8094
push 8363
pop
push -7221
push 3736
pop
pop
pop
push 3008
push 7903
push -7648
push -4638
push -9220
push -8977
push -5289
pop
push 5202
push 4112
pop
push 6436
push 3364
push 8376
push 3085
push 8363
push -8952
push -1600
push -8287
push -99793329
push 8753
push -1908
push -2601
push -7661
push 6564
pop
min
pop
pop
push 7517
push -6764
pop
min
push -8357
push -9584
push 700375963
push 9767
push 4694
pop
push -7159
push 4267
min
push 6490
push -4424
push 4384
pop
push -9479
push -767
push 3101
push -4267
push 1691
pop
push 1080
min
min
pop
push 4300
min
push 9843
push 1272
push 2663
push -4082
push -3486
push 732385899
push -4622
push 974
push 1540
min
pop
push 455
push 6198
min
push 3608
push -5460
push 5000
push -7334
push -6201
push 4615
push 4447
min
pop
pop
push 1704
push 2947
push -8837
pop
pop
push 1714
pop
push -8373
push 476
push -4632
push 5528
push -7661
push -7091
push -4091
push 4971
push 6588
push 4541
push -5063
push 810
push 8886
push 7939
push -5587
min
min
push 7173
push -5180
pop
push 3766
push 4018
push -6194
push -2899
push -9726
push 5256
push -4336
push -6253
push -929
min
min
push -604
min
push -1336
push 4062
push 7978
push 9812
push 1999
push -5544
push 6207
push 6225
pop
push -5992
push 9151
min
push 3168
push -3290
push 249153148
push -1229
push 9773
push -6117
push -2797
push -9867
min
push -9756
push -6230
push 442263155
push -4700
push 3875
push -1160
min
push 2016
push -6901
push 8656
pop
push 1872
push 7455
push 3632
push 8128
min
push 4271
push 727
push -8178
pop
push 403
push 175
push 1076
push 521
push -5328
push 2847
push -3640
push -7891
push 7561
push -2971
push 1010
pop
push 5654
pop
push -785901925
push 2662
push 8437
push -2136
pop
push 1645
min
push 5286
push 289
min
min
pop
push 4224
push 4288
push -6611
min
push 339
push -9819
push -3138
push 5415
pop
push 2944
push 8867
push 5302
push -3350
push 3792
push -3114
push 6511
push -3367
push 3732
push 8366
push -8716
push 4943
pop
push -2646
push 6472
min
push -551
push 4035
push 4447
push 6342
push -9815
push -7042
push -5622
pop
push -8107
min
push -9147
pop
push 9346
push -8073
min
push -2697
min
pop
pop
push -8031
push -5211
push 6682
push -550
push 8766
push -2513
push 2766
push -4353
push -4342
push 5049
push 6237
push 1116
pop
push -1439
push -2499
push -2075
push -9330
min
push -2317
push -3251
push 1411
push 8163
min
pop
push 344336339
pop
push 8088
push 4468
push 5064
push 1480
push 7674
push -6792
push 1436
pop
pop
push 2375
push -180
push -8172
push 5269
min
push -4948
push -4145
push 797
push -2538
push 4731
pop
min
push -5702
push 6323
push -4888
push -3441
push -8559
push -7005
push -4033
push 1513
push 9333
push -3533
push -4063
push -1558
push -3703
push 9540
push 7418
push 8062
push -9226
push 4187
min
push 3850
min
push -9529
push -4741
push -8684
push -144
push -9364
min
push -7911
push 5538
push -5907
push -815
push -4022
min
push -8943
push -2410
pop
push 9802
pop
push 2589
push 8596
push -960838937
push 2140
push -7454
push -275
push -1003
push -3322
push -8482
push 4716
push -8789
push 6340
push 3582
min
push 8841
push 1419
push 8526
pop
push -1764
push 758
push -3429
pop
push -7952
push -7184
push 6527
push -9080
push -2864
push 3961
push 9144
min
push 9103
push -6563
push -792
push 6452
min
pop
push 4457
min
pop
push -4327
push 8362
push 6770
min
push -567
push -4051
push 5864
push -7948
push 351
pop
min
push -6413
push -1013
push -383
push 6588
push -175359975
push 9199
pop
push -3983
push 1213
push -4081
push 9604
push -886
pop
pop
push -2762
push -7890
push -7440
push -5075
pop
push 405
pop
pop
push -7806
push -7140
push 6903
pop
pop
push -5950
min
push 7738
pop
push -539
push 2072
push -9114
min
push -7153
push 2035
push -3956
push 2997
push -8699
push -3282
min
push 7217
push 7521
min
pop
pop
push -4124
push 1206
push -5590
push -9422
min
push -4538
push -7664
push 3837
push -3052
push -5718
push -4433
push -7393
push 8699
push -9785
push -9049
push 5520
push 6059
push -9775
push 3481
push 3725
push -8628
push -689672202
push -1240
min
min
pop
min
push -6640
push -5531
push -2270
pop
push 9826
push -6386
pop
push 4580
push -7885
push -878
push -4076
push -7124
push 8460
pop
min
min
push -1829
push 9695
push 1336
push -8934
min
push -1616
push 8303
push -9264
push 2727
pop
push 5341
push 6538
push 8444
push 5097
push -9604
pop
push -3101
push 3740
push -987
push 2618
push -2245
push 268812702
push -1143
pop
push 9597
push -7175
min
push -1855
min
push -5896
push -3661
push -7918
push -6926
push 946104907
push -6862
push -6081
push 3281
min
push -521
push 1926
push 9203
pop
pop
min
push 7287
push -1908
push -5907
pop
pop
push 6325
push 9163
push -1477
push 9345
push -8113
push 2168
push 3916
push -7878
push -7262
push -2394
push -1615
pop
push -3317
push -2271
push -881
pop
push 7401
push -8438
pop
push 8278
push 6322
push -398
min
min
push -9527
pop
push 3854
pop
push 4337
push 2768
min
push -7333
push 6405
push 6623
min
push 3547
pop
min
push 2176
push -324
push -6993
push 2379
push -3563
pop
push 636
push 408
push -8373
pop
min
push 8504
pop
min
push 549
push -567
min
push 4644
push 1671
push 7847
push -9558
push -3316
min
push 3465
push -8124
push -8620
push -3888
push -9100
push -5895
pop
push -7727
push 9483
push 345603378
pop
push 7037
push 402
push -997
push 7052
push 969
push -3436
pop
push 3781
push -1853
push 2091
push 5851
push -228
pop
push -363
pop
push -1331
pop
push -7325
push 2546
push 7199
push -3388
pop
pop
push -396
push -3225
min
push -653
push 6522
push -5947
push 4418
push 736
pop
push 3886
push -8548
pop
push -8178
push 8056
push 4144
push 3515
push 1028
push 9328
pop
push 7548
push 3312
push 8330
pop
pop
push 1317
push -6821
push -9007
push 5593
push -3083
push -5238
push 4348
min
push 1454
push -5548
push -3955
push 2333
push -6737
push -5626
push -601
pop
min
min
min
push -1748
push 7223
pop
push -1857
push -3003
push 2392
push 5516
push 7949
pop
push 9661
min
min
pop
push -6168
push -971
push -1202
push -2850
min
push 6013
push -6679
push 645
push 3482
push -7241
push 7001
push -2074
push -5600
push -7161
pop
min
push -218
push -9786
pop
push 7654
push 529897635
push -1092
push 3698
push -297636606
push -155
pop
push -3834
push 235
push -3543
push -8141
min
push 3222
push 6280
push 4606
pop
push 294962712
push -2782
push -472765300
push 4860
push 757
push 4540
push 1764
push 7467
push 958
push 117
push 701
push 447
push -281
push -489
min
pop
push 4777
push -5057
pop
push 5572
min
push -1110
push -5722
push 404710269
pop
push -9601
push -9874
pop
push -1280
push -2041
pop
push -6122
push 8890
push 6161
pop
push -1822
push 243519988
min
push 608
push 7008
push -6036
push 9971
push 1949
push -6732
push 5770
min
push -5522
push -5244
push 4616
pop
min
push -3598
push 6788
push 1447
min
push 8134
push -2755
push -9411
push -6736
push 4282
push -621
push 2884
pop
push 870
min
push -2967
push -3175
push -3311
min
push -3202
push -5888
push -8815
push 2229
pop
push -613
push 3732
push 2874
push -192751667
push 3710
push -5971
pop
push 930308268
min
min
min
min
push -6259
pop
push -2559
pop
push -2913
push -7308
push 3745
push 7444
push 1447
push 2933
push -836
min
min
push -8247
push -4833
min
min
pop
push 9266
push -4371
push 9641
push 176237031
push -3396
push -4231
pop
push 4122
push -1595
push -5913
push -7915
push -2285
push -6434
push 8345
push -4862
min
push 8507
pop
push -2298
pop
push -206
push -7239
push 1799
min
pop
min
push -6029
push -9003
push -3037
push -9340
push -3558
push 9202
push 3132
push -9981
push -3494
pop
push 261
push -5
push 465
push 2796
push -4795
push 9555
push 1452
push 96
min
push -4601
push -7226
push 8184
min
push -2879
push 1923
push -5798
push 4366
min
push 1670
min
min
push -8877
push 8089
push 210
push 5491
pop
push -1704
push 1014
min
push -75
push -6100
push 7109
min
push -447
pop
push -8479
push -504
min
push 6791
pop
push 2441
push 4432
push -7001
push -9697
push 9984
push 4355
push -3069
push 2710
pop
push -5627
push -7925
push -6673
push -9398
push 7509
push 1157
push -1805
pop
push 2749
push 5990
min
push 4387
push 5362
pop
push -4271
push -6480
push -7107
min
push 582889874
push -7332
push -3907
push -105
push 8090
min
push 7067
pop
push 1874
push 6474
push 3411
min
push -8528
push -7017
pop
push 1163
push -6263
push 1037
push 5675
push -5042
push 7774
push -7154
pop
push 3284
min
push -4463
min
push -4060
push 3429
push 2195
push 3007
push 9130
push 2517
push -1986
min
min
push -5393
push 6532
push -319
pop
push -3493
push -7599
push 7671
push -533660351
pop
push 797623560
push 9821
push -9650
min
push 5033
push 9230
push -3063
push -8489
push 4511
push -4806
push -4913
push 6545
push -5212
push -5565
pop
min
pop
pop
push -4098
push 8685
push -4575
push -3592
push 191
push -879
push 6401
push -911
push 9913
push 3919
push -5720
push -1406
pop
push -5433
push -4522
push -9733
push -6950
min
push 123
push 5997
push -814867742
pop
push 801
min
push -1454
pop
push 3555
push 1404
push -123
push -6399
pop
push 7792
push 1527
min
push -3437
push -42
pop
push 5451
push 8715
push 8855
push -8424
min
push 2579
push -8990
push -4380
push 2503
pop
push -8201
push 5356
push 4291
push -9394
push -9155
push 3865
push -9294
min
push -8382
push -8608
push -1344
push 5093
push -2097
min
push 3650
push -5116
pop
push -1686
pop
pop
push 1921
push -5542
push 2253
push 5085
push -9701
push -5341
push 9940
pop
pop
push 6677
push -8014
pop
push -472
push 8265
push -2741
push 2156
push 9388
push 8751
push -7610
pop
push -3291
push 7889
pop
push 8020
push -551
push 3142
push 8859
push -5777
push 6837
push 4593
push -5561
push -3576
min
push -2610
min
push -510
push -4863
push 3059
push -1529
pop
push 3172
push -8808
push 9486
min
push -2895
push 1849
push 5742
push -929152781
push -7213
min
push 9707
push -1194
min
push 1307
min
push 941126310
push 1072
push 5707
push 8073
push 4435
push -812
push 3870
push -7662
push -8228
push -1087
push 2894
push 7480
push -33
push -3437
push -879
min
push 7169
push -1864
pop
push -3558
push -6401
push 419
push 8659
push 5549
push -8744
push -6246
push 3575
push -2331
pop
push -3957
push 7120
min
pop
push 8545
push 3210
push 9082
pop
push 3509
push 5930
push 4491
push 5425
push -5409
push -1751
push -5867
push 6587
push -9507
push 7706
push -5483
push 1993
pop
push -260
push 6043
push 5178
push 6046
pop
push 6055
push -3180
push -1228
push -4113
pop
push 7991
push 3656
push 3072
min
min
push 2365
push -8988
push -4184
min
min
push 9050
min
push 6866
push -9848
push 1702
push 8144
push 8939
pop
push 5287
pop
pop
push -8011
push 6997
push 487
push -3290
push 2130
push 5693
min
push 497908982
push 9541
min
push -3971
min
push -5586
push -8162
pop
push -1024
min
push -5110
push 1616
pop
pop
push 4555
push 5679
push 7301
push 9326
push 8808
push 3086
push -4027
push 157875993
push 77573694
push -4696
push -6510
push 5977
push -291076421
min
push -7717
push 1272
push -154
push 9768
push -1343
push 276
push 706484486
push 6072
push -7134
push -9120
push 2944
min
push -6927
push -7939
push 5540
push -7473
push -9180
push 2048
push 8691
min
push 7854
min
push -4283
push -3852
min
pop
push -8072
push -4750
min
push 9464
min
push -9139
push 3725
push 1532
push -514139718
push -9618
min
push 1699
pop
push -4124
push -812272038
min
pop
pop
push 7505
min
min
min
min
push -5679
push -7595
push -7167
push 7391
push -9082
push -139
push -7436
push -8174
push -6668
push -51
push 9990
min
push 3034
push 3854
min
pop
push -4793
push 2522
push -892
push -897686113
push -9375
push -1457
push 7195
push 786
pop
push 1569
push 7537
pop
pop
push -3727
min
push 4114
pop
push 6365
min
push -2019
push -1231
push -5535
push -119
push -875
push 2597
push -4490
pop
pop
min
push 7842
pop
pop
push 6271
push -724
push -8193
push -2504
push -7130
pop
push 8078
push -3993
push 4431
push -3023
min
push -2593
pop
push 9856
pop
push -616
push 6364
pop
pop
push -9713
push 3913
min
push -8088
push -9117
pop
push 7855
push 7657
push 2984
push -3079
push -4894
push 5426
push -5501
min
push -219
min
push 1331
push -7042
push -7943
push 6241
push -9369
push -2235
pop
push -5958
min
push 4729
pop
push 7208
pop
push 8209
push -2166
push 2093
push -9088
push 7716
min
push 673
push -5567
push -8918
push 8344
push 9543
push -1375
push 4818
push -3174
push 2059
push 1538
push 9556
pop
push 1456
push 623
push -2430
push 2397
min
push 7822
push 6852
push 7908
push -4070
push -3987
push -3747
push -1213
min
pop
push -9484
push -932690778
push 4817
pop
pop
push -1069
push 5642
push -3617
push 3254
push -8708
pop
push -4928
pop
pop
push -7812
push 5627
push -1022
push -1716
push -1462
push 5242
push 5427
min
pop
push -5053
push 9705
push -8048
pop
pop
push 1541
pop
pop
push -4771
push 3264
pop
min
push -3697
push -8022
push -5633
push -8422
pop
min
push 343
push 9830
pop
push 6775
push 4492
push -2576
push -6515
pop
push -9472
min
min
push 2926
push 8972
push 9058
pop
push -937
min
push -5632
push -9683
push 9253
push 1147
push -9950
push -2723
push -3129
pop
push -3101
push 3960
push 9673
push -2453
push -3706
push 1675
push 528
push -3909
min
push -409151662
pop
pop
push -7225
push 2399
min
min
push -2629
push -9774
push -665
push -7467
pop
push -7256
min
push 398
pop
push -9436
push 82
push 8022
pop
push 3927
push -3451
pop
push 2019
push -3297
push 519826163
push 955619618
push -648
push 2651
push 2292
push -5089
push -5973
pop
pop
min
push -6212
push -594
push 9082
push 6063
push 6312
push -9713
pop
pop
push 7401
min
push -7078
push 6765
push -8745
pop
min
push 2154
min
push -3897
push -4475
push 4364
push 1098
push -6710
pop
push 6149
push 1271
pop
push 6277
push 2834
push -3228
push 9623
push -1088
push 8885
push -5433
push -6662
push 9293
push 2102
push 5505
min
push 2087
push -5033
push 8700
push -9572
push 7101
push 6670
push -752951036
push 5345
pop
push -3926
push 1571
min
pop
push -7806
push 6459
push 7075
push -6256
push -1809
push -3742
push 606979027
push -2955
min
push -8453
min
push -2977
push -2751
push 1477
pop
push -568
push 5072
min
push -4553
push -682803485
min
push -8170
push -975
push 481717878
min
push -5663
push 3732
push 4382
push -1928
push -2847
push 2640
push 9645
push 4051
push 7709
pop
push 8535
min
pop
push -5254
push -8486
push 1395
pop
min
push 4988
push 227
push 5022
push -3512
push -6063
min
push -3017
push 4850
pop
min
pop
push -38
push 6529
push 9421
min
push -9090
push -7187
push 3586
push -5606
min
push 5073
push 2634
push -7243
push 7446
push 3025
push 5570
push -3623
push 602
push -8630
push -9117
push 5794
push 4626
min
push 1126
push -733
min
push -6331
push 7488
push -833
push -609340476
pop
push -5925
pop
push 7754
push 1975
push -4314
push 8314
push -532105619
push -1588
push 8742
pop
push 2374
push 9024
push 7254
push -6115
min
push -4085
push -42
push 9079
min
push 4602
pop
push 9057
push 3974
push 530
min
min
push -88918514
push -3990
push -5942
push -124
push -124
push -3299
push 3060
push -3488
pop
push 3929
push 3405
push 1874
push -8181
push -7071
push -1579
push -6855
pop
push 8598
pop
push 2310
push -2115
push 176
push 618
push -5224
pop
pop
min
push -7930
push -6920
push 4110
min
push 6437
push 6671
push -9613
pop
min
pop
push 273
push 2432
push 7925
push 6666
min
pop
push 1118
push 3346
push 3052
push 8272
push 5243
push -4621
push 6954
push -2652
push -3685
push 4779
push -2318
push -1129
push 5020
push -3729
push -1859
min
push -6280
push 7600
pop
pop
pop
push -9452
push 8022
push -8539
push 1491
push -6909
push 5144
min
push 2241
pop
push -1054
push 5890
pop
push -513870014
push -9262
push 2586
push -3924
min
push 9801
push 7063
min
push 6537
push -6183
push -2878
push 5031
push -5916
push 7181
pop
push 745
push -7564
pop
push -8214
min
push 6731
pop
push -9585
push -2265
pop
min
push -8218
push 6190
min
push 1098
push -3430
push -857977764
push 9083
push -291066678
pop
push 6547
push 4949
push 9039
push -9914
min
push 3911
push -7663
min
push -3592
push -6321
push 2070
push -9538
push 1112
min
push 7942
push -1048
push 9018
min
min
push -5649
push -1398
pop
push 3724
push -2588
push 5754
push 8131
push -7385
push 9403
pop
min
push 9556
push -3951
push 4358
push -7934
push -3364
pop
push -1488
pop
pop
pop
min
push 4346
push 5529
push -4171
push 6094
push -4005
push -5617
push -1168
push -1596
push -9352
push 6998
push 1488
push -4961
min
push -6130
push -9292
push 9111
pop
min
push -678
push -4687
push 4685
push 3743
push 125
push 3909
push 1372
push -5500
min
push -4016
push 1215
min
push -5029
push -427
push 5502
min
push 989
push 2066
push 8036
pop
push -4131
push 779
push 3555
push -4541
push -6339
push 149
push 7393
push -82
push -874963715
push -122
push -3095
min
pop
push 2514
push 9355
push 3316
pop
push 7588
min
push 9094
min
push 6258
push -8294
min
push -708
push 5610
push -9799
min
min
push -6051
pop
push -5953
push -2294
push 1883
push 8744
push 4363
push 8068
push 3239
push 161
push 8479
pop
push 6575
min
push -6410
push -7672
push -8942
push -4163
push 2816
push -8611
min
push 6651
push 8495
push -6175
min
pop
push 7020
push 8523
push -2595
min
push -2237
push -6365
push 5906
min
push -185
push 2711
push 4815
push -2127
push -5577
push 556
push -1845
push -4723
min
push 8798
pop
push -8366
push 6267
push -700
pop
push 7690
pop
push -2621
push -7103
min
min
push 4329
min
min
push 283110356
pop
pop
push 9612
pop
push -1154
push 6284
push -3686
push -845
push -9770
push -1052
push -3989
push 20
push 9653
push 8072
push 6266
pop
push 1006
push 5197
push -7604
push 4409
push 1183
push 6176
pop
push -6345
push 1558
push -4043
push 6938
push -8662
push 269
min
push 4002
push -9406
min
push -8968
push 9075
push 4388
push -703
push 5462
push -374
pop
push 4900
push -5137
push -2293
push -4579
min
pop
min
min
push -4730
push -6901
push 4085
push -8420
push -4546
push 6500
push 2044
push 5416
push -1294
min
push -3437
pop
pop
push -6801
pop
min
pop
push -3670
push -9594
push -4188
pop
push 4833
push -9791
push -4310
push -9800
push -3613
min
push 729
push -70
pop
push -6940
push -1672
push 330
push -996
push 6029
pop
pop
push 7001
push -8956
push -6169
push -9974
push -9091
push -2253
push 9984
min
push 142
push 1417
push 9907
min
push -138
min
push -848
push -9798
push 6626
push -1934
push -5439
push 5212
push -7690
push 831
pop
pop
push -1562
push 461
push 1748
push 671
push 8798
push -1452
push 1304
push 9849
push -8101
pop
push 2111
push 1477
pop
min
pop
push 8663
push 5773
pop
push -2212
push -9938
push 768361791
min
push -500
push 234
push 9151
push 9053
pop
push 8159
push -5459
push 9106
min
push 5077
pop
push -6166
push 1497
push 3388
pop
push 461
push 9313
push -2649
push 7426
push 8924
push -5248
push 750
push -4040
push 6042
push -7537
push -1655
push 4302
min
push -35
push 7366
push 2034
push 135
pop
push -1996
push -1327
push 2902
push -6977
push -3962
push 9496
push 9014
push -3807
push 6999
push 6260
min
push 4977
push -3896
pop
push 2417
push 8713
push -3505
push -923398618
pop
min
push 6876
push -3687
min
push -8204
pop
push 4360
push -1081
push 2863
push -222
pop
push 4420
min
push 3786
push 4799
push -537
push 780
push -4496
pop
push -8076
push 7856
pop
push 7652
pop
push 2913
pop
push 8117
push 1901
push 3575
push 3029
push 345
push -7611
push 38
push -6956
push 5188
pop
pop
pop
push 8577
push 2919
push 8241
push -867
push 9415
min
min
push -7159
push -3631
push 229
push 543
pop
pop
push 6972
push 7651
push -8235
push 2866
min
min
push -211
min
push -9338
push 914802514
push -6669
push 5340
push -9380
push -1311
push -7545
push 3201
push 9158
min
push -355
push -359
push 6087
push -7640
push -6617
min
push 4275
min
push -7414
push 1664
push 2764
push -5755
push -4131
push -3209
push -8425
push 7920
push -1
pop
push -6838
push 6959
push -8752
min
push 9673
min
push 8021
push 6595
push -6232
push -1516
min
push 6335
pop
pop
push -8592
push 2501
push 4047
push 1985
push 990
push 83
push -7639
min
push -6498
min
push -6995
push -860
push 421
pop
pop
min
push 5762
push 8119
push 6161
push 1422
push -9903
pop
push -7666
push 6970
push 4122
min
push 9649
push -9613
push -8494
push 7279
push 8001
pop
push 1291
push 6846
push -4010
push 6732
push -6573
push -1693
push -117891596
push 6049
pop
push -5711
push 3172
pop
push 6287
push -1060
pop
push -4443
push 586831215
push -1230
push 422
push 5788
push -539
push 7869
min
push -4585
pop
push 4507
push 3949
push -4077
min
push -6180
push -7843
push -9238
push 578
push -2348
push -170119666
push -2035
pop
push 8398
push -2448
push 6995
pop
pop
min
pop
pop
push -5014
push 6460
pop
push -5807
push -546
push 4028
push -9567
push -5809
push -8294
min
min
push 5256
push 9722
min
push 4965
push -8840
push -2870
push 2820
push -694
push -1141
pop
min
push -5602
min
push 1419
push 7411
push -1021
push -2822
push 324795246
min
push -2392
push 3761
push 1531
push 661239818
push 2213
push 6993
push 8865
push -9700
push -9063
pop
pop
push 5982
min
push -7918
min
push -5724
push -2746
push -1116
push -738148529
pop
push -9012
push -9598
pop
push 5098
push -8360
push 2654
pop
push 1709
push 6964
pop
push -6228
push -779
push 9499
push -2580
pop
min
push 6011
push -460
push 5399
pop
push 5403
push -4324
push 4609
pop
push 3256
push 2881
push -2175
push 3632
push 1894
push -7706
push 4230
min
push -48
push 9344
push -2651
push 5685
push 2940
push -846
push -4972
push -5879
push 5965
push 1420
push -9365
min
push 9644
push -1172
push 3692
pop
push 5488
push -2333
push 3337
push 9302
push -4158
push -6307
pop
push -21491890
pop
push -9766
pop
push 868
push -336
push -6775
pop
push 3725
push -3515
push -776
pop
push 266
min
push -4327
push -5139
push 431
push 2954
pop
push -4818
push 9240
pop
pop
push 263361833
push 3169
push 1115
push 4739
min
push 9641
push 6725
push 1966
push -1831
push -4702
push -3225
pop
push 399
push 2340
min
push 8624
push 5907
push 8636
push 6215
push -4957
push -4336
pop
push -5223
push 470
min
pop
push 7359
push 1779
push 3840
push 7713
min
pop
pop
push -9169
push 7163
push 5564
push -1193
push -5059
push 2017
push -582
push 614
pop
push 5713
min
push 7987
min
push 8186
min
push -6713
push -478
push 1195
push 1183
push 8374
push 1359
push -9028
push -4496
pop
push -5270
push -5921
push -3044
push -8200
push 6333
push -4952
pop
push 9336
push -3635
min
push 3647
min
push -7427
push -6299
push 9557
min
push -921
min
push -8097
pop
min
push -1120
pop
push 9073
push 9955
push 5991
push 8270
push 9688
push -5315
push -4818
push 1189
push 4549
min
push 6162
push 9046
push 7059
push 2189
push -9189
push -7177
push 6578
pop
min
push 4772
push 7257
push 3487
pop
push -5335
push -597
push -642
push -6182
push 6827
push -9435
push -1303
push 1370
push 8326
pop
push 5698
push -3980
push 4328
pop
push -569
push 861910985
pop
push 6449
push 8670
pop
min
push 1797
push -1854
push 3760
push 2636
push 2466
push -7100
push 9979
push -7295
push -5386
min
push -3327
push 8109
push -537
min
push -4631
push 4180
push -5859
push -9208
push -2019
push 6225
push -5433
push -9891
push 632
push -730
push -3280
min
push -3262
push -1606
push 6422
push 932
push -5228
push 9113
pop
pop
push 6461
push -767
push 994
min
pop
push 8449
push 5071
push -7377
push 8032
push -9200
min
push 3034
push 4335
push 816
push 1428
push 8480
push 9777
push -5629
push -7761
min
push -3747
push -5491
push 650447300
push 5472
push -2017
push 4690
push 9648
push 8615
push 2892
push 4516
push 4022
push 3496
pop
pop
push -1696
push -5653
push 1875
min
push -2233
push -8994
push 921
push 2841
push -1265
pop
push -3019
push 8728
pop
push 1558
push -1111
push 2528
push -1226
push 5381
push 5160
min
push -8999
push -1991
push 1964
push 9107
push -4145
push -5191
min
push 6753
push 9355
push 7674
push -3550
push -2215
push 6583
pop
pop
push 2090
push 811367653
min
pop
push -2132
push 212327626
push 5545
pop
min
push 7698
push -3111
push 8245
push -2278
push 4287
pop
push 6550
push -2872
push 3713
min
push -2575
push -3313
push 4640
push -7328
min
push 6389
push -9041
push -2920
push 2726
min
push -2856
min
push -1271
push -8559
min
push -9938
push -6962
push -6637
pop
push -3033
push -5021
push -6313
push 9158
push 3298
push -1628
pop
min
push 2746
push 7560
pop
push 4891
push 6889
push -9429
pop
push 9572
push 6947
push 5730
push 1837
push -6321
push -3907
push 2697
push 847
push 1359
push -8713
push 5045
push -3631
push -3552
min
push 5609
push 9335
push -4541
push -2301
push 9829
push -5229
push -8027
push 6952
push 7956
push -3552
push -4806
push -4758
push -33
push -1503
min
pop
push -5860
push 9751
min
push 9766
push -1432
pop
push -6185
push -5226
pop
push 5448
push -7561
push -5213
push -2988
push 7607
push -817
push -6859
push -457
push -2230
push 4830
min
push 8024
push 9055
push 4245
pop
push 4940
min
push -7602
push 187
push 4096
push 9975
min
pop
push -710
push -7488
pop
push 2128
min
min
push -108
push 2032
push -7607
push 155
push 8865
min
min
min
push -8497
pop
push -1969
pop
push -9456
push 7352
push -4359
push 8277
push -5898
push 5067
push 9335
pop
push 9109
min
push -2454
push 6577
push -4159
min
pop
push -8077
push 1062
push 9150
push 8308
push -1912
push -874
push 9802
push -4177
push 6673
push 62
push -7474
min
push -3344
push -2245
push 9385
push -7558
push 4220
push 2270
min
pop
pop
push -5490
push -7723
push 779
push 3569
push -9729
push 7489
push -5409
push 2013
push 565
push -8200
push 1844
push 4251
push 6124
min
min
push -3633
push -4066
pop
push 63482783
push -8146
push -3915
pop
push 5461
push 6713
push -3974
push -4480
push 4984
push -9041
min
push -2997
push -7877
push -9096
push 3685
push -3494
push 916
push -4897
push -5144
pop
push 1080
min
push 7803
push -9196
push 2689
push -9480
min
push -7468
push 88
min
push 2403
push 2599
push -6916
push 7516
push -9291
push 1690
push -2382
push 3352
pop
push 5008
push -1300
push -8739
min
push 1825
push -2786
push 7142
push 8606
push 7932
push 7863
push 1118
push -9389
push -8616
push 2500
min
push -5225
push -6794
push -7513
push 3469
push 4029
push -7444
pop
push -1770
push -7045
min
pop
pop
push 5567
push 1451
min
min
push 7932
push -9763
push 3539
push 5443
push -8068
push 9575
push -1827
push -8392
push 6685
push 6584
push -692
push 7572
min
push -1894
pop
min
push 5844
push 6602
push -6112
push -3995
min
push -4500
min
push -5985
push -2713
min
push 2683
push -587
push 7229
pop
push 6351
push 360
push 5815
push -8088
push -4509
push 3902
push 2491
min
push 3345
push -1073
push -5200
push -6971
push 647
push 9166
push 9219
push 2307
push -1504
push 108
pop
min
push -5707
push 3736
push 7135
min
push -5981
push -2004
push -2685
push -935
push -4091
push 6507
push 429
min
push -4578
push 6841
push -6804
push -4933
pop
push -601
pop
push 1669
min
push 2116
push -5315
push 1367
push 6365
push 9948
pop
min
push 5890
min
push 8735
push -3210
push 5260
push 5196
push 7546
push -8366
pop
push -8856
pop
push 7659
push 4688
push 4323
push 1378
push 1274
push 1832
push -200210215
pop
push -6439
push 8549
push -5237
min
min
min
min
push -8006
pop
push -777
push -5355
push 9721
push 8363
push -2446
min
min
push -3122
pop
push 4313
push -6297
min
push -2310
pop
push -3517
pop
min
push -6337
push -1206
min
push -2458
push -8388
push -5356
push -5312
push 3068
pop
push 1751
push -877
pop
push 6637
push 8990
push -1276
min
push 1813
push -3704
pop
push -671642354
push -6104
pop
push -4388
push -5187
push 9578
push -3898
push -988
push 3161
push -2747
push -4888
min
push -3977
push 1378
push 4844
push -2740
push -169
push -803
min
min
push 3879
push 3358
push 3209
pop
push -1800
push 2436
push 3244
push 1582
push 3944
push 1077
min
pop
push -298
push 195
push 2281
push -210
pop
push 1962
push -6920
min
min
push -6165
pop
push 205
push 5873
push 9666
push 667
push -8013
push -5254
push 816
push -1218
pop
pop
push 5285
push -4952
push 4356
push 7065
push 9468
push 4379
push 2488
push -9101
pop
push 409
push -2470
push 5313
push 102620606
push -6090
push 397
push 6688
push 1663
push 585
push 7428
push 6405
min
push 112
push 1161
push 7373
push 5391
push 5085
push -4969
push 7672
push 6707
push 8
push 439873151
push 5068
push -1186
push 8448
push -1656
push -558
min
push 620
push -5702
push -9444
push -3817
push -2435
push -8424
push -1546
min
pop
push 2935
push -9212
pop
pop
push 872
push 1239
min
push 2408
push 6667
push 7397
push -3588
push -4326
push 6446
pop
push 721
push 2885
push -374007328
push -6636
push 2709
push 7832
push 6201
push 1296
push -4357
min
push -8923
pop
push 9655
pop
push 263
push 531
min
push 7194
push -8816
push -8380
push 6453
push -785
push -8409
min
push -8301
push 5676
push 4764
push 444
push 4939
push -6476
min
min
push -4296
push -8811
push -69
min
pop
pop
push 5763
min
min
push 9822
pop
push -6345
push 7641
pop
push 3749
push 1787
push -8317
push 7888
push 9877
push -6127
min
push -6956
push -8843
push 9641
push 1438
push -705166429
push 2621
push -3417
min
push 3508
push 3204
push -4834
min
min
push -6904
push 4967
push -5249
pop
push -8084
push -7220
push -7872
push -6893
push 730
push 5615
push 9054
push 4888
push -1740
min
push -8044
min
push 3690
push -730
push 481
min
push 5368
push 9842
push -5406
push 4730
pop
push 1273
push 9669
push 5748
pop
push 9698
pop
push 3697
push -8611
min
push 6194
push 6151
push -9069
pop
push 9018
push 3715
push -6915
push -427
min
push 7795
push 4817
push 1843
push -6297
min
min
push -8199
push -9898
push -4326
push 2665
push 8552
push -3321
push -3305
push -9018
min
pop
push -4831
pop
pop
push -8473
pop
push -9414
push -2038
push 900
min
push 316122776
push 251
push -9172
pop
push 6067
pop
push 7756
push -466
push -2803
push -6225
pop
push -146463526
push 3806
push -9517
push 9821
min
push 2219
min
push 9512
pop
push 8732
push -4239
push -1353
pop
pop
push -9967
push 7000
push -1976
push -6382
push -3222
push -4831
pop
push -9608
push 2975
push 9777
min
pop
push 8802
push 1331
push -9384
push 6707
push -3192
push 7459
push 4231
push 4747
push -7561
push 6381
pop
push -9491
push 8265
min
push 8266
push 5763
pop
push 3828
push 8618
push -4117
min
push -9300
min
push -7309
pop
push -2440
push 783
push -5565
push 3073
push -8147
push -5941
push -1009
pop
push 6877
push -4381
push -880
push -5000
push 6977
push 8418
push 3414
push 7688
pop
push 74861939
push 2325
push -6171
push -8018
push 572
push 176503524
push -437671218
push 6199
push 20
push 4781
push -5440
push 1247
min
pop
push -2322
pop
push -3230
push 1397
pop
min
push -9427
push -5534
push 2938
push 9776
push -2132
min
push -180
push -3705
push 1421
push -9743
pop
push 699
min
push 4973
push 5599
push 7966
push -930
push 469
push 9458
min
push 9977
push -5432
push 9021
min
pop
push 7309
push -6343
push 5761
push -5910
pop
push 5338
min
push -7315
push -5480
min
push -8758
push -7365
push 9807
push 1598
push 148
push -5120
push -7628
push -8072
push 7719
min
pop
push 6316
push 3853
min
push 689
push 6718
push 9990
pop
push -3845
min
push -5766
push -2984
push 9090
pop
push -7255
push -6169
push 796
push -9134
push -4046
min
push -6960
push -9125
min
push 9759
pop
push -5805
push 3187
push 755
push -7926
push -9233
push 9492
pop
min
push -3443
push -2111
push 9757
push -9358
pop
min
push -6613
min
pop
push 6378
min
push 8255
push 2118
push 4561
push -1831
push 1286
push -5882
min
push 7620
push -7332
push -3091
push 8340
push 9507
push -2108
pop
push 3609
push -9310
push -1850
push -6980
push -7242
push 3217
push 9229
push 1281
push 4761
push 6288
push -7509
push 6934
push -9357
pop
push 7875
pop
push 3870
push 3018
push 5566
push 7745
push -3135
push -586698402
push -4245
min
push 2305
push -6926
pop
pop
push -5346
min
min
push 8597
push 7590
push 9499
push 8563
push -6550
push 1172
push 1480
push -8110
push -3354
pop
push 6082
push 1228
push 9177
push 3249
push -169
push 5251
push -6024
push -5557
min
min
push -9760
push 7583
push 6303
push 7642
push 2474
push -2595
push -608544857
push 7638
push 224
push -6350
push 9817
push 9038
push 5414
pop
push 1334
push 1899
push 2811
min
push -251
min
min
push 6279
min
push 7722
push 6226
push -2950
push -2381
push -704
push -7616
push -2292
push 8772
push -4435
min
push 7131
push -589
push -1893
pop
push 2145
push -5475
push -3659
push -7098
push 7312
push 9655
push 3596
push 730
push 6180
min
pop
pop
pop
push -1829
push 335497338
push -2790
push 9738
push 8383
push -6293
push 7324
push 8629
push 3272
push 8577
pop
push 101
min
push -7942
pop
push 2353
min
push 5804
pop
pop
push 6198
push 8040
pop
pop
push -4635
push 7459
push -2292
push 7053
pop
pop
push 2032
push -8390
push -9251
pop
push -9694
push 743764820
push -2846
push 5169
push 5590
push 1360
push -5901
push -4789
push 3428
push -3105
push 5646
push -4828
push 1422
min
push 583
push -6959
push 9717
push 1876
push 6073
min
push -2258
push -9913
pop
push 5360
push -9492
push 2668
pop
push 6039
push 5682
pop
push 2117
push 2637
push 110
min
push -1778
push 7462
push -5603
push -6390
push -8274
push 795
push -6973
min
```

```expected hidden
empty
empty
empty
empty
-1479
-4459
6734
-4459
-9408
-9408
-9989
-2676
-4459
-9989
-9989
-3472
-9989
102041685
-9989
-1130
-2133
4713
-4408
-117778276
-117778276
-117778276
-117778276
1016
-9408
6317
4653
4844
9744
7663
-117778276
-117778276
-9989
-117778276
-117778276
8789
-117778276
-5005
-3882
4601
-117778276
9793
-117778276
-7217
-244392270
2042
-7119
2893
-244392270
8744
-397116222
-397116222
7911
-5785
-397116222
-5170
-397116222
-397116222
-397116222
-397116222
7973
-397116222
-397116222
-397116222
5262
-397116222
-397116222
-851
-7236
-397116222
3540
244
-3989
-1003
-3940
-6199
-449
6197
150
-2433
-397116222
-117778276
-397116222
7770
527
7958
-933
8263
-5379
-397116222
87239916
-397116222
-397116222
-397116222
6092
-397116222
-397116222
5750
-8731
-397116222
678
3121
-397116222
-930
-78
-397116222
8968
-397116222
-214
-397116222
-397116222
-397116222
-397116222
3889
-397116222
-397116222
-397116222
-3244
-1964
-397116222
-3477
-1234
-397116222
2503
-397116222
-7663
5700
1466
-790810506
-790810506
-790810506
-4235
-1148
-790810506
-5473
-790810506
-790810506
6438
-790810506
-790810506
-790810506
2721
-9696
-832282521
-2132
-832282521
-832282521
-832282521
2969
-832282521
-8283
-832282521
-2600
-9263
-832282521
-832282521
2087
-593
-4884
4603
6628
-832282521
9207
-832282521
-3352
-832282521
7278
-941
-832282521
-3654
-832282521
-832282521
-6038
2537
1063
5187
-7230
-832282521
-3391
-832282521
8186
-832282521
-832282521
1515
-832282521
-832282521
-832282521
-1184
-8019
-832282521
-832282521
-832282521
-832282521
-832282521
-5483
4020
-9666
-5295
-832282521
-832282521
-832282521
1869
-832282521
-6752
-832282521
-832282521
-832282521
-242
9102
-9293
-832282521
4813
-9729
-2947
-189
-832282521
-832282521
-832282521
8204
-832282521
-832282521
-832282521
3275
4417
-832282521
-832282521
-832282521
-8962
-832282521
-832282521
-832282521
-451
-832282521
-5794
-5985
-832282521
-7223
-832282521
42
-832282521
-7659
-832282521
-8173
7940
-832282521
-832282521
-832282521
5113
8488
-1001
-2225
-3888
-832282521
-832282521
-832282521
1837
-95
-832282521
-832282521
6095
3009
-832282521
-2694
-832282521
2482
-4346
5276
-832282521
-3303
-5385
2881
-6414
605
-832282521
7089
-2156
-832282521
-1569
-832282521
-832282521
-244392270
-832282521
9158
6161
-832282521
-832282521
-832282521
-832282521
943118149
-832282521
-832282521
-1517
9758
-3990
8448
-832282521
8536
170
-832282521
-832282521
-832282521
-832282521
-9498
2034
6000
-9315
3032
9918
-832282521
-328
5052
1065
6063
-832282521
-2062
-832282521
8035
-397116222
5938
-832282521
-832282521
-8519
1507
-832282521
-832282521
-832282521
-6001
8993
4543
6710
-832282521
5786
2631
-4649
1750
-832282521
128
2386
4706
1185
-4518
3368
-832282521
-832282521
-832282521
-4209
755
9220
1338
-2445
-289357883
-2283
-9520
9613
-5742
-2364
-832282521
-9658
-4345
-832282521
-832282521
-2939
-832282521
-832282521
-4615
-832282521
-832282521
3876
552
-2730
-832282521
1174
-5962
-832282521
3089
8316
-4907
3000
-5502
9933
-832282521
-832282521
-832282521
961741965
-832282521
4033
-832282521
-1770
-832282521
-832282521
-7765
5960
3996
-832282521
-832282521
-9512
-7668
2943
-832282521
-832282521
-7781
3651
-3950
-90
5503
-5356
-832282521
-1911
-3997
-1461
-832282521
-832282521
9739
-832282521
-832282521
-832282521
-6370
9582
1879
6431
9272
-832282521
-8091
-832282521
-832282521
6592
-832282521
2110
7088
-832282521
-7753
-832282521
-8202
-2976
8914
-5711
-832282521
-9826
1641
-832282521
3076
-832282521
-1396
7566
-832282521
5358
-832282521
6465
-832282521
-832282521
-366948030
-832282521
2992
-832282521
-832282521
-793
-2406
-9344
-832282521
-6170
6901
-832282521
-832282521
-6105
726
7963
4892
-832282521
9854
6437
-5629
9066
-832282521
-832282521
-832282521
-832282521
4176
-8637
-832282521
-832282521
493
2252
-832282521
-832282521
-832282521
4483
-2528
-8169
-832282521
-3361
-981
-832282521
2073
-832282521
5102
-832282521
-6148
-832282521
-832282521
-896
-832282521
-832282521
7235
8971
-3431
-832282521
9038
-832282521
-9133
-832282521
-832282521
7404
-832282521
-9060
-832282521
-175
-1627
-832282521
5697
-1731
-2379
3209
643
1606
-930499158
-930499158
-930499158
3125
-930499158
-3234
-930499158
-930499158
-3252
-930499158
-930499158
-930499158
-930499158
-930499158
9490
-930499158
-930499158
6820
-930499158
-930499158
-930499158
-2480
9345
-930499158
-930499158
346
7106
7652
6472
-930499158
-8142
-930499158
-1588
-930499158
8740
2277
-930499158
-930499158
-4948
3143
-930499158
2685
-9058
-930499158
2295
3106
-930499158
2353
-930499158
-5577
-930499158
-602
-930499158
-930499158
-930499158
-930499158
-4297
-9104
9653
-5283
-930499158
-930499158
-7
-930499158
-1001
-2754
7198
-930499158
-930499158
9122
-930499158
-6629
-930499158
-930499158
-930499158
-930499158
-930499158
-7671
9483
-930499158
-2047
-930499158
-930499158
5033
-930499158
-9726
-930499158
-930499158
-5217
-930499158
-930499158
-930499158
-1612
-930499158
-8513
-930499158
-3970
-930499158
-3111
1094
-930499158
-6980
-930499158
-930499158
-8839
-930499158
-930499158
-930499158
7815
-6658
112
-930499158
9919
-8813
-930499158
-9663
-930499158
-930499158
434901951
-930499158
-930499158
-2722
-6257
-930499158
-930499158
-930499158
-930499158
-930499158
-930499158
-4219
-930499158
-930499158
6250
-930499158
-2193
2028
-930499158
-7358
-2782
-6245
1444
-930499158
-930499158
-930499158
-930499158
432935356
4466
-9437
-5668
-930499158
3472
-930499158
-930499158
-9665
-930499158
-3140
-930499158
-930499158
-930499158
1091
-930499158
-2956
2315
-930499158
4103
-930499158
-8872
93
-184
-148049736
-2328
-3904
-930499158
-930499158
3793
-4143
-930499158
4418
-9771
-930499158
-930499158
-930499158
-930499158
6214
7805
-930499158
3981
-930499158
-930499158
-4057
-930499158
5852
-964
-930499158
-4218
-930499158
2911
2558
3039
9676
5290
-930499158
-930499158
-1058
-9392
8842
-930499158
2700
-930499158
-930499158
6376
-930499158
-9870
-802
-930499158
-930499158
6629
6237
-930499158
-9757
-790810506
1718
-930499158
-930499158
139
-8562
7892
-59969697
-930499158
-7542
-930499158
-930499158
-930499158
-930499158
4716
9683
-930499158
1670
-4609
8174
-930499158
3041
-930499158
-930499158
-2141
5298
9466
-930499158
3601
-930499158
7003
-930499158
-930499158
-930499158
-1868
3124
-930499158
7953
-930499158
-930499158
-930499158
-930499158
-930499158
-8216
1798
-5544
-930499158
-4822
-930499158
-930499158
-930499158
-8296
1180
-930499158
-930499158
-930499158
889161511
-1654
-4763
-930499158
8317
-8001
-930499158
2669
3957
-1598
-930499158
-7549
-930499158
-3093
-9299
-930499158
-930499158
-282939937
-187
-930499158
-3525
971
-9585
-5903
-930499158
-930499158
8977
-832282521
-930499158
-748953869
-7534
-930499158
-7430
-930499158
-930499158
-930499158
-675861290
-2653
-6570
-930499158
-930499158
-5792
-5028
241
3206
-957
-3126
-5129
-930499158
-8924
8937
-930499158
-930499158
9923
-9005
-930499158
2449
9372
-7350
1739
-2261
-930499158
-930499158
-922
9689
-912
-930499158
-930499158
-930499158
8528
-9085
-930499158
-8049
-930499158
-930499158
1678
8461
1090
-407
-4296
-930499158
-3032
-930499158
-5636
-7998
-930499158
-930499158
-930499158
-930499158
8661
-930499158
-9891
-930499158
-9591
-3098
8205
-8505
-930499158
-930499158
-930499158
-3083
-930499158
-6393
-930499158
-930499158
-930499158
-8801
2809
6850
-930499158
1928
-930499158
-930499158
-930499158
-930499158
-1533
-930499158
-930499158
-930499158
-930499158
-930499158
-4493
9361
-6917
-203
-930499158
-7009
-930499158
7016
-5422
-930499158
8158
9869
3159
-930499158
6545
-930499158
1468
-930499158
8465
2772
-2871
-554832958
-930499158
-930499158
9785
-930499158
7108
-930499158
-930499158
5867
-930499158
-930499158
4986
-6313
-930499158
7276
5198
-930499158
-930499158
-930499158
3123
7064
-7096
913
-2276
-930499158
3289
8505
1558
-8172
-954771074
-8618
-954771074
-954771074
-7110
2647
7841
-954771074
-9865
-954771074
-1342
-954771074
9791
-430330563
-954771074
-9399
-954771074
-954771074
-4823
1383
-954771074
-954771074
-954771074
6637
-954771074
-954771074
7650
3828
-954771074
-954771074
-954771074
8405
-2540
-2170
-954771074
-954771074
-4821
-2838
-954771074
8624
-954771074
-954771074
-954771074
-954771074
-954771074
612
-954771074
-93
7000
-954771074
-1902
-9910
-1675
-954771074
-954771074
-954771074
-954771074
-954771074
-6315
5901
6769
-7533
-9479
-954771074
3135
-954771074
7399
1832
-954771074
-954771074
6062
1581
-954771074
-954771074
-7066
-954771074
-954771074
9280
-4013
9404
-954771074
-7191
-8692
-954771074
8301
-954771074
-954771074
-954771074
-954771074
9025
-954771074
297
-954771074
208
-7375
-954771074
3501
-1676
-6101
-8996
-1787
-954771074
-954771074
-954771074
-2202
-954771074
-954771074
-954771074
-954771074
-954771074
4759
2444
-954771074
-814
9814
-954771074
-954771074
7206
-954771074
470
-954771074
-954771074
-954771074
-1475
-2544
9198
-3853
-954771074
-1824
403
3978
-954771074
-954771074
-5508
375
-954771074
-6381
-7527
-954771074
3336
-1353
2294
-954771074
-1155
-954771074
-954771074
5010
-954771074
-954771074
-954771074
8647
-1263
-5747
-4983
-954771074
-954771074
-954771074
-954771074
2737
-954771074
-4093
-2498
1363
-5666
-954771074
-2243
6561
-6279
92
-954771074
8712
-3645
2361
-954771074
-7781
-2738
-954771074
-954771074
1658
9883
-954771074
-1788
-4812
1790
-954771074
9612
-954771074
-4896
-954771074
-111
-954771074
-954771074
3455
-954771074
-954771074
-954771074
8243
9752
4140
-954771074
-954771074
-954771074
-954771074
-954771074
-954771074
5756
-954771074
-954771074
-954771074
-9613
823
-954771074
-3728
-954771074
-954771074
-1375
-7280
-954771074
-954771074
-954771074
-954771074
-9862
2369
330
5189
128
7770
-954771074
-6967
2676
2525
-462
-954771074
-954771074
-954771074
-7549
-954771074
-3602
-954771074
-954771074
-439
6429
9058
-954771074
-954771074
-954771074
-954771074
-1706
-954771074
8752
-954771074
-954771074
-954771074
-4215
-954771074
-954771074
-954771074
-6823
-954771074
-5571
-9821
3089
-4829
928
6729
-329
-1842
3611
-458
24
-6370
-4130
-954771074
1367
-4033
-5297
7226
-954771074
708
6853
-954771074
-954771074
1883
-4432
1614
-954771074
-954771074
-954771074
-954771074
2994
-954771074
-954771074
-1307
-581
-954771074
351
-954771074
-954771074
2854
-8433
-954771074
-2247
-954771074
-954771074
2614
6782
-954771074
-954771074
-954771074
-5203
-5781
-954771074
-954771074
-468813183
555
-954771074
-3559
-954771074
-954771074
4770
-954771074
7808
-1713
-1064
6365
9616
-169
-954771074
-954771074
-954771074
-954771074
2396
-4523
-6911
-2257
-5041
-954771074
-2730
-954771074
-5968
-954771074
-954771074
-954771074
-954771074
5926
-954771074
-954771074
7465
1503
-954771074
-2953
-4190
-954771074
-954771074
-8114
-954771074
-954771074
-6635
606
2866
-6857
-954771074
-4331
-3789
-954771074
8771
3957
26
-954771074
1022
9841
-954771074
4365
-954771074
-8852
-954771074
-1676
-954771074
3397
2662
-954771074
-954771074
-171
-954771074
-954771074
-954771074
-1460
1042
-2163
7167
3842
-954771074
-954771074
-954771074
-954771074
-954771074
-1663
-3887
-954771074
-954771074
2268
-7531
-954771074
-1240
-954771074
-954771074
-954771074
4455
-5677
-954771074
-3795
-7897
-954771074
-954771074
-9888
-1340
-954771074
-954771074
5552
-9745
-2493
-888
-954771074
-954771074
-954771074
-954771074
-954771074
266943199
6747
-954771074
-954771074
60
7836
-9552
9294
-954771074
5164
-5768
-954771074
-954771074
-954771074
-7659
1523
-954771074
-954771074
-4053
-6182
5990
-954771074
-954771074
5834
-954771074
-954771074
5561
-476
-954771074
-954771074
3462
-6971
-954771074
6598
-954771074
-954771074
-2119
-954771074
-954771074
3651
-954771074
-2192
8128
-954771074
-4950
-1690
-422
5312
-954771074
-954771074
-954771074
9790
-954771074
-2015
7552
-954771074
-954771074
9440
-954771074
-3440
-954771074
-954771074
152885161
-954771074
-954771074
-954771074
-954771074
-954771074
-2488
-954771074
-954771074
5094
-954771074
-954771074
-7952
-954771074
-954771074
7546
-8101
3947
-954771074
-954771074
-954771074
3956
-954771074
-954771074
-1901
8899
-1037
-954771074
-3344
-954771074
-8201
-954771074
-3376
-954771074
-4867
-9403
9690
-954771074
-954771074
-2
-954771074
-1095
-4091
-954771074
-2275
-954771074
8557
4609
-4509
-954771074
-954771074
-954771074
-6340
-954771074
8580
-386656537
-954771074
2957
171
-954771074
8989
-954771074
-3088
-1472
5336
5687
-954771074
-954771074
-954771074
-7160
-954771074
9832
3070
-954771074
-954771074
-954771074
-954771074
3740
-954771074
-954771074
-954771074
-954771074
1408
-954771074
-954771074
4385
4916
8189
-954771074
7874
4758
9625
-954771074
3587
-954771074
-954771074
-954771074
-1242
5391
-954771074
-3420
-954771074
-9337
-954771074
-954771074
-954771074
-954771074
-954771074
-954771074
-954771074
-9063
2677
7984
848
-3166
2456
-954771074
-954771074
-1048
-954771074
1629
-954771074
-954771074
-6614
-6184
-954771074
-954771074
-7735
-4899
-954771074
-954771074
4878
6554
8644
2336
-2528
3092
2419
-954771074
-954771074
-3047
-1493
3259
-954771074
-954771074
-954771074
-1503
-954771074
2559
-954771074
1580
-954771074
-954771074
-649
-5981
-954771074
-4353
-954771074
-954771074
-6665
-2906
4145
-954771074
-954771074
5689
-954771074
-2616
-954771074
-954771074
-954771074
554
6738
9289
-954771074
-954771074
-2249
-4899
-8591
-954771074
-954771074
-3726
-954771074
-954771074
-954771074
-954771074
-5196
-954771074
1835
-954771074
-8030
-954771074
-9592
-954771074
-954771074
-954771074
-366620806
-954771074
-3129
-954771074
-2430
-954771074
6264
456
9538
-954771074
5531
-954771074
-9930
-954771074
9415
5201
-954771074
-2699
9535
-954771074
8805
-954771074
9139
-954771074
-954771074
-954771074
-954771074
6967
8748
-50
-954771074
-4103
-9703
-7081
-674
5459
-954771074
-954771074
-521
2612
-954771074
-954771074
-521933572
8333
-954771074
7354
-954771074
3723
-954771074
-954771074
-4519
-954771074
-2972
-954771074
9661
-954771074
-954771074
-954771074
-954771074
-8971
-954771074
-2201
7666
-1051
9215
-954771074
5647
-954771074
-954771074
6342
-954771074
-2208
-954771074
-954771074
2707
-954771074
398
-954771074
8886
-954771074
-9560
-954771074
-4339
-954771074
-954771074
-954771074
-954771074
-954771074
-954771074
-9595
-5759
-954771074
-954771074
-525
-954771074
-800
8806
-954771074
-954771074
-954771074
-954771074
-954771074
-8463
-954771074
-954771074
8330
-954771074
-5467
-954771074
1565
2817
797868014
1989
7791
-954771074
-954771074
-954771074
-2743
-954771074
-954771074
5387
2522
-954771074
-954771074
-954771074
-954771074
-954771074
-954771074
-954771074
2705
-954771074
6502
1579
-8574
-954771074
-954771074
-954771074
626
-954771074
861
-954771074
2505
-9690
-954771074
-6807
-954771074
-954771074
3284
8802
-954771074
-954771074
572624152
8749
-4267
-954771074
-954771074
-6787
-954771074
-954771074
-6764
8224
-954771074
-5331
8294
-954771074
-954771074
-954771074
3272
-954771074
-5372
9486
-3850
-954771074
-2546
-954771074
-954771074
9426
-954771074
-5796
-954771074
8740
-954771074
-954771074
-954771074
298
-954771074
-954771074
-954771074
-954771074
9178
2365
3762
1173
-954771074
-954771074
-1370
7714
-552
-954771074
9041
-954771074
-954771074
-954771074
-954771074
-954771074
-501
-954771074
-954771074
-1899
-954771074
-954771074
717
-954771074
-8718
-954771074
-5269
-954771074
-4677
-954771074
-954771074
-954771074
6556
-954771074
-954771074
-954771074
-7575
9464
-7584
691
-954771074
-7915
-912
-9088
-954771074
-954771074
-954771074
-954771074
-954771074
-2289
4972
-954771074
3283
-954771074
-4531
-1333
-954771074
-5396
-954771074
7798
-9989
-954771074
-954771074
-954771074
2884
-664450937
7319
-1784
-954771074
-954771074
-8606
1133
6126
-954771074
-5506
-954771074
-954771074
-954771074
-1605
4780
-954771074
-954771074
-954771074
-9266
-954771074
-6854
874
-9749
-954771074
-1049
8382
-5821
-954771074
7763
-954771074
1885
-954771074
-8170
-954771074
-954771074
-954771074
-954771074
-954771074
-954771074
-954771074
508
4487
-8545
-7448
-6990
4589
-5093
1086
-954771074
-954771074
-4992
-1452
-8095
-954771074
-308
5119
-4144
3968
6416
-954771074
-36
-7459
-954771074
6576
-7545
-954771074
-8761
-954771074
8520
1708
-954771074
8203
-4947
-954771074
-954771074
2503
-954771074
-9805
5819
-954771074
-4313
-954771074
-954771074
1548
-1262
9789
-3039
-954771074
9937
-954771074
-954771074
4152
-5698
-8630
-954771074
3274
2306
-954771074
-954771074
4394
-954771074
-954771074
-954771074
2349
2759
-954771074
-2781
-9
-4879
-954771074
-4020
-6126
4428
-954771074
-8767
-2821
-954771074
-954771074
-6529
-954771074
-954771074
-8972
6080
-954771074
-954771074
-954771074
-954771074
-954771074
-954771074
1822
4335
57724974
1
-954771074
3984
1078
5738
-296
-8109
4901
1300
1999
-5562
-954771074
-954771074
6934
-1171
88
905
8244
2432
-954771074
-5671
-954771074
-954771074
-8890
58
-954771074
-954771074
-954771074
-954771074
9472
-954771074
-954771074
-507
8863
-2710
-5977
-7937
-954771074
-9902
-954771074
-954771074
-980735346
-9037
-980735346
-980735346
-980735346
1464
6257
-5761
-567
-980735346
-980735346
4330
-980735346
480
-2247
-5176
-3345
-1826
6935
-980735346
630
3232
-3296
-980735346
2264
-980735346
2469
-980735346
5574
-7765
-2547
8974
-672
-980735346
-1110
5562
-980735346
-980735346
-980735346
-980735346
-980735346
-980735346
-309518208
-6079
-980735346
-980735346
-980735346
-980735346
-980735346
-3739
6527
3550
-980735346
-8844
-2532
-9958
-980735346
-980735346
-8932
-980735346
-980735346
-980735346
-980735346
-980735346
7629
7023
9815
-980735346
-9521
-980735346
-980735346
1773
-3648
-980735346
-980735346
-3890
-980735346
4842
813
-247746786
-980735346
-980735346
-8278
-980735346
9317
4021
-980735346
-980735346
9111
-9977
-980735346
889
-980735346
-980735346
-980735346
9963
-980735346
9340
-980735346
-980735346
-2086
-980735346
6326
-980735346
-980735346
-1355
6953
-9631
-146737761
-980735346
-1237
-980735346
9252
-980735346
4284
-980735346
-980735346
3790
-980735346
-1249
-980735346
-980735346
-980735346
166103521
-1122
-980735346
-8669
-980735346
-980735346
8224
2880
-5212
-980735346
6370
-980735346
1756
-7688
-980735346
-4451
6419
5348
4332
-980735346
643
4140
-980735346
-4088
-9050
4125
-980735346
3923
-5132
5142
-980735346
-5007
-528
6401
-980735346
-980735346
-2298
-980735346
-395601761
-980735346
-7771
-980735346
3188
-980735346
-980735346
9197
8095
2372
8978
-980735346
-5416
-980735346
-2245
-980735346
-980735346
-8589
-980735346
-980735346
7018
-980735346
1165
5041
-8735
-980735346
-4084
-980735346
-9794
-980735346
-980735346
5914
-980735346
-980735346
8762
-980735346
-8497
-6467
-980735346
-980735346
-5052
-980735346
1555
-2714
-5754
-980735346
-3919
-980735346
-980735346
-9816
-980735346
-980735346
-980735346
8713
-980735346
-6202
-980735346
-980735346
-980735346
-6412
-2301
7977
-980735346
-980735346
-980735346
7857
-980735346
-980735346
2671
-7581
5943
-980735346
-9663
-980735346
5037
-2851
-980735346
-1142
-5795
-9544
-980735346
4879
-3817
9603
-980735346
-5765
1235
-980735346
8623
-980735346
-3500
-980735346
1191
-980735346
-4708
9344
-8784
5883
-980735346
-980735346
3422
-2431
-980735346
4306
-980735346
-980735346
-980735346
-4969
-980735346
-3940
-980735346
-980735346
-980735346
-980735346
-1828
-454
-980735346
-980735346
-4140
-4168
-980735346
-980735346
6157
7558
-751
-6575
-980735346
-2737
-980735346
-980735346
6865
-980735346
9459
-7514
-980735346
-777404397
-980735346
-980735346
-2610
-980735346
-8640
2135
-1003
-95
-980735346
-980735346
-6727
-980735346
157
3088
-980735346
-980735346
-2757
-980735346
-980735346
4021
-7479
-980735346
-279
-7198
-980735346
-980735346
-2958
1428
-1516
-980735346
-980735346
-980735346
-980735346
-2312
-980735346
8713
-3569
7505
-980735346
5637
-980735346
6160
-980735346
-980735346
-980735346
-7943
-980735346
-980735346
-980735346
-526
7706
-980735346
-792
6873
-4835
3052
-980735346
-980735346
-980735346
-980735346
-1532
9906
4604
-980735346
-980735346
1494
-980735346
1327
2641
-980735346
-980735346
-980735346
-2106
-2456
-980735346
-980735346
-980735346
9790
-868
-980735346
-980735346
-980735346
-1360
-6897
-980735346
6650
-980735346
8390
-980735346
-980735346
-4637
8646
-980735346
-7066
-9930
-980735346
-980735346
-8405
-980735346
3423
-3200
-1104
-2084
-1104
7469
-1517
6827
767
4248
-980735346
5434
6960
776388263
-980735346
5177
-980735346
1971
-3553
-980735346
-980735346
8185
-980735346
-980735346
-4452
-980735346
-980735346
7923
-1630
3235
9568
-8275
-980735346
-980735346
8706
-980735346
-980735346
-980735346
-4512
-980735346
-980735346
-980735346
3087
-980735346
4436
6921
-5854
3414
-980735346
-980735346
-980735346
6961
-980735346
695
6673
-980735346
998
-980735346
3750
-980735346
-980735346
1692
-8510
-9947
-980735346
-980735346
1530
1
8554
1037
-980735346
-2001
-980735346
-980735346
-980735346
-980735346
-980735346
6949
-5392
-980735346
-2012
-7607
-980735346
-980735346
9575
-980735346
3008
-980735346
9731
-980735346
-6890
426
-7703
894
-1408
-8679
-9362
6762
-980735346
661
-980735346
-980735346
-980735346
-6127
657330717
-980735346
-980735346
-980735346
-2784
-980735346
-4202
1815
-9023
-980735346
-980735346
-980735346
-5240
7299
-2382
-980735346
-980735346
-980735346
5308
6610
-980735346
1294
5766
-6497
5081
-154
-980735346
-980735346
-7870
805
-980735346
-980735346
7284
-980735346
-7337
-219
-980735346
6795
-980735346
-980735346
-980735346
-641
6591
-9955
-2520
2196
-3767
8288
-9968
-980735346
6673
-8390
7820
-9740
8961
-980735346
-1619
-980735346
-980735346
-980735346
4296
6558
-980735346
-980735346
-7654
-980735346
5800
-980735346
5086
7109
-980735346
1059
-980735346
-6645
-9174
-980735346
5812
3317
2957
4706
-980735346
-980735346
4200
-980735346
-980735346
6839
-980735346
-980735346
-5443
3022
-980735346
-980735346
-980735346
-980735346
1525
-9450
-980735346
-980735346
-980735346
-980735346
9264
7664
-980735346
7909
1633
-980735346
9694
-980735346
3078
-980735346
-980735346
-980735346
-980735346
-980735346
6718
-980735346
-980735346
7367
-980735346
1069
-8895
4809
-980735346
-3532
-980735346
-980735346
-4627
-980735346
-7029
-5197
-980735346
-980735346
-980735346
-980735346
3201
-70
-980735346
-11645594
-980735346
-2349
-3511
-2801
-980735346
5424
-980735346
9209
3996
-980735346
8851
-980735346
2491
-980735346
-980735346
479
-3212
2522
-406222466
-6720
6987
-8462
9518
-980735346
-980735346
5516
-980735346
-980735346
-980735346
-980735346
-980735346
-8448
6310
-980735346
-6467
6129
-2557
8211
-8329
-980735346
-980735346
-980735346
-980735346
-980735346
-4008
609
7504
-980735346
-980735346
-980735346
-9517
-980735346
6955
-9650
-980735346
-980735346
-980735346
-980735346
-980735346
5420
-980735346
-980735346
-980735346
7620
-980735346
7506
4781
-980735346
-980735346
-980735346
-980735346
-980735346
-980735346
-523220275
5309
6889
7265
-980735346
2606
-980735346
-3251
-4448
-980735346
-3153
8516
5204
-980735346
2095
6149
8292
8787
-980735346
-3018
-980735346
-980735346
7768
-980735346
-4013
-7803
-980735346
-4140
-980735346
-980735346
-2956
8174
3117
-2258
-2655
496
-980735346
-608979567
2995
5631
6356
-7125
-6673
-980735346
-2071
-980735346
-9834
7186
-980735346
-980735346
-3958
-980735346
-1669
-980735346
-1085
-4353
-980735346
-980735346
-165
-980735346
-3793
9022
-8411
-1511
217
-980735346
-8940
5195
-980735346
-6468
-980735346
-980735346
7807
-7597
-980735346
-1012
-980735346
-8763
-980735346
-980735346
-133
-980735346
-980735346
-980735346
3229
-980735346
592
482268091
-980735346
-980735346
5217
-980735346
-3764
-980735346
-980735346
-980735346
-980735346
-4150
-9270
903
-980735346
-980735346
-6308
-980735346
-980735346
-882
5731
-4211
-840
659
-980735346
-980735346
-8635
-980735346
-2758
-980735346
-363
-980735346
-9607
8222
-5032
-980735346
3321
-1259
-980735346
-980735346
-9434
3951
-980735346
3383
8737
-980735346
-980735346
6511
-980735346
-980735346
-980735346
-980735346
-980735346
7309
4865
-980735346
1602
-1359
8799
-2572
-980735346
-980735346
5232
-980735346
-980735346
-980735346
-980735346
-4914
-980735346
311
-8452
-980735346
-980735346
-980735346
-980735346
-980735346
-4861
6088
-980735346
-980735346
-980735346
6828
-980735346
-980735346
-980735346
-988
9273
7552
-980735346
-980735346
-980735346
-980735346
-5391
-7411
-8049
-400
-7540
-980735346
-980735346
-9405
-980735346
-5312
-980735346
-980735346
-980735346
5828
3043
1335
-980735346
9866
4033
-980735346
3723
-2529
-6120
-980735346
-980735346
-980735346
3995
-202
-6503
-3756
-980735346
9290
5114
-980735346
4255
-980735346
-9336
8357
-980735346
6227
-980735346
3387
-3355
-980735346
-980735346
4482
-8920
-980735346
9550
-520
9012
744
-7977
3720
-5
-980735346
-980735346
-2036
-7597
-980735346
-980735346
-980735346
-980735346
-980735346
-980735346
9864
-980735346
-980735346
-980735346
-8655
5822
-980735346
-980735346
-9160
-1106
-980735346
-4261
-980735346
3433
-8135
7906
-5416
-980735346
-6003
-980735346
2068
8902
9250
-980735346
7855
794
-5102
-980735346
-980735346
-980735346
-243
-980735346
-980735346
-980735346
2443
-3677
-980735346
-980735346
-5235
-2043
7223
-1575
-7854
-980735346
-2269
8477
-980735346
-980735346
-6394
-6089
-6043
1466
4255
2553
-980735346
-9855
6686
-7212
-980735346
9998
-980735346
-143
-980735346
-2628
-980735346
5358
7662
9175
-980735346
-980735346
-980735346
-3896
-7584
-980735346
-980735346
-980735346
-980735346
-6691
-980735346
-1781
-980735346
-3184
-980735346
-9956
6485
887
-8339
1691
-980735346
-980735346
-980735346
-980735346
6803
-2538
-980735346
-3490
-980735346
-980735346
1284
-8614
-980735346
2121
-3343
-980735346
-980735346
-2141
5479
-980735346
4387
9723
-980735346
7628
-980735346
-980735346
-980735346
-980735346
-980735346
3168
274
-980735346
7341
5982
-980735346
-980735346
344750624
-980735346
9641
-3954
-980735346
6371
-980735346
-980735346
7569
-5581
-980735346
-980735346
-980735346
-980735346
-980735346
5426
8359
6884
-980735346
-980735346
-4401
-980735346
-980735346
7661
2238
-980735346
-980735346
-930499158
-9476
-980735346
-4876
-980735346
-980735346
-980735346
156
-980735346
-980735346
-413
-980735346
-8287
-8824
-980735346
-980735346
-980735346
1881
-980735346
-980735346
-980735346
-980735346
5740
-980735346
850
-980735346
-980735346
-980735346
6003
669139939
-980735346
9356
-980735346
-980735346
-5156
-9222
-8895
-980735346
-980735346
-980735346
-980735346
6552
-980735346
-980735346
-3582
-980735346
-6089
7525
-980735346
-980735346
-738
556
-980735346
5782
-411
-980735346
-980735346
-980735346
-6412
-980735346
-9850
-2347
-980735346
-980735346
1758
838
-9433
4462
-980735346
-980735346
-980735346
-8336
507
-7247
-980735346
-6259
-980735346
8422
-7564
-980735346
-980735346
-980735346
-980735346
-980735346
-7097
5624
-980735346
-980735346
-684366108
-7029
-980735346
-980735346
-980735346
-980735346
9935
-980735346
-980735346
-980735346
545370092
-217738010
4530
-980735346
-1705
-980735346
-980735346
-980735346
-980735346
6245
-5243
1654
-4429
-980735346
2367
4482
-2698
-980735346
-980735346
-4896
-817703013
7557
7161
-980735346
-5343
4542
-980735346
-4347
-980735346
-980735346
4850
3591
4697
-980735346
-917
4600
2511
-980735346
-980735346
9249
-980735346
-980735346
-980735346
-870294992
-6663
-980735346
-980735346
-980735346
-8203
-980735346
-9882
-980735346
-54
-980735346
-980735346
-4658
-8560
-980735346
9219
-980735346
-980735346
-3332
-980735346
-980735346
-3327
-5616
-6639
-980735346
997
-895
-980735346
-980735346
-1778
-980735346
-980735346
3464
-980735346
-980735346
-980735346
-980735346
-980735346
8067
-980735346
903
-712327033
2390
6207
-980735346
-931
-980735346
3163
1470
-4268
5482
5613
-7103
-4295
-980735346
-980735346
8316
7787
7677
-980735346
-980735346
```


:::
