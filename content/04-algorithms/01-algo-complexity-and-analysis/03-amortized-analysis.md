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
        std::cout << "n=" << n << "  doubling: " << copies(n, doubling) << " copies (" << copies(n, doubling) / n
                  << " per push)   +1000: " << copies(n, plus1000) << " copies\n";
    }
}
```

```output
n=1000  doubling: 1023 copies (1 per push)   +1000: 0 copies
n=10000  doubling: 16383 copies (1 per push)   +1000: 45000 copies
n=100000  doubling: 131071 copies (1 per push)   +1000: 4950000 copies
n=1000000  doubling: 1048575 copies (1 per push)   +1000: 499500000 copies
```

Doubling stays below 1 copy per push however large `n` gets. Growing by a **fixed amount** (+1000) is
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
15000
push -5057
push -8418
push 7559
push 9096
push 6627
push -7184
push -7711
push 8056
push 8528
push -2685
pop
pop
push 9187
push -2756
push -5637
push -5274
pop
pop
pop
pop
push 8717
pop
push 7948
pop
pop
pop
push 7423
push 293
push 4849
push -1860
min
pop
push 8822
push 6223
min
pop
push -7602
push 3701
push 1208
push 6022
push -7457
min
pop
min
push 1474
pop
pop
push -6934
min
push -7871
push 145
pop
min
min
push 2641
min
push 5128
push -6164
push -2850
min
push -1887
push 6269
push 4718
push -896
min
min
min
push 3608
min
pop
push -2439
push -4226
push -2355
push 9304
push -762
push 3728
pop
pop
push -5888
pop
pop
pop
pop
push 8326
push 3073
push 5778
pop
push -7794
min
push -6398
push -8278
push 8572
push -6676
min
pop
push -3186
pop
push -1735
min
pop
push -6221
min
min
push 5854
push -5278
push 1227
pop
push -4710
pop
push 7309
push 7798
min
min
push -7018
pop
push 2016
min
push -2700
pop
min
push -2692
pop
min
min
push -2156
min
pop
push 6961
push -9051
min
min
push -3655
pop
min
push 1453
min
push -2776
push 5403
push -3304
push 9997
min
push 1272
min
push -6071
min
min
min
push -4151
push 895
push 2970
push -7218
pop
push -5838
push 9359
min
min
push 9525
min
pop
push 7978
pop
push -6633
pop
min
push -3617
min
push -1748
push 6422
push 9216
push 7837
push -5705
push 1592
min
pop
min
pop
min
min
push -5025
pop
push 4422
min
pop
min
push -5362
push -6057
pop
push 6985
pop
push -6524
min
push -3732
push -6798
pop
pop
min
min
push 6565
pop
push -918
push 7474
min
pop
push 7144
min
min
push 8334
min
push 4664
push -6015
push 354
push -2115
push -3031
pop
min
min
push 1999
push -5503
min
push -6916
push 5966
push -2670
push 4140
min
push 3804
push 437
push 1991
push 8155
push -9408
push 6955
pop
pop
push -2511
min
push -1298
push -4051
push -5755
min
min
pop
min
push 7583
min
pop
pop
push -8115
min
push -7628
push -9449
pop
min
push -2713
push -6013
push 1113
min
push -1223
pop
push -2187
min
min
push -4065
push 223
pop
pop
push 4604
pop
push 1370
min
min
push -9396
pop
pop
push 5556
push 4649
push 4161
pop
pop
min
min
push -2949
min
push -5422
push 1388
min
min
push -1625
push -8185
push 2480
min
pop
push -2064
pop
push -3927
push 4608
push 1932
min
min
pop
push 143
push -4005
push 2505
push -861
pop
push 6539
min
push -7059
push 9228
push -9263
push -2372
push 7340
min
push 9548
push 686
pop
push -689
pop
pop
push 6809
pop
pop
min
push 7162
min
pop
min
push 9138
min
pop
min
pop
push -8629
push 1819
min
push 4791
pop
pop
pop
pop
push -9892
push -7703
pop
pop
pop
pop
push 5527
push -7561
min
push -3276
push 5084
push 2535
push -586
min
pop
pop
push -5170
push -25
pop
push 5807
push -1193
min
push -2867
pop
push 6925
push 5266
push -6117
min
pop
push -7187
min
push 5039
push 6600
min
push -1197
push -3096
push -7041
push 7172
push 1781
push 6670
push -6308
pop
push 5929
push -4788
push 6111
pop
push -5390
push 2324
push 856
push 1084
min
push -3586
pop
min
push 2196
push 2784
min
pop
push 4026
min
min
push -8309
min
push -5121
push -1293
push 341
push 2233
min
push -9050
min
pop
min
min
pop
pop
push 3463
push -5460
pop
push -8396
min
pop
push 3594
push -243
push -1475
push -2180
push 8262
pop
push -4703
push 6403
min
push -2791
push 906
min
push -5426
pop
push -4276
push -7016
push 2068
push 8665
push -9342
pop
push 3562
pop
push -1145
push -7967
push 8818
min
push 6495
pop
min
min
push -1859
push 4609
push 224
min
min
push -8944
push 5508
min
push -7604
push 7296
min
min
push -6427
push -5018
pop
pop
min
pop
pop
min
push 8071
min
push -5883
push -8769
pop
push -5807
pop
pop
push -6326
push -159
pop
pop
push -2674
min
push 7612
push 5095
push 366
pop
min
push -2308
pop
push 3494
pop
push -9287
push 3763
push -2535
pop
min
push -8883
pop
pop
push 2987
push -429
pop
pop
push -3433
push -3646
push -2744
push -336
push 6245
pop
min
push -8152
min
push 2892
push -9226
min
push -8302
pop
push 4733
min
min
pop
min
min
push -3922
pop
pop
push 217
pop
push 2251
min
push -6430
push -832
push 3768
min
push -3204
push 115
min
push -8386
pop
push 7744
min
push 1935
pop
push 3461
push 3263
push -8858
push -7969
push -7941
min
push -1077
push -8572
push 370
min
push 9515
min
pop
min
push -2337
push 5261
min
push -1774
min
min
push 6270
push -61
min
min
pop
push 470
push 9520
push -3535
push -4760
push -7879
pop
push 7845
push 3977
min
min
push -7245
push 3797
push 4646
push -5645
push -2302
pop
min
pop
push -369
push 8575
push -1676
pop
push -1893
push -2284
push 8949
push -7877
push -1941
pop
push -6706
pop
min
push 5557
min
push 4689
min
push -377
push -8349
push 9110
push -7539
push -4176
push -1483
min
pop
push 9534
pop
push -8773
push -5368
push -1647
push -3334
min
min
push 2183
push 230
push -8969
min
pop
push -6678
min
pop
push 7498
push -4637
push -1115
push -717
pop
push -8318
push 8563
min
push -9404
min
min
push -3539
push 3270
push -9808
push -4870
push -7035
push 1951
push -4674
push -8307
pop
pop
min
push 2151
pop
push 1401
push 7077
push -7802
push 6073
min
min
min
push -8575
min
push -8252
pop
pop
push -4749
pop
min
pop
pop
push 5497
push -2853
push 6970
push 1770
push -1905
min
min
push 8426
min
pop
pop
push 2774
pop
pop
pop
push 3764
push -1833
push 2040
push 4363
push -9886
pop
push -2292
push 5017
min
min
push -7801
push 4109
push 4482
pop
pop
push -5732
push 280
min
pop
push 6512
min
pop
min
push -7825
min
pop
min
push 6117
push -4590
pop
pop
push 1498
pop
push 611
min
push 4955
push 6456
min
push 9394
push 6580
push 2198
push -4034
push -885
pop
min
push -1339
push 7390
push 1789
min
push 7086
pop
min
push 7553
pop
push 2172
push 2089
pop
push -7334
push -4209
pop
min
push 6911
push 9197
min
min
pop
pop
push -466
pop
push 6799
push -8435
push -2554
pop
push -8218
push 1631
push 7140
push -2652
push -132
pop
push 5561
push -9538
min
push -5108
push -7914
pop
min
min
push -1342
min
push 8426
min
pop
pop
pop
pop
push -4591
min
push 7417
push -3917
push -8088
min
push 8052
pop
push 3539
push 9925
pop
pop
push -4278
pop
push -8412
min
pop
push 7642
push 4308
pop
push 4827
push -6551
push -8729
push -1373
pop
push 8146
pop
pop
min
min
push -2890
push 6627
push -1469
min
min
push -4784
pop
push 2737
push -2163
push 7575
push 7387
pop
min
push -2338
pop
push -3055
push 9180
push -4379
push -9119
push -4698
push -5353
pop
push -5465
pop
pop
pop
pop
push 9348
min
push 7494
min
push 2577
push -3259
push -8891
push -7134
min
pop
push -6728
push -3283
push 1026
push -9315
push -740
push 2059
min
min
pop
push -575
pop
push 3530
push 6994
min
push -8424
pop
push -7022
pop
push 4288
push -3380
push -8232
push 6083
push -3954
min
pop
min
pop
pop
push -2965
min
push -4568
push -7350
push 8391
min
pop
push 3148
min
min
pop
push -9176
push -67
push 7856
pop
push -2347
min
push 9467
min
min
pop
push 704
pop
min
push 8144
pop
push 4378
pop
push -2430
push 5139
pop
pop
pop
push -4935
pop
min
pop
pop
push -2260
push -3798
push -6665
push -6670
push -5054
min
min
pop
push -3572
push -6499
push 2725
push -9587
push 4304
pop
pop
pop
push -5354
push 3261
push -2061
min
push 8808
pop
pop
min
pop
pop
min
pop
pop
push -4053
pop
push 256
push -6794
min
push 3111
pop
pop
push 3879
push -9356
pop
push -4002
min
push -9652
push 6051
min
push -1768
pop
push -3453
pop
push 8827
push -3284
pop
pop
pop
min
pop
push 4972
push -3978
push -5990
pop
pop
pop
push 2512
push -9564
push 3780
pop
pop
pop
push -56
pop
min
pop
push 2843
push -4609
push -7743
min
pop
push 8417
pop
min
push 3542
push -355
min
pop
min
push -2449
push 2325
pop
min
pop
push -786
push -110
push 5889
push -7201
pop
push -66
min
push 8500
min
min
push 1309
pop
push -9624
push -7641
pop
push -6674
pop
min
push 4809
push -4998
push 3188
min
push 9934
min
push 7973
min
min
push -3018
pop
pop
push -6167
pop
push -2327
min
push 8258
push 5305
min
pop
push -4606
pop
min
push 508
push 8434
push -274
min
push 3723
min
pop
push 1808
pop
push 9977
push 828
min
push 5865
push -5266
push 3618
pop
push 1998
push 7220
pop
min
push 1205
push 8154
push -526
push 6178
push 6506
min
min
push -3331
pop
min
push 390
pop
push -7131
min
push 8163
min
pop
push -157
push -8480
push 5566
pop
pop
min
min
pop
pop
pop
pop
pop
pop
push 5003
pop
push -4060
min
push -6704
min
pop
push -5456
min
pop
push -103
push -8878
push 4112
pop
pop
min
push 7109
push -6106
min
push 3259
push -9537
pop
pop
min
pop
push 3514
pop
push 5472
push -5027
pop
push -9695
pop
push -7112
push -6024
push -9418
push 8644
push -3859
min
push -5256
pop
push 8267
pop
push -1676
min
push -8953
push -9518
min
pop
pop
push 239
pop
push 5936
pop
push 8840
pop
push -4546
push -6176
push -4626
pop
push 2639
min
push -1088
min
pop
push -8014
pop
pop
min
pop
min
pop
push -5049
pop
push 4043
min
push 2692
pop
pop
min
min
push -9945
push -1218
push 9223
min
min
min
push -5391
min
min
pop
push 7951
pop
min
push -7213
pop
push 2508
push -2332
push -8114
pop
push -3231
min
pop
push 2614
push -7127
pop
push -7948
push 8992
pop
push 7100
push 6586
pop
push -3699
push -504
push 8495
push 6948
min
push 6163
push -6523
push 5185
min
push 9569
push -808
pop
push -8900
push 8529
push 8585
push -831
push 4642
min
min
min
push -8760
push -4078
push -9099
push 8264
push 5016
push -7897
min
pop
min
pop
push 443
pop
pop
min
pop
push 4691
min
push -2296
min
push -8735
min
min
push 8115
min
min
push 6820
pop
pop
min
push -5256
push -9811
min
pop
push 9381
push -6546
push 2179
push -5933
push 2440
push -2187
min
min
min
push -3607
min
push -2773
push 2225
min
push 4655
min
min
push -9288
pop
push 1133
push -2337
push 1994
push -2737
pop
push 4790
pop
push -5105
push 3493
push -9168
push -283
push -4502
push -6421
push 5808
push 6824
push -3081
pop
min
push -3394
min
push -1431
min
min
push -517
push -4686
push -382
push -9475
push 6639
push -5408
push 7255
push 1799
push 3400
push 8721
push -4098
pop
push -4246
push -7403
min
min
pop
min
push -5510
pop
pop
min
pop
push -7848
pop
pop
min
min
pop
push -768
min
min
push -9494
push 5617
push -1276
push 8452
min
push -4643
pop
pop
min
push 4606
min
push 1688
pop
min
min
push 2497
pop
min
push -6472
min
push 6820
push 7607
push -2020
min
push -4024
push 220
push -9015
push -3608
push 9641
pop
push -2190
pop
push -6923
pop
push -5968
push 9198
pop
push -6002
push -5513
pop
push -2561
push 8770
push 2996
push -9394
min
push 3778
pop
pop
push -8298
min
push -2124
min
pop
min
pop
min
push 3126
min
push 6953
push 1580
push 3832
pop
push -6428
pop
push 4189
push -9318
push 3786
min
min
min
pop
min
min
min
push -1292
min
pop
pop
min
push -6707
push 7049
push -2246
min
push 7
push -4529
push 9473
min
min
min
push 9341
pop
push -5940
pop
min
min
pop
push -7122
pop
push 4881
pop
pop
pop
push 2019
push 7957
push 5658
push 174
push 933
push 6791
pop
min
push 1555
push -2184
push 665
push -668
min
push -8136
min
push -7812
pop
push -7968
pop
min
push -6421
pop
min
pop
min
push 1549
push -3365
pop
min
min
pop
pop
pop
min
push -5830
push -6614
push 8020
pop
push 8741
push -848
min
pop
push 4820
pop
push 1554
push 2801
pop
pop
pop
push 6369
push -169
push -38
min
push 2353
pop
push 816
push 9925
min
min
push 3973
min
min
push -1594
pop
push 7578
min
pop
min
pop
pop
pop
push 1721
push 1505
push -9660
pop
pop
push 2268
pop
pop
min
push -3833
min
push 4423
min
min
pop
pop
pop
push 1885
push -7540
min
pop
push -337
pop
min
min
min
push -4876
pop
min
push -3837
push -8029
pop
pop
push -8614
pop
push -9909
push 8118
push -24
push -6773
pop
pop
push 6313
min
pop
min
min
pop
push -3495
push -6019
push 6987
min
push -6720
push 7121
push 5319
pop
min
push -9591
pop
pop
push -2193
push -4449
push -6742
min
min
push -3720
push 2637
push -2790
min
pop
min
push -2192
push -8559
push 9234
min
push 4923
push 9744
push 6238
min
push 2772
pop
pop
push 3061
min
push -2025
push -4432
push -3888
push -475
push 1892
push 7489
min
push -7856
min
push 1509
pop
push 5303
push -2229
push -854
pop
push -4892
push -5745
push -1164
pop
min
pop
push -2130
push 1564
push 3276
push 9029
push 5596
pop
push 4833
pop
min
min
pop
push 2058
pop
push 6718
push -5977
pop
push -1140
pop
min
push 8601
push -9509
push -7181
pop
min
push -3830
pop
push 8415
min
min
min
push 199
push -545
push 3073
push 3217
min
push -5670
min
push 2012
pop
pop
push 3519
push 5157
push 3124
push -6799
push -6225
push 9952
pop
pop
push -8690
pop
push -69
push -8715
pop
pop
min
pop
push 6314
pop
push 4251
pop
pop
min
push -618
min
min
pop
pop
min
pop
push 438
push 1326
pop
push 2898
min
pop
push 7279
push 3892
push 1150
pop
pop
min
pop
push -8221
pop
push 6773
min
min
push -3798
push 8321
push 7904
push -2267
pop
push -8055
push 1378
push -3401
pop
push 5939
pop
push -2080
push 4582
push 1516
pop
push -5351
pop
push -6135
pop
min
push -4928
pop
push 3307
min
push -519
push 5945
push -8024
min
push -6377
pop
push -6298
push 4584
push 1893
push 8269
push -9646
push 5909
push 869
min
pop
push 6019
min
push 7795
push 1773
min
pop
pop
min
pop
push -1940
push -9094
push 2952
min
push -3914
min
pop
min
pop
push 169
pop
push -3953
pop
push -2456
push 8059
min
min
push -8109
push 8575
min
min
min
push -8344
min
push 6368
pop
min
pop
pop
push -2546
push 4522
pop
push -8692
min
push -2848
pop
push 6753
push -719
push -8188
pop
push 1097
push -9712
pop
min
min
push -310
push 8460
pop
pop
push 7783
push 5088
push 7520
min
min
min
min
pop
min
push 863
pop
push 8714
push 2079
push -5516
push 1252
pop
pop
min
push 4658
pop
push 8975
push 9030
min
push -2128
pop
push -6257
push -3354
pop
push -1694
pop
push -1758
pop
push 5012
push 8766
pop
pop
min
pop
min
pop
min
push 6486
pop
pop
min
push 6880
push 2843
pop
min
push 5568
min
push -8115
push -8453
push -9503
pop
min
push -6051
pop
push -7127
pop
min
pop
min
min
push 1186
min
pop
push -1624
push 2222
pop
pop
push 6023
push 9785
push 1656
pop
min
push -2056
push -3671
pop
push 9050
push -9314
push -7584
min
push 8161
min
min
pop
min
pop
push -1195
min
push 1218
min
push 5858
min
min
push -4027
pop
pop
pop
min
min
pop
push -2490
min
pop
push 789
pop
push -5710
pop
push -4439
min
pop
push 5348
push 1589
push 993
pop
push -9328
push 9944
push -5222
pop
push 2597
push 6384
min
push 8793
pop
min
min
push 8370
min
push -3472
min
pop
pop
push -774
min
push -5376
pop
push 1190
pop
pop
pop
push 8046
pop
push 1049
pop
min
min
pop
min
min
min
push -3271
push 4848
push 2978
pop
push -4465
pop
push 108
push 8739
pop
min
push -3767
pop
push -4143
push 1583
min
push 4033
pop
min
min
push -4258
push -1561
pop
min
pop
push -9343
push 3093
push 9755
push 6446
pop
push -8139
min
pop
push 8857
push -5522
push -1132
pop
min
pop
min
push 706
min
push 5935
push 1068
push 3574
min
push 961
min
min
push 5183
min
push 383
pop
min
push 786
push -9391
push -5326
pop
min
push 1853
push 7650
pop
min
push 9712
pop
push -1552
min
push -8964
min
push 8005
min
push -882
push 7355
min
push -9704
pop
push 1878
push -2524
push -7054
min
pop
push 7801
pop
pop
push 9859
push -5108
min
min
min
min
pop
push -2051
push 6349
push 1279
min
push -3051
push -9133
push -9495
push 3167
pop
push -2526
pop
push 2306
min
pop
push -1745
push 4214
push 1609
push 3946
pop
push 6338
push 8662
min
push -1242
min
push -167
push 863
push -1817
push 9996
pop
push 8980
push -3125
min
pop
push 4387
push -5420
min
push -9200
min
push -9692
push -81
push 1523
push -4471
push 3014
push 1126
pop
pop
push 999
min
push -2313
push -9497
push 6540
pop
pop
pop
pop
push 370
push -6385
push 5969
min
pop
push -2663
pop
push 7875
pop
push 1585
min
min
push -2951
min
min
push -7628
push -4193
push -1186
push -8585
push -8432
push 8239
min
push 672
pop
pop
pop
pop
pop
min
min
pop
push 428
pop
push -5045
push 2629
min
min
min
pop
push 6418
min
push 2352
min
min
pop
push -8898
min
push 8301
push 4497
pop
push 8930
push 5420
pop
pop
min
push 2413
push -7899
push 7244
push 555
push 7795
pop
min
min
push 5508
min
push 9316
push -2751
min
push 7326
push -3288
pop
min
push -4353
push 5083
push -8583
push 1854
min
min
push -4959
pop
push 1952
push 7124
pop
push -7117
push -481
min
pop
push 5674
pop
push 6952
push -5724
push 7062
pop
pop
pop
min
push 8225
push 8695
push 9352
push 7847
push 617
push -1304
min
push 6167
min
push 3865
min
push 2177
min
pop
push -8632
pop
push 3366
push 9904
min
push 2627
min
push -3722
min
min
pop
push -3344
push -7681
push 4598
push 7229
push -9162
push 8464
push 5144
pop
push 5519
push -7867
push 6097
push -9689
pop
pop
push -8671
min
push 818
min
min
push -2768
min
pop
push 6283
push -2935
pop
push -3452
pop
push -8206
pop
pop
min
push 3334
min
min
push 955
push -9803
push 7658
push -1404
push 2573
push -210
pop
pop
push -8324
push -1857
min
min
min
push -3381
push -3201
pop
push 5211
pop
pop
push 1198
push 8223
pop
pop
push -7784
push 8511
min
push -2802
min
push -3140
min
pop
push 4577
push -3342
push 4212
min
push -5511
min
push 9539
push -9535
min
pop
min
push -337
min
pop
push -3221
pop
push -3394
min
min
push -1560
pop
push 3912
push -8144
min
push -4753
min
push -2376
min
min
pop
pop
push -1545
push -2969
push -2437
push -8921
push -4889
pop
push 7882
pop
push -5121
pop
push 3152
push 1528
push -3104
min
min
pop
push 1401
push 6270
min
min
push -825
min
pop
pop
push -5423
push -2556
pop
push 9009
pop
min
push -5013
pop
push 916
push 5762
push 1929
push -228
min
pop
push 8073
push -4713
pop
push -8895
push 8980
push -5676
push 1562
push -4630
push -7050
push 5736
push -1439
push -2178
push 6257
push 7728
push 5329
push 8624
pop
pop
push -3522
push 8195
push -5835
min
pop
pop
push -6888
push -8242
push 8691
push -2488
push -4388
push -1344
min
push 6977
push 8671
min
push 8956
push -2020
pop
min
pop
push -1948
push 1052
min
push -4276
min
push 5131
pop
push 403
min
push 3340
push -1978
push 6757
pop
push 1282
min
push -2803
pop
pop
push -9907
min
push 6296
pop
push -7738
min
pop
push -8351
min
min
push 1442
pop
min
push 6260
push -73
min
pop
min
min
pop
push 6808
push 9450
pop
min
push -1743
min
min
push 9255
push -2246
min
pop
min
min
push 2937
min
pop
min
min
push -7146
push 1127
pop
min
push -14
push 6025
pop
min
min
push 3461
pop
push 990
pop
push 2906
min
pop
push -7118
min
push 4484
push 7634
min
push -8640
push -3968
push 900
min
push -2654
push 9996
min
min
push 436
min
pop
min
push -4685
push -9704
push -4255
push -1944
push -1782
pop
pop
min
pop
min
pop
push -1699
pop
push 850
push -307
push 2316
min
min
push 6322
push -9411
push -6099
pop
push 6793
min
pop
pop
push 656
push -9769
min
min
push 9252
min
pop
min
push 9319
pop
push -2079
push 7835
push 7963
min
pop
min
pop
push 1804
pop
push -4696
min
push -8417
min
push -5417
push -7980
push 7056
push 222
min
pop
min
min
push -3868
push 5556
push 515
min
push -1474
push 473
push 5484
push -3317
min
pop
pop
push -4763
min
push -5017
push 7553
push 8308
min
push -7495
push 1886
pop
push -551
min
push 4734
min
push 8562
push 9731
min
push -2026
min
min
push 9751
pop
push -6354
min
push -4220
min
pop
pop
min
push 1198
push 6377
min
push -3914
pop
push 7078
push -539
push 1099
pop
min
push -9899
min
pop
pop
push 8799
pop
min
pop
min
push -2720
pop
min
pop
min
min
pop
min
pop
min
push 2593
pop
push -7795
min
pop
pop
pop
min
push 1788
pop
min
min
push 6949
push 654
push 4999
pop
push -987
pop
min
pop
pop
push 7624
min
push -2645
push 1144
min
pop
push 8238
min
push 8924
pop
push -4330
push 6537
push 2268
push -1031
pop
pop
push 6780
min
push -8207
min
min
push -1751
push 5659
pop
push 4898
push -3777
push -4575
push -3637
push 6915
push -3522
min
pop
min
push -294
pop
min
min
pop
pop
push -3262
push 7620
push 1645
pop
pop
push 1618
push -8551
pop
pop
push -9038
min
push -6653
push -4958
push 5442
push -7289
min
min
push -5796
min
pop
push 2743
push -1745
pop
min
push -881
min
min
push 2587
push 4309
push -9579
push 9180
pop
push -7181
push -8583
push 8770
pop
push 596
push 8336
min
push -3259
push -3301
min
push -6592
push -5864
min
push 8745
pop
pop
pop
push -7787
pop
pop
min
push -2143
pop
push 5457
pop
push 6317
pop
push -2182
min
min
push 8549
min
min
pop
pop
push -6927
min
push -9970
push -8405
push -2805
min
push 8225
pop
min
push -4973
push 5690
min
push -6836
push 7337
push 6781
push 6705
min
min
min
push -9027
pop
min
pop
pop
pop
min
push -8223
pop
pop
push -9750
pop
push -3861
min
min
push -5998
pop
pop
pop
min
pop
push 7028
push -6919
push -2171
min
min
push 2045
push 132
min
push 9871
pop
push -3708
push -7543
push 9620
push 2627
push 3349
min
pop
push -7385
min
min
pop
push -5576
min
push -8204
push -387
push -5605
push -153
min
push 2526
push 4512
push 5509
min
min
min
min
push -1817
push 7623
push -2438
pop
push 771
push -2176
min
min
pop
push 278
push 1041
push 7605
push 5008
push 7397
push 7642
push 3353
min
pop
min
pop
pop
push -9554
pop
push -6123
min
push 4352
pop
push -684
min
push -1575
min
push -3145
pop
pop
pop
pop
push -7726
pop
pop
push -7905
pop
pop
push -7560
push -6302
pop
pop
pop
min
min
push -6721
push 2936
push -4324
push -6893
min
push 573
min
push -2587
push -3156
min
pop
push -9679
min
push -7068
push 9234
push -1381
push -5293
push -8125
push -7086
pop
push -7877
push -1208
min
push 1644
push -4223
push -1755
push -4553
pop
push -1864
min
push 2477
min
push -3646
min
min
min
push 5459
push -9753
push 2367
min
push -9037
push 5972
push 5071
pop
push 3260
push 5712
min
min
push -8011
push -7775
push 4546
push 1093
pop
push -2713
push -2927
pop
min
min
min
push 4151
pop
push -4409
pop
push -6675
push -1307
push 5103
min
push 4844
pop
push -805
pop
push -6078
pop
push -1569
push -9644
pop
min
min
pop
pop
push -2330
min
pop
push 1943
push 551
pop
min
push -4046
pop
push 5023
min
push -2891
min
push -5397
min
push 289
pop
min
push -4588
push 5866
push 5632
push 6125
pop
push -2910
push 5415
push 4961
push 544
push -4184
push -9248
pop
min
push -9995
push -1551
pop
push 7952
pop
push -2122
pop
push 3632
push -5509
min
push 525
min
push -2323
push -7372
pop
push 3399
push 8683
pop
min
min
push 3361
push 4273
min
push -9427
min
push -4260
min
push 7346
push -161
min
pop
pop
push -2013
push 7380
pop
min
min
min
push -7509
pop
push 2517
push -1623
pop
push 7165
push -7595
pop
push 5456
push 751
min
push 5576
push -4094
push 625
min
push 4111
push -3213
pop
push -5612
min
push 1785
push 6198
min
push -2707
pop
min
push 6707
push 3308
pop
pop
push 4880
min
pop
push 4326
push 5784
pop
pop
min
push -6162
min
min
min
pop
pop
pop
min
push -142
pop
push -7879
pop
min
min
pop
push -9509
pop
push 8371
push -7705
min
min
push -1844
push -2465
push -2255
push -6257
push -7101
min
push 988
push 1433
push 3676
pop
min
push -7250
push -1299
push -8286
pop
push 769
push 6115
push 9830
min
pop
push -4957
min
push -329
pop
push -7636
min
push 9209
push 4816
min
min
push -6943
min
push 4269
push -3685
min
push 4985
push -1529
pop
pop
push -8130
push -9230
push -471
push 4884
pop
min
push 195
min
min
push -7968
push 1104
min
pop
min
min
push 336
pop
push 9962
push -384
push 6834
push -4257
min
min
push -3522
push 6606
pop
min
pop
push 183
min
push -7705
pop
push -7815
push 6828
push 428
min
min
push 2178
pop
min
pop
push -8328
push 4933
push -872
push 8269
push 5265
pop
push -7755
min
pop
push 7032
push 2906
pop
pop
pop
push -5575
pop
pop
push 7427
pop
push -2147
push 3952
pop
push -2044
push 8085
push -1495
min
min
pop
push -2579
min
pop
push 5244
push -3386
pop
push -3655
min
push 6811
push -1877
push 6804
push -5134
min
pop
push 1193
pop
pop
push -9997
min
pop
push -1667
pop
min
min
push 413
min
push 1987
push 1563
push -696
push -2557
push 3453
min
min
pop
min
min
pop
push -4383
min
min
push 679
push 63
push 7665
pop
pop
push -4343
min
min
push 7779
pop
push 7949
min
min
push 5131
min
min
push 1155
push -7903
push 719
min
min
push 2125
push -7783
push -8279
push 5141
pop
push 5618
min
push 8897
push 1303
pop
push 1543
pop
push 9250
min
min
push 4618
push -2559
push 1873
pop
min
pop
min
pop
pop
push 8652
push -5708
push -6975
push -465
min
min
push -2715
min
pop
push 2016
min
min
push 2471
pop
push 3658
push -112
min
pop
min
push 6394
push -5306
pop
push 8386
min
push -9425
min
pop
min
min
push -8184
push -9233
min
min
pop
pop
push 5152
min
pop
push 4361
min
push 9730
pop
pop
push -2908
pop
push -6974
min
min
min
push -2233
pop
push -4251
push -4270
min
push 9186
pop
push 5150
pop
pop
push 3907
min
push -9944
push -7171
min
min
pop
push 483
push -2908
min
push -1968
min
push 3439
push 4286
push -4694
pop
push -5329
push 347
push -297
push 5719
min
min
pop
push -921
push -3514
push 6678
push -4456
push 1527
pop
min
push 1602
pop
push 2842
pop
push 8762
pop
push 5623
push 3161
min
pop
push -9872
min
push 1988
pop
push 702
pop
pop
push -4875
pop
push -4023
push -5545
min
min
push 591
min
push -1000
push -9351
push 7431
min
push 5627
push -1659
push 9960
pop
min
push 2704
push 7660
push 891
push 6221
push 2362
push -3671
push -5394
push -2530
push 4307
push -6491
min
pop
min
push -5132
push -3678
push 6281
min
push -6948
pop
pop
push -5861
min
push -8167
push -8722
push -4480
push -4691
push -3530
pop
pop
min
push 4236
push 3402
push -2377
push -9199
min
pop
push -4106
min
min
pop
pop
push -8901
min
pop
min
push 4384
min
pop
push 2973
pop
push -8424
min
pop
push -4265
pop
push -9850
pop
min
pop
min
min
push -3806
pop
pop
push 5714
min
min
pop
push 2340
push -3088
min
min
min
min
pop
push 8345
push 1036
push 7892
push -986
min
min
push -8479
push -7293
pop
min
pop
push -9857
push -5623
push -936
min
pop
push -1592
push 4709
pop
push 6182
min
push -7869
pop
push 2140
push 6643
min
min
push 8735
pop
pop
push 410
push 5491
min
push -5253
min
push 9723
min
pop
pop
push 2337
min
push 6593
push 5660
push -7320
min
min
push 5222
pop
min
push -465
push 9947
push -5524
pop
min
pop
min
push -4619
push -2689
push -2666
push -8004
push -107
min
min
pop
pop
min
push -6778
push 5389
min
pop
pop
push 5182
push 7367
min
min
push -6077
pop
push -4504
min
min
push -1224
pop
push 6301
min
pop
push -6876
push -6323
min
push 9080
push 821
push 7939
push -9061
push 5017
push -687
push 2106
pop
min
pop
push -3519
pop
min
pop
push 9818
push -397
min
push 9220
push -9678
push -7677
push 6628
pop
min
push -6384
pop
min
min
pop
pop
push -8387
min
push -809
push 8627
pop
pop
push 9316
pop
push 8779
push -4127
min
push -3101
min
push 6893
min
pop
push -9119
push 3908
push -1140
pop
push -9277
min
min
min
pop
pop
push 1975
pop
push 2126
push -5358
push -5031
push 9285
min
push 134
pop
pop
pop
push 7812
min
pop
push -5397
push -9812
push 1711
push -6967
min
pop
push 5609
min
push -8397
push 6485
push -8768
pop
push -7723
push 867
min
push -7417
push 109
push 4644
push -4931
push 4154
push -6522
pop
push -4562
pop
push -4870
min
min
push -8702
push -6643
pop
pop
push 3252
push -3136
push 4872
push 5305
push -2702
pop
push 3367
push -574
min
push -1277
pop
push -8759
push 4113
push -7221
push 7793
push -1378
min
push 6459
pop
push -6750
pop
push 4676
push 9310
min
push -5370
push 4330
push -9176
pop
pop
min
push -7546
push 552
push -2759
pop
pop
push 2016
push -926
push 4345
push -9883
push 7822
pop
min
pop
push -1459
pop
push 2471
push -2759
push -8614
min
push 28
min
push 8318
min
pop
min
pop
min
pop
push 6998
push 1055
push 1623
pop
pop
push -910
pop
push -9267
push 9588
push 7426
push -6104
min
pop
min
pop
push 6738
pop
pop
push -8957
min
push -3024
pop
min
pop
push -7176
min
pop
push -2339
min
push -1618
pop
pop
push -8006
push 3422
push 9934
pop
pop
min
min
push 1040
push -3905
push 2100
push 5964
push -5703
min
min
min
push 3802
push -4957
min
push -4830
push -8013
min
min
push -4330
min
push -3699
push 2276
pop
push -1100
push 3024
min
min
min
push -3911
push -9637
pop
push 520
push -8851
pop
push -9333
pop
pop
push -6779
push -2113
push 9201
min
min
push 8731
push 9724
push 5080
push -3027
push 3646
min
push -2521
push 3088
push 3840
push 9242
push -8757
pop
pop
push 5380
min
push -9554
push 2462
push 9628
pop
min
min
pop
push -6573
min
min
pop
min
min
push -3037
pop
push -7019
push -9843
push 6639
push 1398
pop
min
push 6731
pop
push -490
min
push 2698
push 992
pop
pop
push -7233
pop
pop
min
push 7432
pop
push -6267
push 3677
push 1824
push -9880
push -3522
pop
push 3300
push -4354
min
push 2286
min
push 2341
push 510
pop
pop
push 5477
min
pop
push -4283
pop
push 6441
push -4376
pop
min
push 7504
push 5839
pop
push -1031
push -3410
pop
pop
min
pop
push 4500
pop
push -5863
min
push 4695
pop
push -8054
pop
push -8913
pop
pop
pop
push -7700
push 7062
push -2471
push 4874
pop
min
push 1102
pop
push 2213
push -7636
push -6042
push -413
pop
push -7137
min
min
push -795
pop
push -8070
pop
push -7003
min
pop
push 9682
min
push 7786
push 4940
min
min
push -1129
pop
min
push 14
push -2658
push 4411
min
push 6706
push 5883
push 1696
push -4759
push 3305
push -4951
push -3953
push 6607
push -3517
pop
push 8713
min
push -958
push -6029
push 2349
pop
min
push -9938
min
push -5484
pop
pop
pop
push -4432
push -6867
min
pop
min
push 4312
push -6700
push -4354
pop
push -2753
pop
push -905
push -4005
pop
min
push 9214
pop
push 6505
push -6752
push -3472
push 8676
push 4265
push 40
pop
pop
min
push 1362
push 5726
min
min
push 60
push 8044
min
min
push 8761
min
push -1861
push -1623
push -7173
push -4024
push -166
min
push -2049
min
pop
push -2678
min
push -6457
push 6066
min
min
push -8799
push 2721
push 7481
push 239
push 6781
pop
pop
pop
pop
min
push 3314
min
min
push -8391
pop
push 8835
min
min
pop
push 2089
min
push -9709
push 5998
pop
min
push -5709
min
push -3297
push 2880
pop
pop
push 4471
pop
pop
push -7776
push -7412
push -324
push 7886
pop
push -6996
pop
push -203
push 2081
pop
pop
pop
pop
min
push 5203
push 4546
push 4264
min
push -3451
push 2409
push 8224
push -6411
pop
pop
push -3348
push 2771
min
push -4999
pop
push -5129
min
min
push 8377
push -7322
push 4560
pop
min
min
push -7934
push -6423
push 6584
pop
push 2303
push 5511
push -9113
push -2711
pop
min
pop
pop
push -510
min
push -1747
pop
push -8463
pop
min
pop
pop
push -8087
min
push -7903
pop
push -897
pop
push 8822
push -772
push 660
push -995
pop
pop
push 6920
push -2501
push 374
pop
pop
pop
push 3508
min
pop
pop
pop
push 4228
min
push -3316
push 7944
pop
min
pop
push -4251
push -3644
push -4299
pop
push -6577
push 7323
pop
push -3738
min
push 3920
push 8407
pop
pop
push 8662
push 2966
push -5385
min
min
min
push -7327
push -7507
pop
min
min
min
push 5047
push 239
pop
min
min
push 7887
pop
push -4899
min
pop
push -6643
pop
push 8051
push 783
min
push -7309
push 2937
min
min
push 5281
push 2293
min
push -2515
push -2120
push -6739
push 3746
pop
pop
push -605
push -8084
push -8957
min
push 9361
push 9222
min
pop
pop
min
push 7687
push 1328
push -3732
push 8779
min
pop
push 4211
min
min
pop
push 6414
push -6654
push -1671
pop
min
pop
pop
min
min
push 5131
push 8567
push -6403
pop
push -6286
push -5817
push -3149
push 955
push 921
min
push -8476
pop
push -8104
push -7510
push -8989
push 5753
pop
pop
push -2399
min
min
pop
push -12
pop
push -8124
pop
pop
push 9884
min
push -2742
push -9606
push -8183
min
min
push 6156
min
min
pop
pop
push 2567
pop
push -7855
push 7268
push 6121
push -6652
push 4163
min
pop
push 9632
push -34
push 3804
pop
push -9909
min
min
push 8906
push -6609
push 9770
pop
push 7793
push 8570
push 8547
min
pop
push 8096
pop
pop
push 5663
push 7478
push -514
min
push 498
pop
pop
min
push -4603
min
push 2491
min
pop
pop
min
min
pop
push -6691
push 6909
min
min
push 4690
push 8301
min
push 2146
push -1129
min
push -5997
push -9969
push 7950
pop
pop
push -7670
push -5616
min
pop
push -6009
min
push -5309
push -6044
push -4960
min
push -9968
push -1537
push -4039
min
pop
min
min
push -5761
min
push 2864
pop
min
pop
push -1755
pop
push 2189
min
push -9334
pop
push 35
min
push -6784
pop
min
pop
min
pop
push -6957
push -4107
push -7595
min
push 3147
push -1912
push -8274
min
push 4732
push 3005
push -2069
pop
push 1364
min
pop
pop
push 2617
push 3716
push -6158
push 661
push -3853
min
pop
push 2446
pop
push -6112
push 8573
push 4011
push -1526
push -2410
pop
min
push 4170
push -9800
push 2529
min
min
push -5953
pop
pop
push 2857
pop
push 6874
push 632
push 5339
push 9317
push -5448
push -1679
pop
min
push -9181
push 7571
min
push -3000
push -9339
push 3471
pop
pop
pop
push -2749
push -3355
push 8890
pop
pop
push 4199
push -6480
push 109
pop
pop
push 3553
pop
pop
pop
push 9365
pop
min
push 2632
push 6173
pop
push 6370
pop
push -8241
min
push -235
min
min
push -213
push 7613
push -7485
push -7831
push -3213
pop
push 7288
min
push -7807
push 639
pop
push -8564
push 646
push 3206
pop
push 4604
min
push 5326
push 4853
min
min
min
push 2868
min
push -50
min
pop
pop
pop
push 959
push 450
push 4569
pop
push 2182
push -2388
pop
push -3170
pop
push 5652
pop
min
min
push -9674
pop
min
pop
pop
pop
pop
push 4263
min
pop
min
push -8801
push -2853
push -9982
pop
push -5513
pop
push -3250
push 6113
pop
pop
push 182
push -9265
push 1418
min
push -5192
push -648
push 9298
push -6841
push 6875
push 4909
min
push 8387
push -9570
push -2483
push -3497
min
push 1213
push 123
push 6806
min
push -3050
push 2033
push 6651
push -1806
push 4620
push 1996
pop
min
pop
push -1409
pop
push 799
min
push -1546
pop
push -1883
min
push 7152
push 7550
pop
push 6329
push -8106
push -2443
push 5603
push 1261
push -1017
push 5905
push 7309
min
min
pop
pop
push 2321
push -2875
pop
push -7412
min
push 3041
push 1267
push 6102
min
push 7884
pop
min
pop
push -2654
pop
push -5098
push 8307
pop
push -7439
push 7721
push 2597
min
push -1147
min
push 7862
min
push -4181
push 1280
pop
push -7919
min
push -8564
pop
push 5998
push 9497
pop
push -9043
push 8533
push -8653
push 5116
min
pop
push -5200
push 9104
push 5948
push -9893
push -8132
pop
min
push 9152
min
pop
push -5543
push 6097
push 6784
push -5693
pop
min
push -7215
push 5065
min
push -6791
min
pop
pop
min
push -9457
push -2420
push -5938
push -4060
push 5648
push -3088
min
push -3248
push 9507
push 5408
push 1274
pop
push 948
min
push -3114
push -6157
pop
pop
pop
min
pop
pop
min
pop
pop
pop
push 3797
pop
push 3954
pop
push -2131
pop
push 2816
push -1440
push 9959
push -9446
push -6263
push 4709
push -6071
push -2163
pop
push -8317
min
push 5244
pop
min
min
push -2101
push 5389
push -6176
push 1974
push 9455
min
pop
min
min
min
push -2931
push 4584
pop
push -5729
push 9286
push 3399
push -6011
pop
push -2878
pop
push 4404
pop
min
pop
pop
min
pop
push 9859
push -1795
push -4260
pop
push -8889
push 552
pop
push 30
pop
push 6884
push 9198
pop
push -4888
push 4373
push 9927
push -3697
push -2998
pop
push -8
push 5567
min
push 1963
min
push -1787
push 7214
push -3222
push -1102
min
push 1782
min
min
pop
pop
push 1018
min
min
push 4192
push -1484
push -6426
min
pop
push -1855
min
min
min
pop
pop
push 8541
pop
push -8542
push 8557
push 7311
push 9193
min
push 6016
min
min
push -8494
min
push -6158
push 1679
min
pop
pop
pop
min
min
pop
pop
push -1018
push -7158
push -8579
push 2512
push -3883
pop
push -1182
push -4607
min
min
pop
push 8917
min
push -4296
push 2051
pop
push 8140
min
push 9012
push -8626
push -7178
push 419
min
push -8034
min
push -355
min
min
min
pop
push 3387
pop
pop
push -4244
push -4603
push -4090
push 2619
push 618
pop
push -7122
pop
pop
push -6898
min
pop
min
pop
push -1632
pop
push 758
push 3352
push -6793
push 3811
min
min
push -5234
pop
push -5905
push 1249
pop
min
push -8568
push 524
pop
push 307
min
push 7387
push 1668
min
pop
push -1030
push -7696
min
push -7225
pop
pop
push -8682
min
pop
pop
pop
push 8261
pop
push -1835
push -5454
min
push -9962
min
push -9652
pop
min
min
push -5112
push 7284
min
min
pop
min
min
push -2396
pop
push 5950
min
push 4292
min
pop
push 8439
pop
pop
push -9764
pop
min
pop
pop
pop
push 5665
pop
min
push -9099
pop
push -5965
push -7102
pop
push -1445
pop
pop
push 7663
min
pop
push 105
pop
pop
push -2879
min
push -5948
pop
pop
pop
min
pop
push -2183
push -2732
push 3150
push -8149
push 3714
push 8384
push -175
min
pop
pop
push 4887
push -630
push -6805
push 574
push 6610
min
min
min
push -4242
push 2098
pop
min
push -9796
pop
min
push -6320
min
min
push 789
min
push -9242
pop
min
push 7790
min
push -2800
min
push 2230
push 3405
pop
min
push -9163
push 7476
push 8371
pop
push 8211
min
min
min
push -9398
push -9197
min
push 2032
push -8076
push 7337
pop
push 1085
push -1652
push -5296
min
pop
min
min
push -2264
min
min
pop
push 6991
push 5541
pop
min
push 8314
pop
min
push -9194
pop
min
push 4397
push 3378
push 9378
push -3691
push -6973
min
pop
push 4512
min
min
min
push -9830
min
push 1944
push -8026
push -2230
push -6531
min
push -7542
pop
push -2457
push 4391
pop
push 4249
push 5570
min
min
push -4839
push 4678
push -6673
pop
push 8386
min
push -2122
pop
push -5796
push 3508
push 5483
push -5517
pop
push -3903
min
push -6880
min
min
pop
push -2702
pop
min
push 4606
pop
min
push 6206
push -5313
push 1322
min
push -7672
push 5613
push 5148
pop
min
pop
push -7663
pop
pop
push 7235
min
push 1275
push -3137
push -3686
pop
push -9869
min
min
pop
min
push -201
push -6427
push 2797
min
min
pop
push -9458
min
pop
pop
push -8845
push 5217
push -1248
min
min
push -582
push 1432
push -7622
min
min
push 3680
min
min
push -7010
min
push -9562
push 7411
min
pop
push -2739
push 647
pop
pop
pop
pop
min
pop
push 7349
min
min
min
push -2371
push 636
min
push -8024
push -5803
pop
min
push -38
pop
min
push 3547
push 4760
pop
min
push 1102
pop
pop
push 8579
push -7010
push 201
pop
push -7132
pop
pop
push -5899
min
pop
push 8501
push -2166
push -5132
pop
push 4983
min
push -1344
min
push -96
push -2548
push 8920
pop
pop
min
pop
pop
pop
pop
pop
push -2717
pop
pop
min
push -4747
push -1516
push -3276
push -1481
pop
min
push -1375
push 619
push 6555
min
pop
push -9908
pop
push 5458
push -3272
min
push -5552
push 6418
push -6156
push -3964
pop
pop
pop
pop
push -7745
pop
push 8806
min
min
push -6215
push 1346
push 8467
min
min
min
push -3536
push 8814
push 3645
push 2508
push 3917
min
push -5544
min
push -5345
pop
min
min
push 7520
min
push -3943
push -7477
push 462
pop
push -2823
push 7358
push -6922
pop
min
min
push 2121
push 9308
push 1143
push 2962
pop
pop
min
pop
push 7650
min
min
min
push -198
min
push 8628
push -2423
push 5380
push -7639
push 3988
push -1207
pop
min
min
min
push 6237
pop
push 6302
push -9152
pop
push 101
push 6037
push -7688
min
push 1407
push -922
pop
push -5624
push 8330
push 2015
push 1526
min
push 3504
push -9829
push -3245
min
push 840
push 8488
push 8860
pop
push 9422
pop
min
push -8822
pop
push 9074
pop
min
push 3647
pop
push 6539
push -970
pop
push 5875
push 5955
pop
pop
min
push -7538
min
pop
pop
push -7679
push -6708
push -2648
push 5661
push -5063
min
push -4626
pop
push 6297
min
push 5738
push -9801
push -1368
pop
pop
push 9971
push -6518
min
pop
push -4604
min
pop
pop
min
min
push -9689
push 7612
push -651
min
min
min
min
push 2733
push -4884
push -6284
push 6585
min
push 4772
push 289
push 6960
push -4052
push -842
min
push 5831
push -7279
push -4749
push -6576
push -8438
push -7506
min
min
pop
push -8878
min
push 6663
push 9000
pop
min
push 734
pop
push -6523
push -2288
push 8221
min
min
min
push 5489
min
push 6022
push -2926
pop
push -5606
pop
min
push -9680
push -4249
push -1343
push -6352
push 1020
min
pop
pop
push 9877
push 3806
min
pop
push -2706
push -8375
push -6500
push 2409
pop
push -8936
pop
push 8529
push -8105
push 4238
push 2481
min
pop
push 9072
min
pop
push -5073
push 6633
push 7489
pop
min
push -6963
push -1612
push -9047
pop
push 6369
push 796
push -136
min
min
push -7667
pop
pop
push -174
push 4464
push -233
push 1960
push -7078
pop
pop
push -2886
pop
min
push 8768
push 5887
pop
min
push 6959
push -8963
push 5981
push 541
push -3520
push -9363
pop
push -1816
min
push -8996
push 2483
pop
pop
pop
push 4801
pop
push -5192
push -5923
pop
push -4610
push -7131
push 3503
push -5286
push 9015
pop
push -7916
min
min
min
push -6554
pop
push 877
min
min
pop
min
min
push -5333
min
push 9063
pop
min
push -7337
push -4324
min
min
pop
push 7709
push -198
pop
push -971
min
push 7667
push -4828
push 1907
pop
push -1105
push -8055
push 15
push -6889
push 509
push 4039
push -3185
pop
push 5431
push 154
push -6239
pop
pop
pop
push 2583
min
pop
pop
push -1593
min
min
pop
push -2065
push -6270
pop
pop
pop
push 7777
min
min
push -9625
push 1848
pop
min
pop
push 4267
pop
min
push 1726
push -5208
pop
push -1523
min
min
push -9259
min
min
min
push 6857
push -6761
push -7558
pop
push 5192
min
push -950
min
min
pop
pop
push -3008
push 3934
push 2114
pop
min
min
push -9715
min
pop
pop
pop
push -3826
min
push 5490
min
push 8897
pop
push 8388
pop
pop
push 2117
min
min
min
pop
pop
min
min
pop
pop
push 1087
push 5773
min
min
push 7637
push -7980
push -7470
pop
push 2722
push -7734
pop
pop
push 5078
min
pop
pop
pop
min
push 7353
pop
min
push -8065
push -5494
min
pop
min
pop
min
pop
push 5172
push 3706
push 7063
min
push 6828
push -5657
min
min
push 1379
push 1938
push -166
min
push 7581
pop
push 6117
push 821
push 4961
pop
push 4060
push -308
push -5193
push -3991
min
min
push -2334
min
min
push 8953
min
push -7601
pop
push 9916
min
pop
pop
min
push 2237
push -7569
push -7952
min
push 2190
min
min
push -5787
push 6690
push 2277
min
min
min
min
push -5753
push 2280
min
pop
pop
push 3920
pop
pop
push -3369
push 4045
pop
min
push 8899
pop
push -7565
push -4891
pop
push -7379
push 7137
min
pop
push 6793
push -8409
push -5468
push -7309
min
pop
push 6852
push 2817
pop
push 6560
pop
push 8992
min
push -3871
min
pop
min
min
push -3439
pop
push -4669
min
pop
push -4621
push -6310
min
pop
pop
push 6017
min
min
push 5595
push -6002
push -7539
pop
push -8605
pop
push 5780
pop
pop
min
push -8567
push 6398
min
min
pop
push -7958
min
min
push -9493
pop
min
min
push 2949
push 4163
pop
pop
min
push -9562
push 9832
push -5821
push 9331
push -5609
push 3447
min
push 1799
min
pop
pop
push 3494
push -6346
min
push -6931
pop
push -6801
pop
pop
min
pop
pop
push 5299
min
push 5378
push 995
pop
min
push 3596
push 6310
push 3750
push 5827
push 5415
push 6165
min
push 1418
push 7883
push -4561
push -7905
push 1667
push -7039
pop
push -1100
min
push 39
push 4567
pop
min
push 7038
push 9624
push 7974
push 8023
pop
pop
min
pop
push -3922
push -5063
push 3661
push 5315
min
pop
min
push 7304
push 2292
push -7537
pop
pop
push -4724
push 2017
min
pop
min
push -7592
push -8145
push -1356
push -5940
push 283
push 5438
push 4536
pop
push 6749
min
push -7874
min
pop
pop
push 517
push -3576
push -9207
push 2088
pop
min
push -621
pop
pop
push 3305
pop
min
push -2631
push -9477
push 7871
push -7301
push 5629
pop
pop
min
min
push 9309
pop
push -4709
push 1913
pop
push -1190
push -9715
min
pop
min
pop
min
push -519
pop
pop
push -4425
min
min
push -6359
min
min
push -1625
push 7694
pop
push 612
pop
pop
pop
push 6344
pop
pop
min
push -4814
min
pop
pop
pop
pop
pop
push 4538
push 4315
push 5318
push -647
push -5085
push 9545
min
min
push 4248
push 4757
pop
min
push -9649
push -9844
pop
push -7442
min
push -3716
min
pop
min
min
pop
push -7199
pop
pop
push -5816
min
min
push -4192
push -2112
min
push 8247
push 4740
pop
push -5782
push 336
min
pop
push 7561
push 9740
push 156
pop
min
min
min
min
push 9300
pop
min
push 9598
push 1677
pop
push 5675
min
pop
min
push -5696
pop
pop
min
push -995
min
pop
pop
push -2113
push 1805
push 7555
min
min
push -7821
min
push -9499
pop
min
pop
min
min
pop
min
push -6620
min
min
pop
pop
push -2243
pop
push 3140
push -8475
push 1944
push -8466
pop
push -5216
min
push 5879
push 5616
min
push -4354
push 6874
push 9533
push 8076
pop
push 6917
min
push 2825
pop
min
pop
push 6655
pop
pop
push 6692
min
push -9773
pop
min
pop
push -1511
push -619
push 6094
min
push -1972
pop
push 6400
min
push -417
min
push -6401
min
push -5270
push 9673
push 1477
push 3574
min
min
min
push 2099
push -8155
push 1149
min
pop
push 3469
push 427
pop
push -9218
min
push -372
min
push 3274
push -9338
pop
push -718
min
pop
pop
pop
pop
min
push -4834
push -2095
push 8068
pop
push -4296
push -7131
push -7804
push -5396
push -109
push -9946
pop
min
push -8620
push 8025
pop
pop
min
push -849
pop
min
pop
push -5881
pop
push 5285
pop
push 7643
pop
pop
push -8595
push 1857
pop
push 8519
push 7007
push 3670
min
pop
pop
min
push -8924
push 6261
push 982
min
push 220
min
push 4956
push 6835
push 6900
push -6773
min
push -4497
min
pop
push -6965
push -6295
push -4012
push -35
pop
min
pop
min
push -5255
pop
pop
push -7015
push 9627
push 5952
min
push 3130
min
push -8182
push 386
pop
push 3727
pop
push -7473
min
pop
min
pop
min
pop
pop
min
push 3725
push 1490
min
pop
min
push -9996
push -8005
push -5669
min
push -179
pop
push -2146
push -6381
push -3660
push -6978
pop
pop
min
min
pop
push 9313
pop
min
min
push 7680
pop
min
push -9192
pop
push 4308
push 8100
push 8487
push 3784
push -6543
push 6578
pop
push 3017
pop
push -3459
push -2432
push -3691
min
push -6108
push -6996
push 1484
min
pop
min
min
push -9065
push 719
min
push -7270
push 2990
pop
pop
push 8607
push -2912
push 935
min
pop
push 3706
min
pop
push 8679
push -4312
min
push 8012
min
pop
min
min
pop
push -2014
push 214
push -8600
push 1110
push 7772
push 7276
push 7324
min
pop
pop
push 5907
push 3545
pop
pop
pop
push 5044
pop
push 2459
pop
min
push 9891
push 9366
push 641
min
push 9072
push 3807
push 1526
push 6039
push 1146
pop
push -2481
min
push 6364
min
min
push -9576
pop
push 9596
min
push 6253
push 1702
pop
push -8605
push -1051
push -4216
push -1267
min
push 9631
min
push -2204
push 696
push 8741
min
min
min
push 5830
push -4056
push -2035
push 8842
pop
push -5608
push 5477
push -5020
min
push -1667
min
push 5280
pop
pop
min
pop
push -9847
push 5930
push -4188
push -8025
pop
min
pop
pop
min
min
push -6610
push 1187
push -8020
pop
min
pop
pop
pop
push -7418
pop
push 5376
push 8319
push 4764
push 1726
pop
pop
min
push 4787
pop
push 1011
min
min
push -2944
push -4296
pop
min
push -7951
pop
push -5404
push -5736
push -1013
pop
pop
push 7038
push -8030
min
pop
min
push 4683
push -5765
min
push -1119
pop
push 7220
push 5966
push 9940
min
push 8150
pop
pop
min
pop
min
pop
min
push -6118
push 3611
min
min
min
push 7162
push -8101
push 8616
push 1209
pop
pop
push -169
pop
min
push 7241
pop
push -1155
min
push 5438
push -2450
pop
pop
push -9107
push 8727
min
push -3271
pop
push -9057
push 1051
min
push -2536
push -1130
min
push 460
pop
min
pop
push 5853
pop
push 2631
push -9314
push -9820
push -4609
push 4897
pop
min
push 5160
pop
pop
push -1138
push -731
push -7690
pop
push -4837
min
push -2630
push 6487
push -698
pop
pop
min
pop
push 4285
push -5615
push -2414
push -7683
push -5668
push -5035
min
min
push -4559
push -8635
min
push -330
push -164
min
push -9907
push -6929
min
pop
push 779
push 2877
push -2759
push 4010
pop
push -5070
min
push -6887
push 3830
pop
min
push 2249
pop
min
min
min
pop
push -9771
push 160
push -9989
push -8781
push -500
push 1790
min
push 1119
push -7008
push 8599
min
push 8416
push 3904
push 5583
pop
pop
min
push 9151
min
push 2366
push -6490
push 1511
min
min
pop
min
push 6971
push 8750
push 1848
pop
pop
min
push -6136
push 7849
min
pop
push 6364
push 1928
min
min
push 5942
pop
min
min
push -8642
push 9575
min
pop
push 9620
pop
push 6173
pop
pop
push -2467
push -9302
pop
pop
min
min
push 2781
push -1979
push 3757
push 1209
push -3296
min
push -7387
min
pop
pop
push -5581
min
push 6358
min
min
push 7374
pop
push -3931
min
min
pop
push -8426
pop
push -1398
pop
min
min
push 2306
push 9189
min
pop
pop
pop
pop
min
push 3748
pop
push -2238
min
pop
push -4781
push 8804
min
min
push -2989
push -1766
push -6507
push 387
pop
min
push -530
push -7536
pop
push 7529
push -8565
push 6321
pop
push -8426
push 994
push -4893
pop
push 3419
pop
min
min
min
push 4854
pop
pop
pop
push 3031
min
min
min
pop
pop
push 1016
push 3172
min
push -3846
pop
push -6409
pop
min
push 5938
pop
push -2752
push 8357
push 758
min
min
min
push 4982
pop
pop
pop
push 2921
pop
min
pop
pop
pop
push 6842
push 6347
pop
push -1779
push -8387
min
min
push 1840
min
min
min
push 9532
push 5398
min
push -6666
min
push 7580
min
push -6670
min
push 6542
push 9120
min
push -3813
push -4792
push -5921
pop
pop
pop
pop
min
push 918
min
pop
push -9073
push -4286
min
push 1152
push -9600
min
min
push -8143
push 3134
min
min
min
push 6863
min
push -7648
min
min
push 5826
min
min
pop
pop
push 836
min
push 6769
push -5653
push -1637
push -1633
push -5394
min
push -3135
push -2477
pop
push -6546
pop
push -5308
push 6495
push -8446
pop
push -5630
pop
push 4062
push 549
pop
min
min
push -6181
pop
pop
push 3018
min
push -6881
push 24
pop
push 2493
push 4034
push 3977
min
pop
push 9771
push -9234
min
push -8724
pop
min
min
pop
min
push -6905
push -7007
push -860
push 9486
pop
min
push 5665
pop
min
min
pop
pop
push -2772
push 3951
push 1370
push -9581
min
min
pop
push 7566
push 9910
min
pop
min
pop
pop
push 4969
pop
push -592
push 7564
min
pop
push 2205
push -5766
push -4542
pop
min
pop
pop
push -8717
push -6489
push 7281
pop
push 6999
pop
pop
push 5624
push -2014
min
push -8262
pop
pop
min
min
min
pop
min
pop
push 6152
push -7338
min
push 554
push 403
push -1501
push 7073
min
pop
push 537
min
pop
push -5597
pop
push 2836
min
push -8185
min
push -3861
pop
pop
push 995
push 3689
pop
min
pop
push 5120
min
push -5241
push -9171
push 9231
push 7331
min
min
min
push 3796
min
pop
push -5018
min
min
pop
push 9770
min
push -5085
min
push 276
pop
min
push 2143
push 804
pop
min
push -4026
push 7066
min
min
push -9560
push 8671
min
push 7885
pop
min
push -9306
min
pop
push -6463
pop
push 5872
min
min
min
min
push 5966
min
push 757
min
pop
push -1720
min
pop
pop
push 2503
pop
min
push -6763
pop
min
push -9385
push -86
push -7900
push -2635
min
push -2930
pop
push -9625
pop
push -1595
push -4339
push -4070
push 1636
push -2231
min
push 6534
push -4183
push 8685
push 2702
push -8824
push -4009
pop
push -1293
min
push 8152
min
push -3389
min
push -8032
push -7574
min
pop
min
push 611
pop
pop
push -41
push 1246
pop
pop
pop
pop
push 787
push -7686
push -3877
push 7203
pop
pop
min
push -7857
push -4233
push 4357
push 4553
min
min
push 3262
push 7492
pop
pop
push 8597
pop
push -4968
push 9015
min
pop
pop
min
push 4455
pop
pop
push 3868
push -2690
push -9873
push 6066
min
push -6633
pop
pop
push 1641
push 2313
min
min
push -7740
push -2816
min
push 2804
pop
push -5818
pop
push 3670
pop
push -8633
pop
push 8109
push 2044
push 4521
push 5288
pop
pop
pop
pop
pop
push 4593
push 2008
pop
push 2373
push 8055
push -2704
min
pop
pop
push -8518
push -2361
pop
push 6536
min
pop
min
pop
push -9495
min
pop
push 6404
push 2078
min
min
pop
push -5630
push 3115
min
push 1604
push 3233
push -6234
push 4585
min
push 4465
push -6622
pop
push -8448
push 5506
push 6908
push -230
pop
min
push -305
pop
push -2375
push -9007
pop
push 5388
min
min
push 9221
push 5191
pop
pop
push -7291
pop
push 6248
min
pop
min
push 5321
pop
push 3271
push 5156
push 6562
push 7504
push -5117
push -4065
push 9703
push -509
pop
push -8835
pop
min
push 7799
push -6916
pop
push 4359
push -6484
pop
push 1856
push -2743
push -5942
min
push -3759
push -3440
pop
pop
min
push -2763
push 9097
pop
push -1250
pop
min
min
pop
min
pop
push -7992
push 6773
push 1293
min
push -5417
min
min
pop
push 7871
push -4907
pop
push 2695
min
push 4225
min
push -698
push -2334
push -1027
pop
push -1922
push 2180
min
push -9157
pop
pop
min
min
pop
push -1440
pop
push 2905
push 1375
push -3936
min
push -6396
pop
push -4920
min
push 4534
min
push 4702
min
push 7105
pop
pop
push 1713
push 8243
push 8780
pop
min
push 340
push 665
pop
push 5191
pop
push -9325
push -5883
pop
pop
pop
push 4052
min
min
push 1261
pop
push -2893
push 6942
min
pop
pop
pop
push 9033
push 4924
min
min
pop
pop
push 8529
pop
min
min
push -756
push 7345
min
push -2037
pop
push 68
min
push 6597
push -7701
push 1428
push -336
pop
push 9318
push 3986
pop
pop
push -2159
push 8135
pop
min
pop
push -3099
pop
push 8199
pop
push 581
push -2462
min
push -3736
pop
push 4486
push -2225
push -9389
push -3018
push 3231
push 5678
push -5327
push 602
push -328
min
push 3087
pop
push 3491
min
pop
push 3659
min
push -8281
push 3108
pop
pop
push -9112
push 9921
push -8212
push -4428
push -4404
min
push 4858
push 9539
push 4983
push 8440
push -1277
push -6076
min
push -5000
push -4951
push -1938
push 8337
push -5881
push 7970
min
push 4315
push -4448
push -2920
push -8036
min
min
push 3854
push 201
push 6391
push 7480
pop
push 3651
push -1730
push 5395
min
push -5733
push -324
pop
push 8326
push 5109
push 3618
min
push 9183
pop
min
min
push 9822
push -8577
min
push -5160
pop
push -449
min
pop
min
push 8989
min
pop
min
pop
push -4746
pop
push 3742
min
pop
min
push -9388
pop
pop
push -2352
pop
push -3735
pop
push 722
push 7070
pop
min
min
push 3714
push 9480
min
push -4119
min
push -8492
push 1517
pop
pop
min
push 8986
pop
pop
push 6079
push -151
push 4495
pop
pop
push -6146
push 7329
push 8041
push -9956
push 1008
min
min
push -2692
pop
push -7745
push 5351
push -9795
push 9719
pop
push 7219
min
push 9454
min
push -2997
min
push 8795
push 4204
push -1148
push -1009
pop
push -4261
min
min
pop
push -9952
pop
pop
push -552
min
push 4427
pop
pop
push -267
push -6492
push -6664
push -3711
min
push -2938
min
min
pop
min
pop
min
push 3742
push 5379
push -9507
pop
push 4983
min
min
min
min
push 7808
push -7244
push -2580
push 7837
push 1006
push 2710
min
pop
min
push -1242
push 9899
push -5225
min
pop
push 436
pop
pop
pop
push 3836
push -2379
pop
push -8692
push -756
push -7908
push 3648
min
push 7994
pop
push 5770
min
pop
pop
push -3931
pop
push -7748
push -8671
pop
push -6244
push 6469
push -9266
push 0
pop
push 7983
min
push 2697
push -2659
push 4676
push -1762
pop
push 3454
push 403
pop
min
min
push -7232
push 729
push -1183
pop
push -4789
push -1217
push 9239
push 8258
push -8158
pop
min
pop
min
pop
pop
push -9192
push 9983
push 5923
push 1077
push -1773
push 8108
pop
pop
pop
push 6129
min
min
push 2
push -2423
pop
push -4149
pop
min
push -5844
push 5747
pop
push -3601
min
push -4417
push 6464
push 9297
push -8548
push 6616
pop
push 8704
push -1492
push 7237
pop
min
push -7205
push -2659
pop
min
push -1396
push -9228
push 2747
min
pop
push -617
min
min
push -8597
min
pop
push -8968
push 7569
min
pop
push 192
push 3633
pop
push -4783
min
pop
push 5402
pop
min
push -6007
push -6300
min
push 6631
push 2715
push 4333
min
min
min
push 6413
min
push -910
min
push 1781
min
min
push -3654
push -370
min
min
pop
pop
pop
push 7052
pop
push 1266
push 181
push -2212
push 9110
min
min
min
push 5986
min
push -7948
push 5809
pop
min
pop
push 7891
push 8711
push 1330
push -8762
pop
min
push -5870
min
pop
min
min
push 4819
min
pop
pop
min
min
pop
push -2093
push -1057
pop
pop
push 3921
pop
push 7454
pop
min
pop
min
pop
push 9350
min
min
push 6947
min
min
pop
pop
push -2460
min
pop
push -876
min
min
push -9231
push -8269
pop
min
push -6898
pop
min
pop
pop
push 9153
pop
min
push -3199
min
pop
push 3607
push -3817
min
min
pop
min
pop
min
min
push 2891
pop
pop
push -607
pop
push -6576
pop
pop
push 3062
push 3214
pop
push 1118
push 3043
push -5001
push -2807
pop
push 5611
push 8053
pop
push -7152
min
push 2537
pop
push 1223
min
push 3363
min
push 7665
pop
pop
pop
min
push 4317
push 4635
push 5420
push 8568
push 7184
pop
pop
min
push 3815
min
min
push 8629
min
pop
push 5248
push -2036
push 1170
min
push 8499
push -9717
push 7426
push 501
min
min
push -6406
push -7150
push 8122
push -258
push -7131
push -57
pop
push 9678
push -6036
push 5201
pop
min
push 1476
push -3811
push -337
push 8369
push -4870
min
pop
pop
push -4975
pop
push 2370
pop
push -8019
min
min
push 9346
push -5137
push 6370
min
pop
min
push 4123
push -1965
pop
min
push 49
push -956
push -396
push 4744
push 7536
push -7875
min
pop
push -8595
pop
pop
push -4447
push -7410
min
pop
push -480
push 6886
push -3207
pop
push -9992
min
min
push -1448
push 4565
push -2450
min
min
min
push 8005
push 6795
push 6649
push -8177
pop
push -5890
pop
push -7396
push 161
push -9849
min
push -2259
push 3026
min
push 9515
min
push 4210
pop
push -4384
push 6586
min
push 9265
pop
push 3408
push -8670
push -7182
push 8490
push 1424
push -5920
pop
pop
pop
pop
min
push 2402
push 3268
pop
push -2360
pop
push 8784
pop
push 2236
push -5130
push -2594
push 1262
push -5401
min
push -4763
push -12
push 4212
pop
push 3592
push 3994
min
pop
push 3992
push 2284
push -1561
pop
pop
push 9501
push 5830
push -9726
push -8633
push -3218
pop
pop
pop
push -9625
push -7566
min
push -5668
min
min
pop
min
push 7699
min
pop
min
pop
min
push 5253
pop
min
push 5171
push -1621
min
pop
min
push -9489
push 3597
push 2940
push -5498
push -1925
min
min
pop
push 3849
push -9969
min
pop
push 4346
push 5673
push -2879
push -4329
pop
pop
push 5246
pop
push 1638
pop
push -9874
pop
min
pop
push 6277
push -5347
min
push 3482
push -867
pop
min
push -2874
pop
min
push 9090
push -6537
min
pop
push -5389
min
push 5871
pop
pop
min
push -8057
push -844
pop
pop
min
pop
min
min
pop
min
push -1328
pop
min
pop
min
pop
min
push 7356
push 6217
pop
min
min
min
push -4624
push -8995
pop
min
pop
pop
min
pop
pop
push -9215
push 8049
min
push -3099
min
push 2208
min
push -3394
pop
push 4767
push -6045
push -3674
pop
push 3544
min
push 3654
push 4759
push -2730
pop
pop
push -9598
min
min
min
pop
pop
pop
pop
pop
min
push -3296
min
push -621
push 6469
pop
min
push 2588
pop
min
push 703
min
pop
min
pop
pop
push 6988
push -1499
min
push -52
push -4037
push 3093
push 1138
min
push 9060
min
push 4086
push -1562
min
min
pop
min
push 8497
pop
min
pop
push 4541
push -3423
push -9839
push -7644
min
push -2163
push -4358
push 8313
push -1744
push -4647
pop
pop
push 7453
min
pop
push -7181
push -8708
push -811
min
min
pop
pop
push 5219
push 2872
min
min
push -6730
pop
push 8000
push 9567
min
push -3005
push 6185
push -3651
pop
push -5485
pop
min
push 8171
min
push 1941
push -4975
push -7648
push -4163
push -5515
push 3831
pop
push -5408
pop
min
pop
pop
pop
min
push 6272
pop
pop
pop
min
pop
push 4400
push -9866
push 9017
push -8413
min
push -6150
min
pop
min
pop
min
min
pop
pop
push -2261
pop
pop
pop
pop
min
push 62
push -834
push 9325
push 5349
push -2782
min
pop
push 9052
min
min
min
push -9230
push -3221
push 1312
push -2984
pop
push -5082
push -1938
min
push -2683
pop
push -8411
push 6443
push -6161
pop
push -5467
pop
pop
min
pop
push -703
min
min
push 5853
pop
pop
push 9658
pop
pop
min
push -5700
push -2013
pop
pop
push -64
min
push 7081
push -5938
push 3298
push -9048
push 3893
pop
pop
min
push -8013
push -1562
push 9496
push -76
push -4445
min
pop
pop
push 6431
push 763
min
pop
pop
push -8191
push -9401
push -4659
push -1741
min
min
push -1844
pop
push -6881
push 8837
push -4018
push -354
push -3293
pop
push 673
pop
push 8728
push -2598
push -4055
pop
push 4641
min
min
pop
min
push 8419
pop
push 7456
min
push -4548
push 8298
push -9920
push 9633
push -9721
push -51
push 2777
push -4921
push 4306
min
pop
pop
push 8862
pop
pop
pop
min
pop
min
push -239
push 571
min
min
push 3553
min
min
push -1819
push -83
push 8074
push 5080
min
min
push -6104
push 5776
pop
push 5721
push -9308
min
pop
push 868
push 4821
min
pop
push -5816
pop
push -8163
min
push 529
min
min
min
push 4872
push 5534
push -5381
push -8334
pop
push -9978
min
min
min
push 7772
push 1170
pop
push -8357
push 7374
pop
push -4651
push 1832
min
push 7501
push -4024
pop
pop
min
min
pop
pop
push 3680
push 4474
pop
push -1274
push -2841
push -8324
push 5560
push -1568
push 5713
push 33
min
pop
pop
pop
push -4051
push -3188
push 2765
push -4571
push 6725
push 6291
pop
pop
push 522
push -8608
push 1869
push -470
push -3490
push -1788
push -8614
min
push -2594
push -2242
push 5261
push -7087
min
min
min
pop
push -8426
push -3213
min
pop
min
min
push 3294
push -4130
pop
push 1546
min
push -3914
min
min
push -2389
pop
pop
push 5048
min
push 6622
push -2659
pop
min
min
push 2514
pop
push 7045
pop
pop
push -1775
push 8048
min
pop
push 2340
push -1004
pop
push -6446
min
min
push 1270
push 2384
pop
pop
push -1128
min
push 2505
push 8337
pop
push -838
min
push 4843
min
push -1507
push -5246
push 2665
min
min
push 8655
push 2334
min
min
push 6438
min
pop
pop
min
min
push -200
push 963
push -367
min
pop
push -8893
pop
push 3828
pop
min
push 3162
min
push 2986
pop
pop
pop
min
push -1799
push -6147
push -6152
pop
push 44
push 120
pop
push -6753
min
push -7854
pop
push 968
push 4639
min
pop
pop
push -619
push 4898
push 9710
min
push 4488
push -4952
push -3257
min
pop
push 7964
min
push -3404
push -7409
min
push 5675
push -3869
pop
push 4288
pop
push -4539
push 7776
push 9050
push 1624
min
push -5662
push 849
push 9847
pop
min
push -7074
pop
push -3407
push 1490
min
push -3541
push -3296
push -9535
min
push 4017
push 193
push 9290
min
min
push -3539
pop
min
min
push -4191
pop
min
pop
min
pop
push -5678
push -2110
push 3608
push -3631
min
push 8956
push 2544
min
push 2674
push -524
min
pop
push 3466
pop
pop
pop
min
pop
push -3905
push -369
min
push 8914
min
min
push 4926
push 9853
min
push 5776
pop
pop
pop
min
push -4731
push 5529
pop
push 622
push -6602
push -5836
push 7424
push -7422
push 6311
push 3142
pop
min
pop
push 5276
min
push -8402
min
push 7773
min
pop
min
push -8812
push 9182
push 3984
pop
min
min
min
push 6368
push -1908
min
pop
push 9149
pop
pop
pop
pop
push 5184
min
min
push 9178
push 8711
push 1902
pop
min
min
push 3428
push 6029
push -155
min
min
min
pop
pop
push -9440
push 1761
push -6733
push -5885
pop
push -1491
pop
pop
push -4961
push 489
push -3405
push 2796
min
push -7434
push 7142
pop
min
push 829
push 1913
min
push 5059
push 1158
pop
push 5504
push 2939
min
push -716
push 9513
push 5250
min
pop
push -2780
min
push -4343
push 7976
min
push -394
min
push -7534
push -4431
pop
push -3051
pop
push -1299
min
push 5268
push 2347
pop
push -6256
pop
push 503
pop
push -3716
push 1345
min
min
pop
push -2278
push 1511
pop
pop
min
pop
min
push 787
pop
push 1283
push 3004
push 3540
push 6220
push -9908
min
push -3162
min
pop
push -1294
push -7623
push 581
push 9544
pop
pop
min
push -3286
pop
push 4101
min
pop
push 8427
push -9593
push -5122
pop
min
min
pop
pop
min
pop
pop
push -6481
min
push 7684
min
push 924
push 8912
push -377
min
pop
push 159
push 7211
push 7293
push -5952
pop
push -1524
push -9031
pop
push 5834
min
pop
min
min
push 4158
push 6648
push 2127
push -795
push 9767
push 7740
min
push 4541
pop
push -106
push -9292
push 7136
pop
push -8966
push -3383
push 1574
push -9167
push -5465
push 1396
min
push 4716
push -4665
push 7853
min
pop
push 3700
push 5602
pop
push 5063
pop
pop
pop
push 7270
push -8226
push -7592
pop
min
push 2475
pop
pop
min
min
min
pop
push 3694
pop
push 5370
min
min
push 8004
pop
min
push 4621
min
push -1990
push -9621
pop
push -212
push -1789
min
push 9262
min
pop
push 7508
push 8668
push 3969
pop
push 8579
min
push -7476
pop
pop
pop
push 2213
push 9175
min
min
min
push -8326
push 4449
min
push -2870
min
push 2060
pop
pop
pop
push -9657
pop
pop
push -3465
min
pop
pop
push 6959
push -1554
push 4860
push -1501
pop
min
push -7913
push 1116
push -2548
min
push -4916
push 1950
min
push -5581
push -4451
pop
push -6434
pop
push -669
push 8067
push -1205
push 4270
push 8880
pop
pop
min
push 930
push 9990
pop
min
pop
push -1386
pop
pop
push -8514
push -9775
push 6633
min
push -3206
push -8152
push -3415
push -6908
push -3310
pop
pop
pop
min
pop
pop
push 5404
push 718
push 6779
push 4709
min
push 3872
push -3322
pop
push -1797
pop
push -3467
push -6776
push 9140
pop
pop
push -3341
push -4051
min
push -8283
push -7477
push -6881
push -626
pop
push -8759
pop
push 2386
push -7346
push -188
push 1841
min
pop
pop
pop
push 5367
push 3799
min
push -1
push 2006
push 6379
pop
push 8323
min
min
push -8190
push -6210
push 3963
min
pop
min
pop
pop
push 7279
min
pop
min
push 8026
min
push 9042
pop
min
push -4985
min
push 8103
push -8774
push -6086
min
push -1342
push 6358
min
min
push 1038
min
push -8467
pop
pop
min
pop
push -1951
push 3862
pop
pop
push 8015
pop
min
pop
push 6850
push -6596
min
push 1415
push 3488
push 4148
push 7332
pop
min
min
push -8231
push -4513
push 6580
min
push -8714
pop
min
push -1838
pop
pop
pop
pop
push 5684
push -4854
push 5186
push 6242
push 7503
min
pop
min
push 8670
push 5151
push 3184
pop
push -2878
push 6053
pop
min
min
pop
pop
push -3069
pop
push -7732
push 1728
push 1531
pop
push -5034
push -4184
push -1460
pop
push 6779
pop
push 9010
push 3576
pop
pop
push 708
min
min
push -2339
min
push 6851
min
push -2569
push -5053
push 2479
min
push -5207
pop
pop
push 6727
push -109
pop
min
pop
min
push 3934
pop
push -363
push -1151
pop
push -2487
push -1714
push -9367
pop
push -6401
push -8193
push 8083
min
min
min
pop
pop
pop
pop
min
min
push -3393
push 9097
push -1870
min
pop
push 7510
push 7589
push -1130
push -4823
push 9717
min
push -8288
push 5960
push 3020
pop
pop
pop
push 63
pop
push 6472
push -1221
push 4861
pop
push 2347
pop
push -5893
pop
push 5863
min
min
min
pop
push -290
min
min
push 9244
pop
push -6354
push -2383
min
min
push -4681
push -4568
push 9215
push -7266
pop
push 7036
pop
push 9534
push 5217
min
push 430
pop
push 7147
pop
min
push 4147
push 6587
min
push -575
push -2809
push 9978
push -7570
push -6328
push 7206
pop
min
push -6468
push -8080
pop
pop
pop
pop
push 6348
push -8452
min
push -3707
push 9905
push 1894
push -8182
push -3546
pop
pop
min
push -9346
min
pop
push 4145
pop
push -7929
push 7821
push -2154
push 9041
pop
push -7944
pop
push 5539
push -4998
pop
pop
push -4340
pop
min
min
pop
push -7995
min
push -2512
push 6457
pop
min
pop
push -2142
push -6485
push -6595
pop
pop
push 8145
min
min
push 3222
min
pop
pop
push -8012
push -8235
push 6276
push 2586
push -3909
push -29
min
min
pop
push -6539
min
pop
pop
push -8575
push -5433
pop
push -8106
push -2899
pop
pop
push 3758
push -4660
push 3503
push 2511
pop
push -1816
push 3637
pop
push -4275
push -4553
push 1581
min
min
pop
push 1802
min
push 3251
push 5259
min
min
push 5230
pop
min
push -7765
push 8846
min
pop
pop
min
pop
push -8397
push 3997
push 7548
push -2620
min
pop
push -2216
pop
push -4713
push 5417
push 2236
push -3622
min
min
min
push 8324
push 8103
push 1124
push -2201
min
min
push 9666
pop
min
push 8838
pop
pop
min
pop
pop
min
min
push -1662
push 7805
min
min
push 1944
min
pop
push 4880
push -8303
push -6637
push -203
push 6660
min
push -4564
pop
min
pop
push 3722
push 7673
push -4815
pop
push 6188
pop
push -3666
push 526
min
pop
push -4333
min
min
push 1946
push -8454
pop
push 3110
min
push -8430
push -3503
min
push 3828
min
push 8190
push -5513
push 9702
min
push -9164
pop
pop
push -2634
pop
push 2923
min
pop
min
pop
push -1636
push -3762
min
push 2277
push 316
pop
push 8998
pop
push -9726
push 1364
pop
push -8208
push 939
push 3830
pop
push 4387
pop
push -3615
pop
min
push 8724
push 4113
pop
min
pop
push -7504
min
pop
push 9558
push 9871
push -2380
pop
min
pop
push 2761
push 6417
min
push -8697
push 498
pop
push -9775
pop
min
min
push 2240
min
min
min
min
min
push -8163
push -5395
push 4849
push 455
min
min
min
push 6673
push -9490
pop
pop
push 5950
min
min
push 8909
push -3041
push 412
pop
pop
push -8885
push 90
push -2336
min
pop
push 7465
pop
min
push -4698
push -137
push 4080
pop
pop
min
push 3147
push 9175
push 3774
push 6852
pop
push -4528
min
push -7336
push 620
pop
pop
push -6147
pop
min
min
pop
pop
push -1050
push -6990
pop
push 6935
min
min
pop
pop
push -6275
push 9746
push 7136
pop
pop
min
pop
pop
pop
pop
min
push -5861
push 4502
pop
pop
push 6914
push -9836
min
push -4011
min
push -647
min
push -6650
pop
push 1183
push 4017
min
push -442
pop
pop
pop
push 383
push -3761
min
push -9511
push -8051
push -399
push -308
min
push -4474
push 2431
push -7963
pop
push -3048
push 9657
push 5841
push 5688
pop
push 7536
push -3358
min
pop
min
push -127
push -3627
min
push -1374
pop
min
pop
push -8003
push 8888
push -5002
push -4777
pop
push -3858
push 6752
pop
push 3722
push -4111
min
pop
min
push 8954
pop
min
pop
min
push 9559
min
min
min
pop
push 4534
push -4905
min
min
min
pop
push -4003
push -905
min
push -2512
push -6735
min
pop
min
pop
push 1865
min
min
push -5208
min
min
push 4031
min
push -5889
min
pop
push -9822
min
push 5574
min
push 5257
min
push 8228
push -1203
push -7155
min
min
min
pop
pop
push 9181
push 4445
push -5752
min
push -5053
min
pop
push 8802
min
push 2068
min
push -3267
push -863
pop
min
pop
push -8819
push 3969
push 7010
push -5402
push 5233
pop
push -3394
push 2970
push -5011
pop
pop
min
push -7894
pop
push -8990
min
push -9361
push 5058
push 1396
pop
pop
pop
min
push 451
push 6621
min
push -8563
push 619
min
push -8005
pop
push -5805
push 427
push -80
pop
push -5230
push -2538
push -7534
pop
push 501
push -2425
min
min
pop
pop
push 1382
push 5007
pop
push 3965
push 1133
min
push 7676
min
pop
min
pop
pop
push 2845
min
min
min
push -4897
push 458
push -8339
push 1634
push -7810
push 5247
min
push 3223
push 7786
push -2707
min
push -7781
pop
push 4737
min
push -6294
min
min
push -9660
push 6211
push 8218
pop
pop
push 2870
push -97
pop
min
pop
pop
min
push -8525
push -8307
pop
pop
min
push 747
pop
min
pop
min
push -4577
push 8230
pop
push -7640
push -7653
pop
push 4226
pop
push 761
push -9357
pop
push 7819
pop
push -1723
push -7981
push -1408
push 3683
push 4066
push -164
push 7057
push 7783
push -1968
push 3567
push 1904
push 7843
pop
push 9511
push 5572
push 3082
pop
push 9046
pop
push 186
push -667
push 846
push -7838
push 746
push -6179
push -816
push -7071
min
min
push 4195
pop
push -5758
push -3748
push 9493
min
pop
pop
min
push -8409
push -9427
push -4918
push 7120
pop
push 2556
pop
push -7388
pop
push -2720
push -4872
push -9856
push 2038
pop
push 2544
pop
pop
push 8432
push 1002
pop
push 7224
min
min
push 6807
push -5407
pop
push -2595
push 7153
push -9728
min
pop
min
push -8332
push -5875
push -7176
min
push 8819
push -6225
push 7088
min
min
push -5382
push 8752
push -4413
push 828
push -5437
push -7186
min
min
pop
pop
pop
pop
push -4940
min
min
push 3096
push 6551
push 4502
push 5235
pop
push 5459
push 8002
pop
pop
push -4370
min
push 4711
push -3757
push 5861
push 6856
min
push 1348
push -1147
push 9034
push -8749
pop
min
pop
push 3148
min
min
pop
min
push 3416
push 3736
push 1918
push 2311
push 159
pop
push 2659
pop
pop
min
min
push -919
pop
min
push 3463
pop
push -9271
push -2788
push -9801
push -5218
push -8371
min
pop
min
push -3577
pop
push -3511
push -9610
min
push -2580
push 2894
push -7841
min
min
push -3593
min
pop
push 2765
pop
min
push 2356
push 3238
pop
min
push -5818
push -8013
pop
min
push -805
push -9635
min
push 4714
push 1472
push 7128
min
push -2739
push 7070
pop
push -46
min
push -3151
push -1962
push 7074
min
min
push -4794
push 204
push -1835
push 9691
min
min
pop
push -2235
pop
pop
pop
push -63
push -3714
push 678
push 5409
push -2373
pop
min
push -1027
min
push -2609
push -6062
min
pop
min
push -1486
push -9579
push 8652
min
pop
min
pop
pop
push 1854
pop
pop
push -3851
push 3724
push -7105
min
push 5262
push 6604
push 1301
min
push -5588
push 4069
min
min
pop
min
push -4389
pop
min
push -7259
push 4344
push -4859
push 8136
pop
min
push -2808
push -7982
pop
push 2200
push -6224
push 616
push 6350
push -7153
push 146
pop
push 1320
min
pop
push 4932
push -9136
push -3970
push -3226
pop
pop
push -4012
min
pop
push 5776
min
min
push 9139
min
push -43
pop
push 4518
pop
min
min
push -5045
push 2413
min
pop
pop
pop
pop
pop
push -3037
min
push 1099
min
push -331
push -926
push 6277
push -1653
push -3437
push 4671
pop
min
push -5781
min
min
min
push -4469
push -4127
push 6278
pop
pop
pop
min
push 1972
pop
push 1746
min
push 7459
push -42
push -5767
push -8369
min
push -5150
push 1443
push 6306
min
min
min
pop
min
push -1289
pop
pop
pop
push 7359
min
push 6272
min
push -7694
pop
pop
push 6296
push -1882
push 4638
pop
push 2039
push 1293
push -206
pop
push 2027
push 976
push 2
push -1238
push 7095
push -1322
min
min
min
push 3632
push 7852
pop
pop
pop
pop
push -1638
push -994
min
push 4220
min
push 1931
pop
min
min
push -861
min
min
min
push 9319
push 2606
push 5378
push 1323
min
min
pop
push -176
pop
push -8169
min
push -723
push 700
push 6717
push -6487
push 2111
push -9566
min
push 4665
push -1766
min
min
push 7663
push 2969
pop
min
pop
min
push 1510
min
pop
push 8489
push -5009
min
min
push 4380
min
pop
pop
min
min
push 4275
push 6261
pop
min
push -9238
pop
min
pop
min
push 4047
min
push 7337
push -4783
min
min
min
pop
pop
push -456
min
push -4583
pop
push 6709
pop
push 7456
pop
push -4320
push -7020
push 3979
min
pop
pop
pop
push -8636
pop
min
push -6568
push 4039
pop
pop
min
min
push -8999
min
pop
push -702
min
push 6999
push 3267
pop
push 8815
min
pop
push -8222
push 9622
pop
push 3237
push 9258
push 5563
pop
push -1854
min
push 7775
push -1066
push -5607
pop
min
push 3182
push -1522
pop
min
push -1245
pop
push -1052
push -7442
min
pop
push 8702
min
push -9827
pop
pop
min
push 5330
push -9478
push 1590
pop
push 6535
push -6264
min
min
pop
pop
push -449
push -4476
push -3083
push -6666
push 4537
push 7419
pop
push 2183
push 4092
pop
push 9901
push -7955
min
push 2545
min
push 2687
push -4516
push -347
min
push -5236
pop
pop
push -4039
min
push -5960
push 2597
push -162
push -5526
pop
push -2704
min
push 8302
pop
min
push 8758
pop
push 1051
push -1438
min
pop
pop
pop
push -2317
pop
push 9794
min
pop
min
pop
push -9620
min
pop
push -2691
min
push -7673
pop
push 8997
min
push 9369
push -2630
push -1920
min
push 1268
push 8432
pop
push 1690
push 8739
pop
pop
push 9629
pop
pop
pop
push 109
min
min
push -9465
push -6285
push 9658
min
pop
push -6137
push -4868
push -124
pop
min
push 567
push -8063
push 8982
min
push 1397
min
push -3900
push -1425
push -276
push -2559
pop
push -9679
min
push -852
push 6412
push -4619
pop
min
push 7827
min
pop
push 7938
push -1436
push -3011
min
push -9508
push 8088
push -5636
min
push -2626
pop
push -5347
push 6936
push -9319
push 1928
push -8791
pop
push 9566
push -1874
min
min
pop
min
push 394
min
push 3496
min
push 2484
push -1738
push 2681
pop
push -1223
pop
pop
pop
push 497
pop
pop
push -4930
push 1830
push -3039
push 2157
push -3486
pop
pop
min
pop
pop
min
push -6573
push -6490
pop
push -8851
min
push -3466
push -9303
min
push -256
min
min
push 6431
min
min
pop
min
min
pop
push 8848
min
push -7886
push -9645
push -6250
min
min
push -933
min
push 2824
pop
push -4485
min
push 7711
push -649
push -2847
push -9303
push -4276
push 3389
push 2177
pop
pop
push 3249
pop
push 2143
push -7856
push 8734
min
push -7627
push -5619
push -9869
push 2125
pop
min
push -9185
pop
push -1010
pop
push -9224
pop
push -2734
pop
pop
min
push -5166
push -2544
push -2620
pop
push 7893
pop
pop
push -2955
pop
pop
push 6764
push 4329
push 6107
pop
min
push -5210
push -288
push -8055
min
push 7542
min
min
push 6751
push -3271
min
push 9285
pop
push -3681
push -8037
min
push 3837
push -2321
push -8145
push -6916
push -9902
push 7984
pop
push -5651
pop
pop
push -5896
push 2627
push -8971
min
min
pop
push 7911
push 5545
push -2912
push -5379
min
push -5595
min
push -5124
push -8534
push -8150
min
push -5116
pop
push 4903
push 9215
pop
pop
push -1126
pop
push -183
pop
push 9167
min
push -1898
push 7826
push -4021
pop
pop
push 1170
pop
min
push -3984
min
push -1885
push -5801
pop
push 1734
min
pop
push 6710
push 1724
push -555
min
min
push 6838
pop
push -7099
min
push 7795
pop
push 9127
pop
push 4878
push -3756
push -9247
pop
push 8983
pop
pop
push 2006
min
push -9773
min
min
push 1839
pop
min
push -7744
push -4006
pop
push -4993
min
min
push 3236
min
push -6638
push -7610
min
push -2418
min
min
push 6359
push 608
pop
min
push -4749
push -5897
min
min
min
pop
push -5041
pop
push 815
min
pop
min
min
min
push 4492
min
push 996
pop
pop
push -9970
pop
min
pop
min
min
pop
pop
push 6701
min
min
min
push -6998
pop
push 7923
pop
push 9311
push -5091
push 4038
push -8813
push 148
push -3471
push 5674
pop
min
push -5311
min
push 3081
min
push 1992
pop
min
push 1359
push -4296
pop
push 8127
pop
min
push 5122
pop
push 255
pop
pop
push -7351
min
min
pop
pop
pop
push 1166
min
pop
min
min
pop
pop
pop
min
pop
min
pop
min
push 5054
min
pop
pop
min
min
push 2591
push 7568
push 8949
pop
push 8269
pop
push -9137
min
min
push 9960
push -6684
push -8404
pop
push 1351
pop
pop
min
min
pop
push 9970
push 9862
min
pop
push 3949
pop
min
push 6505
push -90
push -1214
min
pop
pop
min
min
pop
push -2968
pop
push -8036
min
push 2072
pop
push -4298
min
push 8909
push 6273
push 2894
push 4154
min
pop
pop
push 9238
push -298
pop
min
push 5196
pop
push -789
push 5974
min
push 54
pop
push -5882
push -9370
push -3615
min
pop
min
min
pop
push -7061
push 1487
push 4683
pop
min
push 1909
push -7538
min
push 831
push -7622
push 7747
push 7638
pop
push -6897
push 8521
pop
push -8841
push 3658
push -2732
push 2240
push 2808
push -5343
pop
pop
push -6537
push 6970
min
min
pop
push 4613
pop
min
push -7768
min
push -1045
push 6421
min
min
min
push -6345
push -1913
pop
push 9273
pop
min
pop
pop
pop
min
push 1265
pop
min
push -4874
min
min
min
push 1230
push -2465
pop
push 5300
push 2681
push -8015
push 3711
pop
push -8517
push -4929
push -2120
push 3976
push -8150
push -8964
push 5151
min
push 1310
min
min
push 7365
push 7865
push -5597
push 2410
pop
push 4182
push 9452
pop
push -1568
push 2950
min
push 9211
pop
push 1132
pop
pop
push -7015
pop
min
push -2148
pop
pop
push 7238
push -2245
min
push 4204
push 8312
push 5970
min
pop
push -8195
push 4697
push 1240
pop
min
push 5798
push 1200
push -4009
min
push 8027
min
min
pop
push 1098
push -4131
pop
push 7247
push -8873
push 4632
push 2271
push 101
push -1931
push -5813
pop
push 5063
push 4116
pop
push 239
min
push -7268
push -6232
pop
push -4104
push -2854
pop
min
push 4904
push 3922
push 5407
pop
push 601
push -8980
pop
push 4063
push -4187
min
min
pop
push -4000
pop
push -8141
min
push 6472
push -6586
pop
push 5698
push 6385
pop
push 1627
push -565
pop
push -8929
pop
push 1541
pop
pop
push 8555
pop
pop
push 3286
push 7497
push 9291
push 7077
push -7947
pop
push -5613
min
push -6069
push 9029
push -2683
min
pop
push 1000
push 3699
pop
pop
push 85
push -8499
push 4448
push 8361
pop
min
push 6196
push 4972
push 4295
push -5840
push 7590
push 7904
min
min
pop
pop
min
min
pop
min
pop
push 2086
push -9596
min
push -8409
min
pop
push -982
push -3348
push -2700
push 6272
push -4398
pop
min
push -7927
push 1690
pop
push 5348
min
push -6252
min
push 8511
push 9121
min
min
min
push 4176
pop
min
push 4159
push 5447
min
push 3184
push 325
pop
min
push 6022
pop
pop
push 8256
push 6317
push -3787
min
pop
min
push -4664
push -5444
pop
min
pop
push -5714
pop
push -5232
push -9898
min
min
min
min
min
min
push 1361
push -6568
pop
push -1097
push 5578
push 3015
min
push 2594
pop
min
push -6061
pop
push 102
push -8294
min
push -8150
pop
push 610
min
min
push -6390
pop
pop
min
push -4078
min
push 9253
pop
push 2706
min
push 7459
push 1809
push 4932
pop
push 6307
push 2689
push -7070
push 4026
push -1196
min
push -4065
min
push 2444
push -9244
min
push -233
pop
push 6973
push 348
push 8492
push 8242
push -761
push -9766
min
push -7082
pop
pop
pop
min
min
push -2476
min
pop
min
pop
push 5858
push -7424
min
push -8061
min
push 1068
pop
push 7921
push 9850
push 6873
push 2717
push -4563
push 9674
push 6834
min
push -3502
push -8717
pop
push -5423
push -3654
push -2292
push 1204
push 3798
push 8302
pop
push 7199
push 2186
min
push 9622
pop
pop
pop
push 4078
min
push 9963
min
push 8252
push -4386
pop
push -902
min
push -4459
pop
pop
pop
pop
min
push 6920
push 1641
push -6899
pop
min
min
min
min
push 7401
push -8840
min
min
pop
pop
push 3013
min
push 121
min
push 3536
push 6555
min
min
min
push -6545
push -9615
pop
push 3413
push 9392
pop
min
min
push 934
pop
pop
push 347
min
pop
pop
push -903
push 7614
push 9380
push -3177
min
push -2147
push 6709
pop
push 1921
push -8955
pop
pop
min
min
push 5992
min
push -3066
push 7874
push 6325
pop
push 9268
pop
min
pop
push -3127
pop
push -952
push -2486
min
push -5056
push 8044
pop
pop
min
pop
pop
push 9821
push 3466
push -412
push -4913
min
pop
pop
push 913
pop
push -20
pop
min
push 7621
push -595
min
min
pop
push -2417
push -1762
pop
pop
push 5154
push -8907
pop
pop
pop
push 60
pop
push -660
push -2751
push 6089
push -2901
push -8869
min
min
min
push 1815
push -5516
push 4674
push -6593
pop
min
min
min
min
pop
pop
push 8917
min
pop
min
push -6521
push 8786
push -9664
push -287
min
push -4137
pop
pop
push 5884
push 4300
push 2102
min
push -9533
min
pop
push -9808
min
push -5442
min
push -8124
min
pop
push -5051
min
push 5052
pop
push -6111
pop
push 3422
push 5983
push -299
pop
pop
min
min
push 597
push 1406
push 5933
pop
push 4839
pop
push -6589
pop
push -2259
push -6932
pop
pop
pop
min
push -2881
push 9361
push 3235
min
min
min
pop
pop
pop
pop
pop
min
pop
push -2837
push 3560
push -2492
min
min
push -3267
push 8373
push 1781
min
push 403
pop
pop
pop
push 2140
push 1430
push 8044
push -6176
min
min
min
min
push -1776
min
pop
min
min
min
min
push 7333
min
push 7709
min
push -4829
min
push -6560
push 607
push -4294
pop
push -8640
push -9540
min
pop
push -1834
push 3671
push -8137
pop
pop
pop
pop
pop
push -5283
pop
push 3355
min
min
push 7413
push -2276
pop
pop
pop
push 9417
push 2752
pop
min
pop
min
pop
push 2008
push -4901
pop
push 4217
pop
min
push 460
push 2179
min
push 4112
push 9923
push 7819
min
pop
min
push -3414
push -2115
pop
push -1246
push 8340
push 8542
push 9512
push 7558
push 9160
min
push 4277
pop
min
push 783
min
pop
min
push 8790
push 5529
push 6331
pop
min
push -3560
push -4326
push 3421
pop
push 6006
push 6157
push 7042
push 487
pop
pop
min
push -4459
pop
pop
min
push -2477
push 3517
push -9821
push 5271
min
push 8755
push 8156
pop
min
push -4345
push -7887
push -48
push -610
push 8399
push -2668
push -8965
pop
push -9365
pop
push 8464
min
pop
push -4175
min
pop
min
min
pop
push -6983
pop
push 4139
push 7217
push 5540
min
push -2374
push -3057
push -9830
push 6742
push 4480
pop
push -54
push -3893
pop
push 5136
min
min
pop
min
push -2553
min
push -9325
push 5515
push -8033
min
min
push 2574
push 9132
pop
min
pop
push -6241
min
pop
push 6172
pop
pop
min
push -4309
push 4998
min
pop
pop
pop
pop
min
push -7683
min
pop
push 5796
min
pop
min
pop
push 3686
pop
min
min
push 2588
pop
push -5571
min
push -1308
pop
min
min
min
pop
push -8535
min
min
min
push 7408
pop
push -7734
push -8920
push 9266
push 483
push 6473
min
pop
pop
min
min
min
min
min
push 1441
push -5541
push 707
min
pop
min
pop
push -4467
push 2969
min
push -7658
min
pop
min
min
pop
min
push 4222
pop
pop
push 9915
pop
push -1401
push -3782
pop
pop
min
push -6033
min
push -8449
push 5533
push 7507
min
push 2648
push -8036
push 6600
push -5061
min
pop
min
push -2516
push 3860
min
push 4932
push -7223
push -3415
push 8139
push 7508
push 1043
min
pop
push 1483
pop
push -6854
push 2304
push -3117
min
push 1428
min
pop
pop
min
push 239
push -633
pop
push 7478
min
push 7256
push 9009
push 8940
push -3685
min
min
min
min
min
push 7387
min
pop
push -3036
min
push -2906
push 1104
push -897
min
min
push 473
push -4645
push 1886
pop
push 4155
min
push -2891
push 3014
push -7356
push 2265
pop
push 7983
min
push -8787
pop
push 305
pop
min
min
pop
push 6917
push 5296
min
pop
push -224
push -6110
pop
min
min
min
push 4714
pop
push -2253
min
min
min
push 6449
pop
pop
min
push -1002
min
push 988
pop
push -1357
pop
push -8125
push -5859
push 1053
pop
push 558
pop
min
push -5713
push 6943
pop
pop
push -8059
push -2680
pop
pop
push -1727
push 4053
pop
pop
min
min
push -4706
push 1033
push 5049
pop
push -5934
push -6642
pop
push 3281
push -760
push 7034
push 126
min
pop
min
push 1179
min
push 86
push 8043
push -4813
push -3508
pop
min
push -6033
min
min
min
min
push 3152
push -8591
pop
min
push 3410
min
min
push -3776
push -4123
push 8443
pop
push -8086
pop
push -4004
push -4632
push 6842
push -8670
push 7478
pop
push -500
push -4239
pop
min
push 2382
push -7476
push 1377
push 4569
pop
min
push 3142
min
push -7446
pop
pop
min
pop
min
min
push -4367
pop
min
min
pop
pop
pop
pop
min
push -2796
push -9619
push -2272
push -7765
min
pop
push -2058
min
push -3782
pop
push 3627
push 5184
push -8840
push 5425
min
pop
push -86
push -9606
min
push -1800
pop
push 4055
push 4555
pop
min
pop
push 5493
push 3714
pop
pop
pop
min
min
min
min
push -1552
push -2085
pop
pop
push -4025
min
push 8131
min
min
push 4910
push 6897
pop
push 1110
push -6269
push 3513
push 8315
pop
min
pop
push 2927
pop
min
push -294
push 8118
push 7796
pop
push -6928
push -3437
min
pop
push -3227
pop
push 6123
push -297
min
pop
pop
min
push -8029
push -4415
push -2842
push 9411
push -2237
push -5752
push -2271
min
min
pop
push -7072
push -2709
push -7713
min
pop
pop
pop
push 2688
min
push -3500
min
pop
min
push -8895
push 5035
pop
min
pop
push 6764
pop
push 6939
push -3116
pop
push 3311
push -93
pop
pop
min
push 1638
push 1470
push -7989
push -7131
min
pop
push -284
push -2782
pop
push 142
push 8291
min
pop
min
pop
min
pop
push -7516
min
push 3710
pop
pop
pop
min
min
push -8528
push -8293
pop
pop
min
pop
push 5049
push -5497
min
pop
push 5056
pop
min
push -3081
min
min
push 9993
push 2873
push -5959
push 5763
push 3319
push 1710
min
push -6364
pop
pop
pop
push -5661
push 1421
push -4234
pop
min
pop
pop
pop
pop
push -8573
push 2601
push 616
push 1393
min
push 6768
min
push 2636
pop
pop
push -4608
push 4774
push -6264
push 3952
min
pop
push 1367
pop
min
pop
push 2093
min
pop
pop
push 3229
push 6142
pop
pop
push -1385
push -1904
push -3628
push 7196
push 1168
push 261
push -3702
push -6449
push -4474
push 3364
min
min
min
push 9161
push -2596
min
push -3449
min
push 6342
pop
min
pop
pop
pop
pop
push -6168
pop
min
min
push 4084
push -5559
push -2010
pop
push -6855
min
min
min
push 8100
push 3774
push -555
pop
pop
min
push 7877
min
push -7477
pop
min
pop
pop
push -5791
push 7877
min
min
push -5978
min
min
push -1347
pop
pop
pop
push 2833
min
pop
push 1211
push 3075
push -4205
pop
push 5303
push -2419
push -7516
push 3964
min
pop
push -3021
push -1292
pop
min
push 8046
pop
pop
pop
push 2139
push 6346
min
push 4123
min
push 5058
push 441
push 7813
push 484
min
push 1698
push -3638
push -6504
push 2088
push -350
push 3057
pop
push -703
min
push -2575
push -3864
push 8531
min
min
push -7477
push -674
push 4541
push 7166
push 5642
push 9940
min
pop
push 8213
push -1031
push -4102
pop
push 751
pop
pop
push -5813
push -3979
push 5671
push -2772
min
push -758
min
push -2753
pop
pop
pop
min
pop
push -8278
push -5170
pop
push 2485
pop
pop
min
push 7107
push -3533
min
push -7933
min
push -4406
push -1231
push -1075
push 283
push -1468
push 2374
pop
push 5799
push 4511
push -1334
min
push 4845
push 920
min
push -6196
pop
min
push -9657
push 881
pop
pop
push -7690
push 7821
push 5772
push 6345
min
push 8056
push 6917
push -3590
pop
push -4402
push -9201
push 1416
push -8169
min
pop
pop
pop
pop
min
pop
pop
push 5784
pop
pop
push -5256
pop
min
push -754
push -7299
min
min
push -630
pop
push 196
push -1721
push 6292
push 9680
push -8912
push 3058
min
push 1494
push 158
push 1852
min
push 1818
push -5848
push -1645
min
pop
pop
pop
pop
pop
push -3971
pop
push 7013
push -6449
min
push -2814
pop
min
push -1380
min
pop
pop
push -1234
pop
push 8867
push 6909
pop
min
push 5796
push 9576
pop
min
pop
min
push -2178
pop
pop
push 5004
pop
pop
pop
min
min
push 1596
push 4244
push 1200
pop
push 5726
pop
push 5629
push 4560
push -6400
min
min
push -6574
push -38
push -5009
push -3102
pop
min
push -3059
min
pop
pop
pop
min
pop
min
min
min
push -5086
push -2339
pop
push 1776
min
min
pop
push 333
min
push 3750
push -3806
push 7614
push 95
push -4274
push 1302
push -4775
pop
min
push 2840
push -2847
push 4422
pop
push 1008
min
push 102
push -987
pop
push 1319
push -2566
min
min
pop
min
push -7303
push 1786
min
pop
min
pop
push 5977
pop
min
pop
pop
push -4257
pop
push 6388
min
push -8204
push -8505
pop
push -9286
pop
push 6023
min
push 1068
push -8366
push -4370
push -7712
pop
push -5206
push -308
min
push 7164
push 9089
min
pop
push 1578
min
push 619
push 4111
push 4763
pop
push 9482
push -4024
min
min
min
pop
pop
min
min
push -4299
pop
push -2137
min
push 4779
push 4974
push -2505
push -1339
pop
min
min
push -9133
min
push -57
pop
push 8897
pop
push 5380
min
push -3882
push 5267
push -1992
pop
push 3383
push -9948
min
push 8309
pop
push -8625
min
min
pop
pop
min
push 6189
push 7279
push 9334
push -8218
min
push 3354
pop
min
pop
push 7596
min
min
min
push -5074
min
pop
push -6022
pop
push -6970
push 9150
push 696
pop
push -6349
min
pop
pop
push -792
push -4808
pop
push 7504
min
min
push 5631
push -8729
push -7484
pop
push 7524
push 4269
min
min
pop
min
push 5865
push -435
min
pop
push 6206
push 7776
pop
push -2732
push -1919
push 3153
push -3233
push -8531
push -8916
pop
push -2749
pop
min
min
push -6084
push 9976
push 5351
push 7767
push 6585
push -7870
min
push -6453
push -9270
push 6740
push 8141
pop
push -3864
push -6961
min
push -521
min
pop
push 2948
push 1963
min
min
push -1622
min
pop
min
push -3247
min
push 9812
pop
push 3746
push 9406
push 1211
push 2392
pop
pop
min
push 4440
push 9779
pop
push 1613
push -6974
min
push 6504
pop
push -8156
pop
push 8179
push -8569
pop
min
push 1861
push 8290
push -4771
push 7780
push 9013
pop
pop
push -9932
min
push 7336
min
push -2035
min
push 9512
push -8639
push 2018
push -8492
push 989
push 3950
min
min
min
min
push 975
min
push -9934
pop
pop
pop
push -3514
pop
pop
push 2654
pop
push 6385
min
push 7515
push 9688
min
push -3172
min
pop
push 6324
push 4131
push 910
min
pop
pop
min
push -810
min
min
push 7311
pop
min
push 9558
push 9256
pop
min
push -7561
pop
pop
push 4604
min
min
pop
pop
pop
push -4857
min
push 3978
push 7409
push 9603
min
pop
pop
min
pop
pop
min
push 8717
push 6363
pop
min
pop
pop
pop
pop
pop
pop
pop
pop
push -1492
pop
pop
push -2894
push 4580
min
push 218
pop
min
push -8251
pop
min
push 2826
min
push 4987
pop
pop
pop
push -9940
pop
pop
push 3764
min
push -1311
push 8186
min
push 3401
pop
push -8214
pop
push 6366
min
min
push -4863
pop
push -6905
push 9355
push 5404
min
min
push -7760
push -2803
min
pop
push 6951
pop
push -8242
pop
push -6035
min
push -5227
min
push 2885
pop
min
push -4568
push 9080
push 6020
min
push -2353
min
pop
pop
push -9048
min
push -3601
push -5955
pop
pop
push 307
pop
pop
min
push -5715
push 4571
pop
pop
push -2400
pop
min
min
min
min
min
min
push 5262
pop
pop
pop
pop
push 1627
push -2025
pop
min
pop
pop
pop
push 8833
min
push -2747
min
min
push 6856
push -1226
push -2338
push 9521
push 55
push 2800
pop
min
pop
push -48
pop
min
push 1563
push 6913
push 5426
push 8506
min
min
pop
min
min
push 5555
push 4952
push -3368
pop
push 8839
push 7712
push -8890
push -6669
push -7273
pop
pop
push 4969
push 5840
pop
min
pop
push -4712
push 8345
push -3018
push 7346
push -6012
push -5561
min
push -7520
pop
min
push -1789
push 7988
push 3421
push -555
push 6088
min
push -4912
min
pop
push -348
push -1672
min
min
push -9407
pop
push -546
pop
min
push 1971
min
min
push 1977
pop
min
min
push 323
min
push 4710
min
push 3918
push 5852
push 6992
push -7280
push 3459
push 4184
push 4072
push -767
pop
push -2244
min
push 3078
pop
min
push 9255
push 5335
push -686
push -9633
push -2765
pop
min
push -7048
push 4587
push -932
min
min
push -1794
pop
pop
push 7134
push -1692
push 3471
push 8352
min
push 284
min
push 5299
push 3112
push -665
push -5264
min
min
push -3781
push 5050
min
pop
push 2315
min
push -9108
min
min
min
pop
min
push -6784
push -7942
push -4305
push -6383
push -4711
pop
push -1188
pop
pop
push -3340
push 2312
push -7050
push 8115
pop
min
push -16
push 8911
push 2716
pop
pop
push -4397
min
min
push 1785
push -8881
push -89
min
push 9023
min
push -49
min
push -6342
push 6399
pop
min
min
push 5617
pop
pop
pop
min
push 8535
pop
min
min
push 9444
min
push 8166
push 1062
push 5487
push -3627
push 7166
pop
push 2802
push 8119
min
push 7977
push 1463
pop
push -2575
pop
min
push -3889
min
pop
push -8675
push 2737
min
min
pop
push -8524
min
pop
push -5527
push -4736
pop
min
pop
pop
push -8449
push -6528
push -343
min
pop
pop
push 6763
pop
min
push 2343
pop
push 6366
push 8268
pop
min
min
push 3123
push 5938
pop
push 4902
push -473
push 1614
min
push -4955
push 8921
pop
pop
push 7052
min
pop
push -764
pop
push 9721
push 3865
min
pop
push 1253
min
push 561
push 5105
min
min
min
push -9970
pop
pop
push -1300
min
push 6785
pop
push 3452
pop
min
push 6528
push -5774
push 3559
min
min
push -582
pop
pop
pop
push -2862
push -5525
push 3811
pop
push -2679
pop
push 4548
min
min
pop
push 3652
pop
push 6770
push -9351
push -9481
push -3724
pop
min
pop
push -8765
min
pop
pop
push -9921
push 4969
pop
min
pop
pop
pop
push 9439
pop
push -1511
push -7374
push -514
push -4894
min
pop
min
pop
pop
push -9330
pop
push -7826
push -6002
min
push -8603
min
pop
push -5886
push 2262
min
push 8060
push 4097
min
pop
min
push -6125
min
push 3591
push 823
pop
min
pop
min
pop
push 7940
min
min
push -748
push -7840
push 8016
min
pop
pop
pop
pop
push 5611
pop
min
push 1286
push 7514
min
push -7918
min
min
push 4458
push 1965
pop
min
pop
min
push 5060
pop
pop
min
pop
min
push 8118
min
push -7624
min
push -5092
push 8066
min
push -1822
min
push -9711
push 9494
push -8594
push -9576
push 4172
pop
pop
pop
push 1766
pop
pop
push -6377
min
pop
pop
push 8280
push -4915
push -3933
pop
push 4502
pop
pop
pop
push -3924
pop
push -5147
min
push 1222
push -8744
pop
push -3270
min
push -9242
min
min
pop
push 4961
min
push 7762
push -2942
min
min
push -3781
push 430
push 8904
push 6809
min
pop
min
push -5791
min
pop
push 1390
push 9938
push 6301
min
push -3417
min
push -441
push -2288
min
push 2600
min
push 2469
push -7741
push -7694
pop
pop
push 7147
min
push -2964
min
min
min
min
push 3974
push 8805
min
pop
push -9095
push -1466
push 9910
min
push -5882
push -8727
min
push 602
pop
min
push 6423
push 9505
push 6129
pop
push 263
pop
min
push 4727
push -599
min
pop
pop
pop
pop
min
pop
push -2389
pop
push -6833
push -3756
push -9341
min
push -9650
min
min
push -1262
push -6431
pop
push 7573
min
pop
pop
min
push 7408
pop
min
pop
push -5706
min
push 8256
min
push 514
pop
pop
push 325
pop
push 213
min
pop
min
min
push -4233
pop
push 9779
push 7584
push -437
push -9434
push -6195
push -4194
min
push -1031
push 1246
push -5259
push 5671
min
pop
push 3994
push 2479
push -5730
pop
pop
push -9866
push 1200
pop
min
min
pop
push 435
pop
push -3214
min
min
push 1871
min
push -8216
pop
min
pop
push 6396
pop
push -3234
min
min
pop
pop
push -5786
push 47
push 8850
pop
push 9863
pop
push 296
push -4839
min
push 1304
pop
min
pop
push 1101
push 9495
push 2677
pop
push -9178
min
min
push 3133
push -6167
push -4741
push -9016
push -7154
push -4425
push -7645
pop
min
push 2200
pop
push 1641
min
push -3682
push 5430
push 1640
pop
min
pop
push 4040
push -8823
pop
min
min
push -4420
push -9693
pop
push -9236
push -6187
min
pop
push -6926
push -602
push 2844
push -6020
pop
pop
pop
pop
push 4887
push -3513
min
min
min
pop
min
push -7238
push 2890
push 5621
pop
pop
push -7713
push -6702
push -7577
pop
min
pop
pop
min
pop
pop
min
push -7800
push -2712
min
pop
push -5707
push -4268
min
pop
push -517
pop
min
pop
min
min
min
push -8568
pop
push -5887
min
push 3577
push 5507
pop
push 9167
push 8147
min
min
pop
pop
push 8372
pop
min
push -1539
pop
pop
min
min
push 3717
push -9245
pop
push 1654
push -3403
pop
push 9481
push 473
push 5655
pop
push 1564
push 6897
push 7710
pop
pop
min
pop
push 4278
push 6203
pop
push 3432
min
pop
push 6261
pop
min
pop
push -6032
pop
min
pop
push 8117
push -3984
pop
push 277
push -3412
min
push 9266
push -8824
push 2044
push 1167
push -3896
pop
push 9539
min
pop
min
push -1352
push 150
push 268
min
push 427
pop
push -7998
pop
pop
push 1090
push -4886
pop
pop
min
pop
push 1599
push 768
pop
min
push -1240
min
push -354
push -7128
push 8372
min
pop
pop
push 1300
pop
min
min
push 2292
push -6263
min
pop
push -7449
push -4119
pop
min
min
push -6544
pop
push 7084
push -3135
push 9859
min
push -8751
push 9239
pop
push 5445
pop
min
push 8748
min
push -4222
push -2017
push 8678
pop
push 6550
push -185
pop
min
min
push -2713
pop
push -576
push -1388
push 9404
push 4098
push 86
push -9978
push -7642
push 1091
min
push 2306
push -7499
push -8366
push 6890
min
min
min
min
pop
min
push -243
push -8233
min
pop
min
push -2312
pop
min
min
min
pop
push 6022
push 3835
min
push -799
push 9734
push -8604
pop
pop
push -5606
push -5142
push 5176
pop
pop
pop
min
push -6253
pop
push 225
push 1564
pop
min
push 3990
min
pop
min
push 4618
push -9477
push 5716
push -9744
push -571
min
push 6278
min
push 1350
min
push -660
pop
push -6163
push -4824
push 3709
pop
push 2608
push -8711
push -9087
push -4778
min
pop
min
pop
pop
pop
push 306
pop
push -1849
min
pop
push 7881
pop
push 7062
min
pop
min
min
pop
push 8732
push 9098
pop
min
push -9474
push 605
push 9237
pop
min
min
push 7765
min
pop
push 7988
pop
min
min
pop
pop
pop
push -6004
push -3936
push -5505
min
push 571
push 6236
min
pop
min
min
pop
push -196
push -1043
push 2674
push 2235
push -283
push 7043
min
push 8525
push 7218
push 1054
min
min
pop
push -6867
push -5525
push 2199
push -7835
pop
pop
push -9934
pop
push -5508
pop
push 2800
pop
push -6713
push 7132
push 511
push -2489
pop
pop
push 2551
pop
min
pop
pop
min
push 9242
push 5456
push 5362
push -2433
push 7399
pop
push -2556
min
push -7068
min
push -4116
pop
push 6754
pop
push -3824
push -7862
push 6984
min
min
min
push -2298
pop
pop
push 3925
push -8993
pop
min
min
min
min
pop
push -2463
min
min
push -6009
push -4940
push -4078
push -3352
pop
min
min
push 2361
push -9451
push 3018
push 3357
pop
min
push -1371
push 6363
push -6688
min
pop
push 5110
min
push -8054
push -2958
push 3931
push -6748
pop
push -7649
push 7181
push 2807
min
push -4030
pop
push 3390
pop
push 3558
push -6745
push -9170
push 5720
min
push -2209
push -7194
push 3024
min
push -5686
push 8515
push -9205
push -7573
min
pop
push 4298
push -228
min
push -5052
push -6160
pop
pop
push -3753
push -2041
push 5735
min
pop
push 5187
pop
push -5325
push 4889
pop
min
min
min
min
push -8973
push 1604
push -6202
min
min
min
min
push -9998
min
push -7865
push -2702
min
min
pop
push -3702
push -4184
pop
min
min
min
push 6903
min
push -4513
push -9682
push -7551
push -438
pop
push -2523
min
push 3810
push 6700
push 3194
push -5475
min
min
min
push -9034
pop
push 963
min
pop
min
pop
push -1288
push -813
min
pop
pop
push -3691
push 4155
min
push 36
pop
min
pop
push -8993
push -9879
push 9990
pop
min
push 6777
push 4684
pop
min
min
push -2174
push -2111
push -2858
pop
pop
push 6379
min
push 2577
push 3318
pop
push -7028
pop
push 5853
pop
pop
push -6570
pop
pop
pop
min
push 368
push 6898
min
push -5776
push -1749
pop
pop
push 3859
min
min
push 4330
push 8904
pop
push 529
pop
push -8610
push 1464
pop
push 8096
min
min
push -8347
push 780
min
push 5703
pop
push -9110
min
pop
pop
push -7558
push 5275
min
min
min
min
push -6477
push 7767
pop
min
push 9364
min
pop
pop
push 8667
push 5731
push -2876
pop
push -7172
push -2985
pop
push 101
push 2023
min
pop
push -3656
push -9080
push -7729
push 5163
push 5592
push -4218
push -8462
pop
pop
push -5315
push 3069
pop
pop
min
pop
push -8863
min
push -1655
min
push -9916
push 4501
push -2563
pop
pop
pop
push -6267
push -1900
pop
push -6425
min
min
push 612
pop
push -7470
push -1690
min
pop
push 8164
push 6659
min
push -6695
min
min
pop
push -9522
pop
push -3150
min
min
push -3387
pop
min
push -3190
push 6487
push -3608
push 4670
min
pop
push -2905
push -8908
pop
push -2284
pop
push -4768
pop
push -6907
push -2152
min
min
min
push 5149
min
min
push 7111
pop
min
push 5716
pop
push 3638
min
min
pop
push 9467
pop
min
push 5249
push -8918
push 6004
push 6451
pop
min
min
push -5605
min
pop
push -5445
pop
pop
min
push 2429
min
push 1079
min
min
push -489
push 7906
push 2241
pop
push -9010
push -7250
push -4985
push 4692
min
push -6774
pop
min
push -8741
pop
push -1348
pop
pop
pop
push 2574
min
push -8832
pop
push 4020
push 4748
push -453
push -7213
min
push 963
min
pop
push 6442
min
pop
min
pop
pop
pop
pop
pop
min
pop
push -7770
pop
push 8638
push -4041
push -2109
min
push -9416
push -6367
push -2840
push -5597
push 363
pop
push -3032
min
min
pop
push -3433
push -8823
pop
pop
min
min
min
push -456
push 2415
push -2422
push -2036
push 6405
pop
push -6056
push 421
push 4513
push 2058
min
push 5351
push -8085
push 5983
pop
push -6780
push 9914
push -8733
pop
pop
push 936
push -5065
min
push -230
min
min
min
push 7145
min
min
push -5229
push 4152
min
push -1642
push -3923
push 3343
pop
push -941
min
push 3922
min
push 4005
pop
pop
min
push -5979
push 9212
push -761
push 5954
pop
min
push 6635
pop
push 1978
push -6156
push -6299
min
pop
push 5667
pop
pop
push 2618
push -9800
pop
push 4222
pop
push 3778
pop
push 5301
pop
pop
min
min
push -7413
push 1338
min
pop
pop
pop
min
push -5538
pop
push -9150
min
push -2333
push -6878
min
push 1974
pop
push -2414
pop
push -5157
push -7178
pop
push 2573
push 429
push -7211
push 8781
push 9455
push -7412
min
push 6752
push -4915
push -5147
push -8619
pop
pop
push -9867
push -590
push 3908
push 1610
push 9854
push 6333
pop
push -7478
pop
push -7135
pop
push 5185
pop
pop
min
pop
push -286
push 5761
push -315
pop
min
push -5953
pop
push -414
min
min
pop
push 6736
push -1028
pop
push 9167
min
pop
push 6445
push 5495
push -7628
min
push 3072
push 510
pop
push 7737
pop
min
push 4347
pop
min
pop
min
pop
push 9175
push -8654
min
push -7716
push -5774
min
push -8470
push -5228
pop
pop
pop
push 9500
pop
push -7116
pop
push 2337
pop
pop
push 3434
push 3672
push -3368
pop
push -8926
push -6990
pop
push 3787
push 2576
push -2533
push 6641
pop
push -3009
push 8426
min
min
pop
pop
pop
pop
min
min
push 6847
push 2682
push -8112
push -5124
push 8725
push 7184
push 6701
push -1492
push -2703
push -5213
min
min
pop
push -8377
push 885
min
push 7348
pop
push -1985
push -2728
push -9836
min
pop
push -8998
push -2437
push 5708
push 6440
push -4469
push -9590
push -3157
min
push -5052
push 4123
min
push -309
pop
push 1659
push 8315
push -5559
push -2741
push -6156
pop
pop
push 7954
pop
pop
min
push -1111
min
push -9302
min
push 3502
pop
min
pop
pop
min
push 7114
push -9139
pop
pop
min
pop
pop
min
min
min
push -9007
push -1225
min
push 4900
pop
push -1445
min
pop
pop
min
push 5553
min
pop
push 8969
min
pop
push 476
push -277
pop
pop
pop
min
min
min
push 622
min
push -6618
push 8334
push -8251
push 2931
pop
push -3909
min
push 6479
push -4484
push 6216
push -3459
push 2647
push 5893
push 5824
push -6090
pop
pop
push 2657
pop
push 6063
push -5236
push 7354
push -5737
push 3370
pop
min
pop
push 4021
push -7788
push 1362
push -6450
push 3688
min
pop
pop
pop
push -7457
push -3121
push -5435
push 4288
push 4589
push -6872
pop
pop
pop
push -9730
pop
min
min
push -892
pop
pop
push -5471
push -2686
push 355
min
push 5899
push 4029
pop
push 3726
min
min
pop
pop
push 7592
push -724
push -9661
push -6407
push -7996
push 4801
pop
pop
push 3537
push -3992
pop
push -3713
push -8667
pop
push -5566
min
min
push -7917
min
push 5160
pop
push -6553
min
push -6052
pop
push -1479
min
push 5500
push -7147
push -7892
min
push 7065
push 5733
pop
push 5697
pop
push -5484
push -631
push -5585
min
push -9902
pop
min
min
pop
pop
push -6947
push 7016
pop
min
pop
push 5161
push 940
push 5469
min
pop
push 7603
pop
pop
min
push -4783
push -7854
push -123
push -9267
min
push -6630
pop
push -7686
pop
push -5058
push 4594
pop
min
pop
pop
pop
min
push -8489
push 6526
push -4518
push 1175
pop
push 3581
push -6994
min
pop
pop
min
push 6247
min
push 2450
push 3207
min
min
push 5054
push -8849
push -2063
min
min
pop
pop
push 3770
push -3277
push -3636
pop
pop
min
push -3218
push -5090
push -5995
push 4213
push -9239
pop
push 7119
push 2230
min
pop
min
min
push 8288
push -6173
push -973
push 245
push 4589
push -9838
pop
push 9282
push -5171
min
push -8679
pop
push 6218
push -4694
pop
push -2694
push 2763
push 7412
min
pop
push 547
pop
push -749
min
push -6799
pop
push 6833
min
push -8150
min
push 7791
pop
min
pop
push 4035
push 5754
push -6228
push 8487
push 2560
push 4719
push -7556
min
min
push -9834
push 2509
push 7918
min
pop
min
pop
min
push -9262
push -188
push 5278
pop
min
push -4520
push -5670
push -9588
push 4854
min
min
push -5257
pop
push 9239
min
push -2695
push -495
push -7859
pop
min
pop
push 2350
pop
min
min
push 7249
pop
push -802
push 1257
push -4388
min
min
pop
min
min
pop
pop
pop
push -1078
push 8401
min
pop
push 5199
push -3602
pop
pop
min
push 3259
push 1490
push -4091
push 4245
push 459
push -3349
min
pop
push -7574
min
pop
min
pop
pop
pop
min
pop
pop
pop
push 1362
pop
pop
min
push 5402
push 3656
min
push -9920
push -7842
min
push 3720
pop
push 7422
min
min
push 4721
push -6579
push 4787
push 7798
pop
push 1676
pop
push 1972
min
push 5744
push 1307
push 3053
pop
push 7031
push -4747
push -1822
min
push -4524
pop
push -9462
pop
push -5998
min
pop
pop
push -5628
pop
push 5331
push -4929
push 5454
min
min
push -8106
push 3785
pop
min
min
push 2247
min
pop
min
pop
min
pop
push -592
push -796
min
pop
push -8165
push 4399
push 3200
push -3568
min
pop
push -4158
push -9364
pop
min
push 7013
pop
push -3661
min
push 334
pop
push -1461
push -5976
push -8864
min
push 592
push -6670
push 6811
push 7266
min
push 8343
push 3524
pop
min
pop
pop
pop
min
pop
push -4128
pop
min
push 2604
push -141
min
push 9642
min
push 6898
push 1500
push 6981
min
pop
push -67
pop
push 9940
push 114
push 2597
pop
pop
push 8714
pop
min
min
push -3768
push 6641
push -3056
push 5205
pop
push 5430
min
pop
push 506
pop
push 6057
min
push -1172
push 7315
pop
push -4244
min
push 7592
min
min
push 9092
pop
pop
push -8797
pop
push -4875
push 7182
push -9938
pop
pop
pop
min
push 3063
push -8820
pop
push -9916
pop
push -9580
min
push 4387
pop
min
push 5427
push 9994
push 2701
push 9073
push 6994
pop
pop
push -1194
push -1745
push 7936
push 6965
min
pop
min
push -1943
push 8538
push -7071
push -7416
pop
min
push -5847
min
push 8929
min
pop
push 4227
pop
pop
min
push 1169
pop
push 7026
push -6027
push 77
pop
pop
min
push 3918
push 9335
pop
pop
push -625
push 8959
min
pop
pop
pop
min
push 4185
push 9483
push 1683
pop
pop
pop
pop
pop
push 4782
min
min
push -7200
min
push 936
push -2034
push 1591
min
pop
pop
push 3321
push 2076
push -6767
push 9636
pop
pop
push -4856
push -2531
pop
push 1573
min
min
min
push -238
pop
pop
pop
push 9699
push -3000
pop
pop
min
pop
push -4321
pop
min
push -2695
pop
pop
push 5318
pop
min
push -7872
pop
push -3626
push -7547
min
pop
pop
pop
push 768
push 9727
push -4725
pop
pop
push -728
push -789
pop
push 9219
push 4082
push 2308
pop
push -1082
push 4155
min
min
push 3873
min
push 2717
min
push -5608
pop
min
push 4798
min
min
pop
push -8451
min
push 4377
push 4238
push 105
min
pop
min
pop
push 1672
push 4800
push -7014
push -1799
push -9446
pop
push -4376
push 1428
push 5602
min
push 7468
push 9439
push -7726
push 3479
push 2893
push -4494
push 1384
pop
pop
push 9324
min
push 2835
pop
push 5226
pop
push 4852
min
push 9267
pop
min
push 7352
push 6746
min
push 4634
push 1995
pop
push 4982
push -4287
push -89
min
push -5998
push -3212
push -8683
push -8846
pop
pop
push 8672
min
push -5459
pop
push -8279
push 1624
pop
push -4708
pop
pop
push 4065
push -889
pop
pop
pop
min
push -4394
pop
pop
pop
push 8982
push -7913
min
pop
push 9557
min
pop
min
push 3451
pop
push 7363
min
min
min
push -141
push -2553
push -178
push 9143
push -7175
push -2650
pop
push -9128
push -5277
push 3371
push 2251
pop
min
push 7749
push -1404
min
pop
push -6521
pop
push 5222
pop
push 4512
pop
min
min
min
min
push 6299
push 4643
push -9533
push 7965
pop
push -7774
push -3105
push -7476
pop
push -6473
min
min
push 5806
min
push -5090
pop
push 6343
push 7451
push -7425
pop
pop
pop
min
push -9293
pop
push 7493
pop
min
push 4548
push -1985
pop
push 6874
push 7871
push 5388
push -806
pop
min
push -8445
min
push -5065
min
push 7537
push 3586
min
min
push -9129
push -2758
pop
push -9136
push -9995
min
push -5062
push 5132
pop
pop
push 2668
push 212
push 3093
pop
pop
pop
push 9365
push -2134
min
push 4088
pop
pop
push -8572
min
pop
push -9812
push -8526
push -3663
push -5464
push -6578
pop
min
push 6943
push 749
push 4513
push 8325
pop
push -1058
min
push -7175
push -1727
push -874
push 5776
push 9151
push 2887
min
min
min
push 1287
pop
push 8170
pop
push -8094
push -2315
push -4274
pop
pop
push 8612
push -6970
min
push 7908
min
push -7912
min
push -3959
push -6994
push -9184
min
pop
push 6023
pop
push -7216
push -9719
push -1737
min
push -8678
push 3004
min
push -2909
pop
push 3092
push 4672
push -770
push 3103
push 9633
push -8631
pop
min
min
push -6554
push -1991
pop
push 7881
min
push 7367
push 992
push -7671
push 694
push -3624
push -8600
push -2232
push -955
min
pop
push 6606
push 6884
push 4936
push -2220
pop
push -357
push 7043
pop
pop
push 210
push 4755
pop
pop
min
min
min
push -5048
min
push -9894
push 978
push -8394
pop
push -8381
push 7586
push 7754
push 3613
push -2162
push -4522
min
min
pop
push 6178
min
pop
push -4733
pop
pop
push -877
push 7975
min
push 1910
min
pop
min
push 2170
min
min
pop
push -8353
pop
push 1310
pop
push -7122
pop
push 7480
push -1756
min
min
pop
pop
push -3444
push -1554
pop
push -2095
min
push -5769
push -2394
min
push -8780
push 3623
min
min
min
push 2870
min
push 6590
min
push -4484
min
pop
pop
pop
push -2761
```

```expected hidden
-5057
-8418
7559
9096
6627
-7184
-7711
8056
8528
-2685
-5637
9187
-5637
-2756
-7602
-5637
-7602
-5274
8717
-7602
7948
-7871
-7871
-7871
-7871
-7871
-7871
-7871
-7871
7423
293
4849
-1860
8822
6223
-7602
3701
-7871
-8278
1208
6022
-8278
-7457
-8278
-8278
1474
-6934
-8278
-8278
-7871
-8278
145
-8278
2641
-8278
-8278
-8278
5128
-9051
-9051
-6164
-9051
-9051
-9051
-9051
-9051
-9051
-9051
-2850
-9051
-9051
-9051
-1887
6269
4718
-9051
-9051
-9051
-896
-9051
3608
-9051
-9051
-2439
-9051
-4226
-9051
-2355
9304
-9051
-762
3728
-9051
-9051
-5888
-9051
8326
-9051
-9051
-9051
3073
-9051
-9051
-9051
-9051
5778
-7794
-9408
-9408
-9408
-6398
-9408
-9408
-8278
8572
-9408
-6676
-9449
-9449
-3186
-9449
-9449
-1735
-6221
5854
-9449
-9449
-5278
1227
-4710
7309
-9449
-9449
-9449
-9449
-9449
-9449
7798
-7018
-9449
-9449
2016
-2700
-9449
-9449
-2692
-2156
6961
-9051
-3655
-9449
-9449
1453
-9449
-9449
-2776
-9449
5403
-9449
-3304
9997
1272
-6071
-4151
895
2970
-7218
-9892
-9892
-5838
9359
9525
-9892
7978
-9892
-6633
-9892
-9892
-3617
-1748
-9892
6422
-9892
-9892
9216
-9892
-9892
-9892
-9892
-9892
7837
-9892
-9892
-5705
1592
-5025
-9892
4422
-5362
-9892
-9892
-6057
6985
-6524
-9892
-3732
-9892
-9892
-9892
-9892
-9892
-9892
-9892
-6798
6565
-9892
-918
7474
-9892
-9892
7144
8334
4664
-6015
354
-9892
-2115
-9892
-3031
1999
-5503
-9892
-6916
5966
-2670
4140
3804
-9892
-9892
-9892
437
-9892
-9892
1991
-9892
-9892
8155
-9408
6955
-9892
-9892
-9892
-2511
-9892
-1298
-9892
-9892
-9892
-4051
-9892
-9892
-9892
-9892
-9892
-9892
-5755
7583
-9892
-9892
-8115
-9892
-7628
-9449
-2713
-6013
-9892
-9892
-9892
-9892
1113
-1223
-9892
-9892
-9892
-2187
-9892
-4065
223
-9892
-9892
-9892
4604
1370
-9892
-9396
-9892
-9892
-9892
-9892
5556
4649
4161
-9892
-2949
-5422
-9892
-9892
-9892
1388
-1625
-8185
2480
-2064
-3927
-9892
-9892
4608
1932
-9892
143
-9892
-4005
-9892
-9892
2505
-9892
-861
6539
-7059
-9892
-9892
9228
-9892
-9892
-9263
-9892
-2372
7340
9548
-9892
-9892
-9892
686
-689
6809
7162
9138
-9892
-8629
-9892
-9892
-9892
-9892
1819
4791
-9892
-7703
-9886
-9886
5527
-7561
-3276
5084
-9886
2535
-586
-5170
-25
5807
-9886
-9886
-9886
-9886
-1193
-2867
-9886
6925
5266
-6117
-7187
5039
6600
-9886
-9886
-9886
-1197
-9886
-9886
-3096
-7041
-9886
7172
1781
-9886
6670
-9886
-6308
5929
-9886
-9886
-4788
-9886
-9886
6111
-5390
-9886
-9886
-9886
2324
856
-9886
1084
-3586
2196
2784
4026
-8309
-9886
-5121
-1293
-9886
-9886
341
2233
-9050
3463
-9886
-5460
-8396
-9886
3594
-243
-9886
-1475
-2180
8262
-9886
-4703
6403
-2791
-9886
-9886
906
-5426
-4276
-7016
2068
-9886
8665
-9342
3562
-1145
-7967
8818
6495
-1859
-9886
4609
-9886
224
-8944
-9886
-9886
5508
-9886
-7604
-9886
7296
-6427
-9886
-9886
-9886
-5018
8071
-5883
-9886
-9886
-9886
-9886
-9886
-8769
-5807
-6326
-9886
-9886
-159
-2674
-9886
-9886
-9886
7612
5095
-9886
366
-2308
-9886
-9886
-9886
3494
-9886
-9287
-9886
-9886
3763
-2535
-8883
-9886
-9886
2987
-429
-3433
-3646
-2744
-336
6245
-9886
-9886
-8152
-9886
2892
-9226
-8302
-9886
-9886
4733
-3922
-9886
217
2251
-6430
-832
-9886
3768
-3204
-9886
-9886
115
-8386
7744
1935
3461
3263
-9886
-9886
-8858
-7969
-7941
-9886
-1077
-9886
-8572
370
-9886
9515
-2337
-9886
-9886
-9945
-9945
-9945
-9945
-9945
5261
-1774
-9945
6270
-61
-9945
470
9520
-3535
-4760
-9945
-9945
-7879
-9945
-9945
-9945
-9945
7845
-9945
3977
-7245
3797
-9945
4646
-9945
-9945
-9945
-9945
-9945
-9945
-5645
-2302
-9945
-9945
-369
-9945
-9945
-9945
-9945
-9945
-9945
-9945
8575
-1676
-1893
-2284
-9945
-9945
-9945
-9945
8949
-9945
-9945
-7877
-9945
-1941
-6706
-9945
5557
4689
-377
-9945
-9945
-8349
-9945
-9945
-9945
9110
-7539
-9945
-9945
-4176
-9945
-9945
-1483
-9945
-9945
-9945
9534
-8773
-5368
-1647
-3334
-9945
2183
230
-9945
-9945
-8969
-9945
-6678
-9945
-9945
7498
-4637
-9945
-9945
-9945
-1115
-9945
-9945
-9945
-9945
-717
-8318
-9945
-9945
-9945
-9945
-9945
8563
-9404
-9945
-9945
-3539
3270
-9808
-4870
-7035
1951
-9945
-9945
-9945
-4674
-8307
-9945
2151
-9945
1401
-9945
7077
-9945
-9945
-7802
6073
-8575
-9945
-8252
-9945
-4749
5497
-2853
6970
1770
-9945
-1905
-9945
-9945
-9945
-9945
8426
-9945
2774
-9945
3764
-1833
2040
4363
-9886
-2292
5017
-9945
-9945
-9945
-9945
-7801
4109
4482
-9945
-5732
280
-9945
-9945
-9945
6512
-9945
-7825
6117
-4590
1498
611
-9945
4955
-9945
-9945
6456
-9945
9394
-9945
6580
2198
-9945
-9945
-9945
-4034
-9945
-9945
-9945
-885
-1339
-9945
-9945
-9945
7390
1789
7086
-9945
7553
2172
2089
-9945
-9945
-7334
-4209
6911
9197
-9945
-466
-9945
6799
-9945
-9945
-9945
-9945
-9945
-8435
-2554
-8218
1631
7140
-2652
-132
-9945
5561
-9538
-5108
-7914
-9945
-9945
-9945
-1342
8426
-9945
-4591
7417
-9945
-3917
-8088
8052
-9945
3539
9925
-9945
-9945
-4278
-8412
7642
4308
4827
-6551
-9945
-8729
-9945
-9945
-1373
-9945
8146
-9945
-9945
-2890
6627
-9945
-1469
-9945
-9945
-4784
-9945
2737
-2163
7575
-9945
-9945
-9945
-9945
-9945
-9945
7387
-9945
-2338
-3055
9180
-9945
-4379
-9119
-4698
-9945
-9945
-5353
-5465
-9945
-9945
-9945
-9945
9348
-9945
7494
2577
-3259
-9945
-8891
-9945
-7134
-6728
-3283
1026
-9315
-740
-9945
2059
-9945
-575
-9945
3530
6994
-9945
-8424
-9945
-9945
-7022
-9945
4288
-3380
-9945
-8232
-9945
-9945
-9945
6083
-3954
-2965
-4568
-9945
-7350
-9945
-9945
-9945
8391
-9945
3148
-9945
-9945
-9945
-9945
-9176
-67
7856
-9945
-9945
-2347
-9945
9467
704
8144
-9945
4378
-2430
5139
-9945
-4935
-9945
-9945
-9945
-9945
-2260
-3798
-9945
-6665
-6670
-5054
-3572
-6499
2725
-9945
-9945
-9587
-9945
-9945
-9945
4304
-5354
3261
-9945
-2061
-9945
8808
-9945
-9945
-4053
-9945
256
-6794
-9945
3111
3879
-9945
-9356
-9945
-9945
-9945
-9945
-9945
-9945
-4002
-9945
-9652
-9945
6051
-9945
-1768
-9945
-9945
-9945
-9945
-3453
-9945
8827
-3284
4972
-9945
-9945
-9945
-9945
-3978
-9945
-5990
2512
-9945
-9564
3780
-9945
-9945
-56
-9945
2843
-9945
-9945
-4609
-7743
-9945
8417
3542
-355
-2449
-9945
2325
-786
-110
-9945
-9945
-9945
-9945
-9945
5889
-7201
-66
8500
1309
-9945
-9945
-9624
-7641
-9945
-9945
-9945
-6674
-9945
-9945
-9945
4809
-9945
-4998
3188
9934
-9945
7973
-9945
-9945
-9945
-9945
-3018
-9945
-9945
-9945
-6167
-2327
-9945
8258
5305
-4606
508
8434
-9945
-9945
-9945
-9945
-9945
-274
3723
-9945
-9945
-9945
-9945
1808
9977
828
5865
-9945
-9945
-9945
-9945
-5266
3618
1998
7220
1205
-9945
-9945
-9945
8154
-526
-9945
-9945
-9945
6178
6506
-3331
390
-7131
-9945
-9945
-9945
8163
-9945
-9945
-9945
-157
-9945
-9945
-8480
5566
-9945
-9945
5003
-9945
-9945
-9945
-9945
-4060
-6704
-5456
-103
-8878
-9945
-9945
4112
-9945
-9945
-9945
7109
-6106
3259
-9537
-9945
3514
-9945
5472
-5027
-9695
-7112
-9945
-6024
-9418
-9945
-9945
8644
-9945
-3859
-9945
-9945
-5256
-9945
8267
-9945
-1676
-8953
-9945
-9518
-9945
239
-9945
-9945
5936
-9945
-9945
8840
-9945
-9945
-4546
-6176
-9945
-9945
-9945
-9945
-4626
-9945
-9945
-9945
2639
-9945
-9945
-1088
-9945
-8014
-9945
-9945
-5049
4043
-9945
2692
-9945
-9945
-9945
-9945
-9945
-9945
-9945
-9909
-1218
9223
-9909
-5391
-9909
7951
-7213
-9909
-9909
2508
-9909
-2332
-8114
-9909
-9909
-9909
-3231
-9909
2614
-9909
-7127
-9909
-7948
8992
-9909
-9909
-9909
7100
-9909
-9909
-9909
-9909
6586
-3699
-9909
-9909
-504
-9909
-9909
-9909
-9909
-9909
8495
-9909
-9909
6948
6163
-9909
-9909
-6523
5185
-9909
-9909
9569
-808
-8900
-9909
8529
-9909
8585
-9909
-831
-9909
-9909
4642
-9909
-8760
-9909
-4078
-9909
-9099
8264
5016
-9909
-7897
-9909
-9909
443
4691
-9909
-2296
-8735
-9909
-9909
8115
-9909
6820
-5256
-9811
-9909
-9909
-9909
9381
-9909
-6546
-9909
2179
-9909
-9909
-5933
2440
-2187
-3607
-2773
2225
-9909
-9909
-9909
-9909
4655
-9288
-9909
-9909
-9909
1133
-2337
-9909
-9909
-9909
1994
-2737
4790
-5105
3493
-9909
-9168
-283
-4502
-9909
-9909
-9909
-9909
-6421
5808
-9909
-9970
6824
-9970
-9970
-9970
-9970
-9970
-3081
-9970
-3394
-1431
-517
-9970
-4686
-382
-9475
-9970
-9970
6639
-5408
7255
-9970
1799
-9970
-9970
-9970
3400
-9970
8721
-9970
-9970
-4098
-9970
-9970
-9970
-9970
-9970
-9970
-4246
-9970
-9970
-7403
-9970
-5510
-9970
-7848
-768
-9494
-9970
5617
-9970
-9970
-1276
8452
-4643
4606
1688
2497
-6472
6820
7607
-2020
-4024
-9970
-9970
-9970
-9970
-9970
220
-9970
-9015
-9970
-3608
-9970
-9970
-9970
-9970
-9970
-9970
9641
-9970
-9970
-2190
-6923
-9970
-9970
-9970
-5968
9198
-9970
-6002
-5513
-2561
8770
-9970
-9970
2996
-9394
-9970
3778
-8298
-9970
-2124
-9970
-9970
-9970
3126
-9970
6953
1580
-9970
3832
-6428
4189
-9995
-9995
-9318
3786
-9995
-9995
-9995
-9995
-9995
-9995
-1292
-6707
7049
-9995
-9995
-9995
-2246
7
-4529
-9995
-9995
9473
-9995
-9995
9341
-9995
-5940
-7122
-9995
4881
2019
7957
-9995
-9995
-9995
-9995
5658
174
933
-9995
6791
1555
-9995
-9995
-2184
665
-9995
-9995
-9995
-668
-9995
-8136
-9995
-7812
-9995
-7968
-9995
-9995
-9995
-9995
-9995
-6421
1549
-3365
-9995
-9995
-9995
-9995
-5830
-9995
-9995
-6614
-9995
-9995
8020
-9995
8741
-9995
-848
-9995
-9995
4820
-9995
1554
2801
-9995
6369
-169
-38
2353
816
9925
3973
-1594
-9995
-9995
7578
-9995
1721
1505
-9995
-9995
-9660
2268
-3833
-9997
4423
1885
-9997
-9997
-9997
-9997
-9997
-7540
-9997
-9997
-337
-9997
-9997
-4876
-3837
-9997
-9997
-8029
-9997
-9997
-9997
-9997
-9997
-9997
-8614
-9997
-9909
8118
-9997
-9997
-24
-9997
-6773
-9997
6313
-3495
-9997
-9997
-9997
-6019
-9997
-9997
6987
-9997
-6720
-9997
7121
-9997
-9997
5319
-9997
-9997
-9997
-9997
-9591
-2193
-9997
-4449
-9997
-6742
-3720
2637
-9997
-9997
-9997
-2790
-9997
-2192
-8559
9234
-9997
-9997
-9997
4923
-9997
-9997
9744
-9997
-9997
6238
2772
-9997
3061
-2025
-4432
-9997
-3888
-9997
-475
1892
7489
-7856
-9997
-9997
-9997
-9997
1509
-9997
-9997
5303
-9997
-9997
-2229
-854
-9997
-4892
-5745
-9997
-9997
-1164
-9997
-9997
-2130
1564
-9997
3276
-9997
-9997
9029
5596
-9997
4833
2058
6718
-9997
-5977
-9997
-9997
-1140
8601
-9997
-9997
-9509
-9997
-9997
-9997
-9997
-7181
-9997
-9997
-3830
-9997
8415
-9997
199
-545
-9997
3073
-9997
-9997
3217
-5670
-9997
-9997
-9997
2012
3519
-9997
-9997
-9997
5157
-9997
3124
-9997
-6799
-9997
-9997
-9997
-6225
9952
-9997
-9997
-8690
-69
-9997
-9997
-8715
-9997
-9997
6314
-9997
4251
-9997
-618
-9997
438
1326
-9997
2898
-9997
7279
-9997
3892
-9997
-9997
1150
-8221
-9997
6773
-3798
8321
-9997
-9997
-9997
7904
-2267
-9997
-9997
-9997
-8055
1378
-3401
-9997
5939
-2080
4582
-9997
1516
-9997
-5351
-9997
-6135
-9997
-4928
3307
-9997
-9997
-519
5945
-8024
-9997
-6377
-9997
-6298
4584
-9997
1893
8269
-9997
-9646
5909
869
-9997
6019
7795
-9997
-9997
-9997
1773
-9997
-1940
-9997
-9094
2952
-3914
169
-9997
-3953
-9997
-2456
8059
-8109
-9997
8575
-9997
-8344
-9997
6368
-9997
-2546
4522
-8692
-2848
-9997
-9997
-9997
-9997
-9997
-9997
-9997
-9997
-9997
6753
-9997
-9997
-9997
-719
-8188
1097
-9712
-9997
-9997
-9997
-310
8460
-9997
7783
-9997
-9997
5088
-9997
-9997
7520
-9997
-9997
863
8714
-9997
2079
-9997
-5516
1252
4658
8975
-9997
9030
-2128
-9997
-9997
-6257
-3354
-9997
-1694
-1758
5012
-9997
8766
6486
6880
-9997
2843
5568
-9997
-8115
-8453
-9503
-6051
-7127
1186
-9997
-1624
2222
-9997
-9997
6023
9785
-9997
1656
-9997
-9997
-9997
-2056
-9997
-9997
-3671
-9997
9050
-9997
-9997
-9314
-7584
8161
-9997
-1195
-9997
1218
5858
-4027
-9997
-2490
789
-5710
-9997
-9997
-9997
-9997
-9997
-9997
-9997
-9997
-4439
-9997
-9997
-9997
5348
1589
993
-9328
-9997
-9997
-9997
9944
-9997
-9997
-5222
-9997
2597
-9997
-9997
6384
8793
8370
-3472
-774
-5376
1190
8046
1049
-3271
-9997
-9997
4848
2978
-9997
-4465
-9997
-9997
108
-9997
-9997
8739
-3767
-9997
-4143
1583
-9997
4033
-4258
-9997
-1561
-9343
-9997
3093
9755
6446
-8139
8857
-5522
-1132
-9997
706
5935
1068
-9997
3574
-9997
961
5183
383
-9997
786
-9391
-9997
-9997
-9997
-5326
-9997
-9997
-9997
1853
-9997
-9997
7650
-9997
9712
-1552
-9997
-9997
-9997
-9997
-8964
8005
-9997
-9997
-882
7355
-9997
-9997
-9704
-9997
-9997
1878
-2524
-9997
-7054
7801
-9997
-9997
9859
-9997
-5108
-2051
6349
-9997
-9997
1279
-3051
-9133
-9495
-9997
-9997
-9997
-9997
-9997
3167
-2526
2306
-9997
-1745
4214
-9997
-9997
1609
-9997
3946
6338
8662
-9997
-1242
-167
-9997
-9997
-9997
863
-1817
-9997
-9997
9996
-9997
-9997
-9997
-9997
8980
-3125
-9997
4387
-9997
-9997
-9997
-5420
-9997
-9997
-9997
-9200
-9997
-9692
-81
-9997
1523
-9997
-4471
-9997
3014
-9997
1126
-9997
-9997
999
-9997
-2313
-9497
-9997
6540
370
-6385
-9997
-9997
-9997
5969
-2663
7875
1585
-9997
-9997
-2951
-7628
-4193
-1186
-8585
-8432
8239
672
428
-5045
2629
-9997
6418
2352
-9997
-9997
-9997
-8898
-9997
8301
4497
-9997
-9997
-9997
-9997
-9997
-9997
8930
5420
2413
-7899
7244
555
7795
-9997
-9997
5508
-9997
9316
-2751
7326
-3288
-9997
-4353
-9997
5083
-8583
1854
-4959
-9997
-9997
-9997
-9997
1952
-9997
7124
-7117
-9997
-481
-9997
5674
-9997
-9997
6952
-5724
7062
-9997
-9997
8225
-9997
8695
9352
7847
-9997
-9997
-9997
617
-9997
-1304
6167
-9997
3865
2177
-9997
-9997
-8632
3366
-9997
-9997
-9997
9904
2627
-9997
-9997
-3722
-9997
-3344
-7681
4598
-9997
7229
-9162
-9997
8464
5144
5519
-7867
6097
-9689
-8671
-9997
818
-9997
-9997
-9997
-2768
-9997
-9997
-9997
6283
-2935
-3452
-8206
-9997
3334
955
-9997
-9803
7658
-1404
2573
-210
-8324
-9997
-9997
-9997
-9997
-9997
-1857
-3381
-9997
-9997
-9997
-3201
-9997
-9997
-9997
5211
1198
8223
-9997
-9997
-9997
-9997
-9997
-7784
8511
-2802
-9997
-9997
-3140
4577
-3342
-9997
-9997
4212
-9997
-5511
-9997
-9997
-9997
-9997
-9997
-9997
9539
-9535
-337
-3221
-3394
-1560
-9997
3912
-9997
-8144
-4753
-9997
-9997
-2376
-1545
-9997
-2969
-9997
-9997
-2437
-9997
-8921
-4889
-9997
7882
-5121
3152
1528
-9997
-9997
-3104
-9997
-9997
-9997
-9997
1401
-9997
-9997
6270
-9997
-9997
-825
-5423
-2556
9009
-9997
-5013
916
5762
1929
-9997
-228
8073
-4713
-8895
-9997
8980
-5676
1562
-9997
-4630
-7050
5736
-9997
-1439
-9997
-2178
6257
-9997
-9997
-9997
7728
-9997
5329
-9997
-9997
-9997
-9997
8624
-9997
-9997
-9997
-3522
-9997
8195
-9997
-9997
-9997
-9997
-5835
-9997
-6888
-9997
-9997
-9997
-9997
-8242
8691
-9997
-2488
-9997
-4388
-9997
-9997
-1344
-9997
-9997
-9997
-9997
-9997
6977
8671
-9997
-9997
8956
-9997
-2020
-1948
-9997
-9997
-9997
1052
-4276
-9997
5131
-9997
-9997
403
-9997
3340
-1978
6757
-9997
1282
-9997
-9997
-2803
-9997
-9997
-9997
-9907
-9997
6296
-7738
-9997
-9997
-9997
-9997
-9997
-9997
-9997
-9997
-8351
1442
6260
-73
6808
-9997
9450
-9997
-9997
-9997
-9997
-1743
-9997
9255
-9997
-2246
-9997
2937
-7146
1127
-14
6025
-9997
3461
990
-9997
-9997
2906
-7118
-9997
4484
7634
-8640
-3968
900
-2654
9996
-9997
436
-9997
-9997
-4685
-9704
-9997
-4255
-1944
-1782
-1699
850
-9997
-9997
-9997
-9997
-9997
-9997
-9997
-307
-9997
-9997
-9997
2316
6322
-9997
-9997
-9411
-6099
-9997
6793
-9997
-9997
-9997
-9997
656
-9997
-9997
-9997
-9769
9252
-9997
9319
-9997
-9997
-2079
7835
-9997
7963
1804
-9997
-4696
-8417
-5417
-7980
-9997
-9997
7056
222
-9997
-3868
-9997
5556
515
-9997
-1474
-9997
473
5484
-9997
-9997
-9997
-9997
-9997
-9997
-9997
-9997
-9997
-9997
-3317
-9997
-4763
-9997
-5017
-9997
-9997
-9997
-9997
7553
8308
-9997
-9997
-7495
1886
-9997
-551
4734
8562
-9997
9731
-9997
-2026
9751
-9997
-6354
-9997
-9997
-4220
1198
6377
-3914
7078
-9997
-539
-9997
1099
-9997
-9899
8799
-2720
2593
-7795
1788
-9997
-9997
-9997
6949
-9997
-9997
654
-9997
-9997
-9997
4999
-9997
-9997
-9997
-987
7624
-9997
-2645
1144
8238
8924
-4330
-9997
6537
2268
-9997
-9997
-1031
6780
-8207
-1751
-9997
-9997
5659
-9997
4898
-3777
-9997
-4575
-9997
-9997
-9997
-9997
-9997
-3637
-9997
-9997
-9997
6915
-3522
-294
-9997
-9997
-9997
-3262
7620
1645
-9997
-9997
1618
-8551
-9038
-9997
-9997
-9997
-6653
-4958
-9997
-9997
5442
-7289
-9997
-9997
-5796
2743
-1745
-9997
-881
2587
4309
-9997
-9579
-9997
-9997
9180
-9997
-7181
-9997
-8583
-9997
-9997
-9997
-9997
8770
596
-9997
-9997
-9997
-9997
-9997
8336
-9997
-3259
-3301
-9997
-9997
-9997
-9997
-9997
-9997
-9997
-9997
-9997
-6592
-5864
8745
-7787
-2143
-9997
5457
6317
-9997
-2182
-9997
8549
-6927
-9970
-9997
-9997
-8405
-9997
-9997
-2805
-9997
8225
-9997
-4973
5690
-9997
-9997
-6836
7337
6781
6705
-9997
-9997
-9997
-9027
-9997
-9997
-8223
-9997
-9997
-9750
-3861
-9997
-9997
-9997
-5998
7028
-9997
-6919
-2171
2045
-9997
132
9871
-9997
-3708
-9997
-9997
-7543
-9997
9620
-9997
2627
3349
-9997
-7385
-9997
-5576
-9997
-8204
-387
-9997
-5605
-9997
-153
-9997
-9997
2526
4512
5509
-9997
-1817
7623
-2438
-9997
771
-2176
-9997
-9997
278
1041
-9997
7605
-9997
5008
-9997
7397
7642
-9997
-9997
-9997
-9997
3353
-9554
-6123
4352
-684
-1575
-9997
-9997
-3145
-7726
-7905
-7560
-6302
-9997
-9997
-6721
-9997
2936
-9997
-9997
-4324
-9997
-9997
-6893
573
-2587
-9997
-9997
-9997
-3156
-9997
-9679
-7068
-9997
-9997
-9997
-9997
9234
-9997
-1381
-9997
-5293
-9997
-8125
-7086
-9997
-9997
-7877
-1208
-9997
-9997
-9997
1644
-9997
-4223
-9997
-9997
-1755
-9997
-9997
-9997
-4553
-1864
2477
-3646
-9997
-9997
5459
-9997
-9753
-9997
2367
-9037
5972
-9997
5071
-9997
3260
-9997
5712
-9997
-9997
-9997
-9997
-9997
-9997
-9997
-8011
-7775
-9997
-9997
4546
-9997
1093
-2713
-2927
4151
-9997
-4409
-6675
-9997
-1307
5103
-9997
4844
-9997
-805
-6078
-1569
-9644
-2330
1943
-9997
551
-4046
-9997
-9997
-9997
-9997
-9997
5023
-2891
-9997
-5397
-9997
289
-4588
-9997
-9997
5866
5632
-9997
6125
-9997
-2910
-9997
5415
4961
-9997
-9997
544
-9997
-9997
-4184
-9248
-9995
-9997
-9997
-1551
7952
-9997
-9997
-2122
-9997
3632
-5509
525
-9997
-9997
-2323
-9997
-9997
-9997
-7372
3399
-9997
8683
-9997
3361
-9997
-9997
4273
-9997
-9997
-9427
-9997
-4260
7346
-161
-2013
7380
-7509
2517
-9997
-9997
-1623
-9997
-9997
-9997
7165
-9997
-7595
-9997
-9997
-9997
-9997
-9997
5456
-9997
-9997
751
5576
-9997
-4094
625
-9997
4111
-3213
-9997
-9997
-5612
-9997
1785
6198
-2707
6707
3308
4880
-9997
4326
-9997
-9997
5784
-9997
-6162
-142
-7879
-9997
-9509
-9997
-9997
8371
-9997
-7705
-1844
-9997
-2465
-9997
-2255
-9997
-9997
-9997
-9997
-6257
-7101
988
-9997
1433
-9997
3676
-7250
-9997
-1299
-9997
-9997
-8286
-9997
769
6115
9830
-9997
-4957
-329
-7636
-9997
9209
4816
-9997
-6943
-9997
-9997
-9997
-9997
-9997
4269
-3685
-9997
4985
-9997
-1529
-9997
-9997
-9997
-8130
-9997
-9997
-9230
-471
-9997
-9997
-9997
-9997
4884
-9997
195
-7968
-9997
-9997
1104
-9997
-9997
336
-9997
-9997
-9997
9962
-384
6834
-4257
-3522
6606
-9997
-9997
-9997
-9997
183
-7705
-9997
-9997
-9997
-7815
-9997
-9997
6828
428
2178
-9997
-9997
-9997
-8328
4933
-872
8269
-9997
5265
-9997
-7755
-9997
-9997
7032
-9997
2906
-5575
7427
-2147
-9997
-9997
-9997
3952
-2044
8085
-9997
-9997
-9997
-1495
-2579
-9997
5244
-3386
-9997
-3655
-9997
-9997
-9997
6811
-1877
6804
-5134
-9997
1193
-9997
-1667
413
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-9996
1987
1563
-696
-2557
-9996
-9996
3453
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-4383
679
-9996
-9996
63
7665
-4343
7779
7949
-9996
-9996
5131
1155
-9996
-7903
-9996
719
-9996
2125
-9996
-9996
-7783
-9996
-8279
-9996
5141
-9996
-9996
5618
8897
-9996
-9996
1303
-9996
1543
-9996
9250
4618
-2559
-9996
1873
8652
-9996
-5708
-6975
-465
-2715
2016
-9996
2471
3658
-9996
-9996
-9996
-112
-9996
6394
-9996
-9996
-5306
-9996
8386
-9425
-9996
-9996
-8184
-9233
5152
-9996
4361
-9996
-9996
-9996
-9996
-9996
9730
-9996
-9996
-2908
-9996
-9996
-6974
-9996
-2233
-9996
-9996
-9996
-9996
-4251
-9996
-9996
-4270
9186
-9996
-9996
-9996
-9996
-9996
-9996
5150
-9996
3907
-9944
-7171
-9996
483
-9996
-9996
-2908
-1968
-9996
3439
-9996
-9996
-9996
-9996
4286
-9996
-4694
-5329
347
-297
5719
-921
-3514
6678
-9996
-9996
-9996
-4456
1527
1602
-9996
2842
8762
-9996
5623
3161
-9996
-9872
1988
-9996
-9996
-9996
702
-4875
-4023
-5545
591
-1000
-9351
7431
5627
-1659
-9996
9960
2704
7660
-9996
891
-9996
6221
-9996
2362
-9996
-9996
-3671
-9996
-9996
-5394
-2530
-9996
4307
-6491
-9996
-9996
-5132
-3678
6281
-9996
-6948
-9996
-5861
-8167
-8722
-9996
-4480
-4691
-9996
-3530
4236
-9996
3402
-2377
-9996
-9996
-9199
-9996
-4106
-9996
-9996
-9996
-8901
4384
-9996
-9996
2973
-9996
-8424
-4265
-9996
-9996
-9850
-3806
-9996
5714
-9996
-9996
-9996
2340
-3088
8345
-9996
1036
7892
-986
-8479
-7293
-9996
-9996
-9857
-9996
-5623
-936
-1592
-9996
-9996
4709
6182
-7869
-9996
-9996
-9996
2140
-9996
6643
8735
410
5491
-9996
-5253
9723
2337
-9996
6593
-9996
5660
-9996
-7320
-9996
5222
-465
-9996
-9996
-9996
-9996
-9996
9947
-9996
-5524
-9996
-4619
-9996
-9996
-9996
-2689
-9996
-2666
-9996
-9996
-8004
-9996
-107
-6778
-9996
5389
-9996
5182
7367
-6077
-4504
-1224
-9996
-9996
-9996
-9996
6301
-6876
-9996
-6323
9080
821
7939
-9996
-9996
-9061
5017
-9996
-9996
-9996
-687
-9996
-9996
2106
-3519
9818
-9996
-397
9220
-9996
-9996
-9996
-9678
-9996
-7677
-9996
6628
-9996
-9996
-9996
-9996
-9996
-6384
-9996
-9996
-8387
-809
8627
9316
8779
-9996
-4127
-9996
-3101
6893
-9119
3908
-1140
-9996
-9277
1975
-9996
-9996
2126
-5358
-9996
-5031
-9996
9285
134
7812
-5397
-9812
-9996
-9996
1711
-6967
-9996
5609
-9996
-8397
6485
-9996
-8768
-9996
-9996
-7723
-9996
-9996
-9996
867
-9996
-7417
109
-9996
4644
-4931
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-9996
4154
-6522
-4562
-4870
-9996
-9996
-9996
-9996
-8702
-9996
-6643
3252
-9996
-9996
-3136
-9996
-9996
-9996
4872
5305
-9996
-9996
-2702
3367
-574
-1277
-8759
-9996
4113
-9996
-7221
-9996
-9996
-9996
-9996
7793
-1378
-9996
6459
-9996
-9996
-6750
-9996
4676
-9996
9310
-5370
4330
-9996
-9996
-9176
-9996
-9996
-7546
-9996
552
-9996
-9996
-2759
2016
-926
4345
-9883
7822
-1459
2471
-9996
-2759
-9996
-9996
-8614
28
8318
-9996
6998
1055
-9996
-9996
-9996
-9996
1623
-9996
-9996
-9996
-910
-9267
-9996
-9996
9588
7426
-6104
6738
-9996
-9996
-9996
-8957
-9996
-3024
-9996
-9996
-7176
-2339
-1618
-9996
-8006
3422
-9996
-9996
-9996
-9996
-9996
9934
1040
-9996
-9996
-9996
-3905
-9996
2100
5964
-5703
3802
-4957
-9996
-4830
-8013
-4330
-9996
-3699
-9996
2276
-1100
3024
-3911
-9637
520
-9996
-9996
-9996
-8851
-9996
-9996
-9333
-9996
-6779
-9996
-2113
-9996
-9996
9201
-9996
-9996
-9996
8731
-9996
9724
5080
-3027
3646
-2521
3088
-9996
3840
-9996
9242
-9996
-8757
-9996
-9996
5380
-9996
-9554
2462
-9996
9628
-6573
-9996
-3037
-9996
-9996
-7019
-9996
-9843
-9996
6639
-9996
1398
-9996
6731
-9996
-9996
-9996
-490
-9996
2698
992
-9996
-7233
7432
-9996
-9996
-9996
-6267
3677
-9996
1824
-9880
-9996
-9996
-9996
-3522
3300
-4354
2286
2341
-9996
-9996
510
-9996
5477
-9996
-9996
-4283
-9996
6441
-4376
-9996
-9996
-9996
-9996
-9996
7504
-9996
5839
-9996
-1031
-9996
-3410
4500
-9996
-5863
-9996
-9996
4695
-8054
-9996
-9996
-8913
-9996
-7700
7062
-9996
-9996
-2471
4874
-9996
1102
2213
-7636
-9996
-6042
-413
-7137
-9996
-795
-9996
-9996
-8070
-9996
-7003
-9996
-9996
9682
7786
4940
-1129
14
-2658
-9996
-9996
4411
-9996
-9996
-9996
6706
-9996
5883
1696
-4759
3305
-9996
-4951
-9996
-9996
-3953
6607
-3517
8713
-9996
-958
-6029
-9996
2349
-9938
-9996
-9996
-5484
-4432
-9996
-6867
4312
-9996
-9996
-6700
-4354
-2753
-905
-9996
-9996
-4005
-9996
9214
-9996
-9996
6505
-6752
-3472
8676
4265
-9996
40
-9996
-9996
-9996
-9996
-9996
-9996
-9996
1362
-9996
5726
-9996
60
8044
-9996
-9996
-9996
-9996
8761
-9996
-9996
-9996
-1861
-1623
-9996
-7173
-4024
-9996
-9996
-166
-2049
-2678
-9996
-6457
6066
-8799
2721
7481
-9996
-9996
-9996
-9996
239
-9996
6781
-9996
-9996
3314
-9996
-9996
-9996
-8391
8835
-9996
2089
-9996
-9996
-9709
5998
-5709
-9996
-3297
2880
-9996
-9996
4471
-7776
-9996
-7412
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-324
7886
-9996
-9996
-9996
-6996
-203
2081
-9996
-9996
5203
4546
4264
-9996
-3451
2409
-9996
8224
-9996
-6411
-3348
-9996
-9996
2771
-9996
-9996
-4999
-5129
-9996
8377
-9996
-7322
-9996
-9996
-9996
-9996
4560
-9996
-9996
-7934
-9996
-6423
-9996
6584
-9996
-9996
-9996
2303
5511
-9113
-2711
-9996
-510
-9996
-9996
-9996
-9996
-1747
-8463
-8087
-9996
-7903
-897
-9996
8822
-9996
-9996
-9996
-772
-9996
660
-9996
-9996
-9996
-9996
-995
6920
-2501
374
3508
-9996
-9996
4228
-9996
-9996
-9996
-9996
-9996
-3316
7944
-4251
-3644
-4299
-9996
-6577
-9996
-9996
7323
-9996
-9996
-3738
-9996
-9996
-9996
3920
8407
-9996
8662
2966
-5385
-9996
-9996
-7327
-7507
5047
-9996
239
-9996
7887
-9996
-9996
-4899
-6643
8051
-9996
783
-9996
-7309
2937
-9996
-9996
5281
2293
-9996
-2515
-2120
-9996
-9996
-9996
-6739
3746
-605
-9996
-8084
-9996
-9996
-9996
-8957
9361
-9996
-9996
9222
7687
1328
-3732
8779
4211
-9996
6414
-6654
-9996
-9996
-9996
-1671
5131
-9996
-9996
8567
-9996
-9996
-6403
-9996
-9996
-6286
-5817
-9996
-3149
955
921
-9996
-9996
-9996
-9996
-9996
-8476
-8104
-7510
-8989
5753
-9996
-2399
-12
-8124
-9996
-9996
-9996
9884
-2742
-9606
-8183
-9996
6156
-9996
2567
-7855
7268
-9996
6121
-6652
4163
-9996
9632
-34
-9996
3804
-9909
8906
-6609
-9996
9770
7793
-9996
8570
8547
8096
-9996
5663
-9996
-9996
-9996
7478
-9996
-514
498
-9996
-4603
-9996
-9996
2491
-9996
-9996
-9996
-9996
-9996
-9996
-6691
6909
-9996
4690
8301
2146
-1129
-9996
-5997
-9996
-9969
-9996
-9996
-9996
7950
-9996
-7670
-5616
-6009
-5309
-9996
-6044
-9996
-4960
-9968
-9996
-9996
-1537
-4039
-5761
2864
-1755
2189
-9334
35
-9996
-9996
-9996
-9996
-9996
-6784
-6957
-4107
-9996
-7595
-9996
3147
-1912
-8274
-9996
-9996
-9996
4732
3005
-2069
1364
-9996
-9996
-9996
2617
-9996
3716
-6158
661
-3853
2446
-6112
8573
-9996
-9996
-9996
4011
-9996
-9996
-1526
-9996
-9996
-2410
4170
-9996
-9800
2529
-9996
-9996
-5953
-9996
2857
6874
632
5339
-9996
9317
-5448
-9996
-9996
-1679
-9181
7571
-3000
-9339
3471
-2749
-9996
-9996
-3355
-9996
8890
-9996
4199
-6480
109
-9996
-9996
-9996
3553
9365
-9996
-9996
2632
-9996
6173
6370
-8241
-235
-213
7613
-7485
-9996
-9996
-7831
-9996
-9996
-9996
-3213
-9996
-9996
7288
-7807
-9996
639
-9996
-8564
646
-9996
-9996
-9996
-9996
-9996
3206
-9996
4604
5326
-9996
4853
2868
-9996
-9996
-9996
-9996
-9996
-50
-9996
959
-9996
450
4569
2182
-9996
-2388
-9996
-9996
-3170
-9996
-9996
-9996
-9996
5652
-9674
4263
-9996
-8801
-9996
-2853
-9996
-9982
-5513
-3250
6113
182
-9265
-9996
1418
-9996
-5192
-9996
-648
9298
-9996
-6841
-9996
6875
4909
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-9996
8387
-9570
-9996
-9996
-2483
-3497
-9996
1213
123
-9996
6806
-3050
-9996
2033
-9996
6651
-1806
4620
-9996
-9996
1996
-1409
799
-9996
-9996
-1546
-1883
7152
7550
-9996
6329
-8106
-2443
5603
-9996
1261
-1017
-9996
-9996
-9996
5905
-9996
7309
2321
-2875
-9996
-9996
-7412
3041
-9996
1267
-9996
-9996
6102
-9996
7884
-2654
-5098
-9996
8307
-9996
-7439
-9996
7721
-9996
-9996
-9996
-9996
2597
-9996
-9996
-9996
-1147
-9996
-9996
7862
-9996
-4181
-9996
-9996
-9996
-9996
-9996
-9996
1280
-9996
-9996
-9996
-9996
-9996
-9996
-7919
-8564
-9996
-9996
5998
-9996
-9996
9497
-9996
-9043
8533
-8653
5116
-9996
-5200
-9996
9104
5948
-9893
-9996
-9996
-9996
-8132
9152
-5543
-9996
-9996
6097
6784
-5693
-9996
-9996
-7215
-9996
5065
-6791
-9996
-9996
-9996
-9996
-9996
-9457
-9996
-9996
-9996
-2420
-5938
-4060
-9996
5648
-3088
-9996
-3248
9507
-9996
5408
-9996
1274
-9996
948
-3114
-6157
3797
3954
-2131
2816
-1440
-9996
-9996
9959
-9996
-9446
-6263
-9996
4709
-6071
-2163
-8317
5244
-2101
5389
-9996
-9996
-6176
-9996
1974
-9996
-9996
-9996
-9996
-9996
-9996
9455
-2931
4584
-5729
-9996
-9996
9286
3399
-6011
-9996
-9996
-2878
-9996
4404
-9996
-9996
9859
-9996
-1795
-4260
-8889
-9996
-9996
552
-9996
30
-9996
6884
-9996
9198
-9996
-9996
-9996
-9996
-4888
4373
-9996
9927
-9996
-3697
-9996
-9996
-9996
-2998
-9996
-9996
-9996
-9996
-9996
-8
5567
1963
-1787
7214
-9996
-9996
-9996
-3222
-9996
-9996
-1102
-9996
1782
1018
4192
-1484
-9996
-9996
-9996
-9996
-6426
-9996
-1855
-9996
8541
-9996
-8542
8557
-9996
7311
9193
6016
-9996
-8494
-9996
-9996
-9996
-6158
1679
-9996
-9996
-9996
-1018
-7158
-8579
2512
-3883
-9996
-9996
-1182
-9996
-9996
-9996
-9996
-4607
8917
-4296
-9996
2051
-9996
-9996
-9996
-9996
-9996
8140
-9996
9012
-8626
-7178
-9996
-9996
419
-8034
-355
3387
-9996
-9996
-9996
-4244
-4603
-4090
2619
-9996
-9996
618
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-7122
-6898
-9996
-9996
-9996
-9996
-1632
-9996
758
-9996
-9996
3352
-9996
-9996
-9996
-6793
3811
-9996
-9996
-5234
-9996
-5905
-9996
1249
-9996
-9996
-9996
-9996
-9996
-8568
524
-9996
307
7387
1668
-9996
-1030
-7696
-7225
-8682
-9996
8261
-1835
-9996
-9996
-9996
-5454
-9996
-9962
-9996
-9652
-5112
7284
-9996
-2396
-9996
5950
-9996
4292
-9996
8439
-9996
-9764
5665
-9996
-9099
-9996
-9996
-5965
-7102
-1445
7663
-9996
-9996
-9996
105
-2879
-9996
-5948
-9996
-2183
-9996
-2732
-9996
3150
-8149
3714
8384
-9996
-175
-9996
4887
-9996
-630
-9996
-6805
-9996
-9996
574
6610
-4242
2098
-9796
-6320
-9996
-9996
-9996
789
-9242
-9996
-9996
-9996
7790
-9996
-2800
-9996
-9996
2230
-9996
-9996
3405
-9163
-9996
-9996
7476
-9996
-9996
-9996
8371
8211
-9398
-9197
2032
-8076
7337
1085
-9996
-1652
-5296
-9996
-2264
-9996
-9996
-9996
-9996
-9996
-9996
6991
-9996
-9996
5541
-9996
-9996
-9996
-9996
8314
-9996
-9194
4397
3378
-9996
9378
-9996
-3691
-6973
4512
-9830
1944
-9996
-8026
-2230
-6531
-7542
-2457
4391
-9996
-9996
-9996
-9996
-9996
4249
-9996
5570
-4839
4678
-9996
-9996
-6673
-9996
-9996
-9996
8386
-2122
-5796
3508
5483
-9996
-5517
-3903
-6880
-9996
-9996
-2702
-9996
4606
-9996
-9996
6206
-9996
-5313
1322
-7672
5613
5148
-9996
-9996
-9996
-7663
-9996
7235
-9996
-9996
-9996
-9996
-9996
-9996
1275
-9996
-9996
-9996
-9996
-3137
-3686
-9996
-9869
-9996
-9996
-9996
-9996
-201
-6427
2797
-9996
-9458
-9996
-9996
-8845
5217
-9996
-9996
-9996
-1248
-582
1432
-9996
-9996
-9996
-7622
-9996
3680
-7010
-9996
-9562
7411
-2739
-9996
-9996
647
7349
-2371
-9996
636
-9996
-9996
-8024
-5803
-38
-9996
3547
-9996
4760
-9996
-9996
1102
8579
-9996
-9996
-7010
201
-9996
-9996
-7132
-5899
8501
-9996
-9996
-2166
-9996
-5132
4983
-9996
-9996
-1344
-96
-9996
-9996
-2548
8920
-9996
-2717
-9996
-9996
-4747
-1516
-3276
-9996
-1481
-9996
-1375
-9996
619
-9996
-9996
6555
-9908
-9996
-9996
5458
-3272
-5552
6418
-9996
-9996
-6156
-3964
-9996
-9996
-9996
-9996
-9996
-7745
8806
-9996
-6215
1346
8467
-9996
-3536
-9996
-9996
-9996
-9996
8814
3645
-9996
-9996
-9996
2508
3917
-9996
-5544
-5345
7520
-3943
-9996
-7477
462
-9996
-9996
-2823
7358
-9996
-9996
-9996
-9996
-6922
2121
9308
1143
-9996
2962
7650
-9996
-198
8628
-9996
-9996
-2423
5380
-9996
-7639
3988
-1207
6237
6302
-9152
101
6037
-7688
-9996
-9996
1407
-922
-5624
8330
-9996
-9996
-9996
2015
1526
-9996
-9996
3504
-9996
-9829
-9996
-9996
-3245
840
-9996
8488
-9996
-9996
-9996
-9996
-9996
8860
-9996
-9996
9422
-9996
-8822
9074
-9996
3647
-9996
6539
-9996
-970
5875
-9996
-9996
-9996
-9996
-9996
-9996
5955
-9996
-7538
-9996
-7679
-9996
-6708
-9996
-9996
-2648
5661
-9996
-9996
-5063
-9996
-4626
-9996
-9996
-9996
6297
-9996
5738
-9801
-1368
-9996
-9996
-9996
9971
-9996
-6518
-9996
-9996
-4604
-9996
-9689
7612
-9996
-651
2733
-4884
-9996
-9996
-6284
-9996
6585
4772
289
6960
-9996
-4052
-9996
-9996
-9996
-9996
-9996
-9996
-842
5831
-9996
-9996
-9996
-9996
-9996
-7279
-4749
-9996
-9996
-6576
-8438
-9996
-7506
-8878
-9996
6663
9000
734
-9996
-9996
-9996
-6523
-2288
-9996
8221
5489
-9996
6022
-2926
-9996
-5606
-9680
-9996
-4249
-1343
-6352
1020
-9996
-9996
-9996
9877
3806
-2706
-8375
-6500
2409
-8936
-9996
-9996
-9996
8529
-9996
-9996
-9996
-9996
-8105
4238
-9996
2481
-9996
-9996
9072
-5073
-9996
-9996
6633
-9996
-9996
-9996
7489
-9996
-6963
-1612
-9047
6369
-9996
-9996
796
-136
-7667
-174
4464
-233
-9996
-9996
-9996
-9996
1960
-7078
-2886
8768
5887
-9996
6959
-9996
-9996
-9996
-8963
5981
541
-9996
-9996
-9996
-9996
-9996
-3520
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-9363
-9996
-1816
-8996
2483
4801
-5192
-5923
-4610
-9996
-9996
-7131
3503
-5286
9015
-9996
-7916
-9996
-6554
877
-5333
-9996
-9996
-9996
9063
-9996
-7337
-9996
-4324
-9996
-9996
7709
-9996
-198
-9996
-971
7667
-4828
-9996
1907
-1105
-9996
-9996
-8055
-9996
15
-6889
-9996
509
-9996
4039
-9996
-9996
-3185
5431
-9996
154
-6239
-9996
-9996
2583
-9996
-9996
-9996
-9996
-1593
-9996
-2065
-9996
-6270
7777
-9625
-9996
-9996
1848
4267
1726
-5208
-9996
-9996
-1523
-9996
-9259
-9996
6857
-6761
-9996
-9996
-7558
-9996
5192
-9996
-9996
-9996
-950
-9996
-9996
-9996
-3008
-9996
3934
2114
-9996
-9996
-9996
-9996
-9996
-9996
-9715
-9996
-3826
-9996
-9996
5490
-9996
-9996
8897
-9996
8388
2117
1087
5773
7637
-9996
-9996
-9996
-9996
-7980
-9996
-9996
-9996
-7470
2722
-9996
-9996
-7734
5078
-9996
7353
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-8065
-9996
-9996
-9996
-5494
-9996
5172
-9996
3706
7063
-9996
-9996
6828
-9996
-5657
1379
-9996
-9996
-9996
1938
-9996
-9996
-9996
-166
7581
-9996
-9996
6117
821
4961
4060
-9996
-308
-5193
-3991
-2334
8953
-7601
-9996
-9996
9916
2237
-9996
-7569
-9996
-9996
-7952
-9996
-9996
-9996
-9996
-9996
2190
-9996
-9996
-9996
-5787
6690
2277
-5753
-9996
2280
-9996
-9996
3920
-3369
-9996
4045
-9996
-9996
8899
-9996
-9996
-7565
-4891
-7379
7137
-9996
-9996
6793
-9996
-8409
-9996
-5468
-9996
-7309
6852
-9996
2817
6560
8992
-3871
-9996
-9996
-9996
-9996
-3439
-4669
-9996
-9996
-9996
-4621
-6310
-9996
6017
5595
-9996
-6002
-9996
-7539
-8605
-9996
5780
-8567
-9996
-9996
-9996
6398
-9996
-7958
-9493
2949
-9996
-9996
4163
-9996
-9562
-9996
9832
-5821
9331
-5609
3447
-9996
-9996
1799
3494
-9996
-6346
-9996
-6931
-9996
-6801
-9996
5299
5378
995
-9996
-9996
3596
6310
-9996
3750
-9996
5827
5415
-9996
-9996
-9996
-9996
6165
1418
7883
-4561
-9996
-7905
1667
-7039
-1100
-9996
-9996
39
4567
-9996
7038
9624
-9996
7974
-9996
8023
-3922
-5063
3661
-9996
-9996
-9996
-9996
-9996
5315
-9996
7304
2292
-7537
-4724
2017
-9996
-9996
-7592
-9996
-9996
-9996
-8145
-1356
-9996
-9996
-5940
-9996
283
5438
-9996
-9996
-9996
-9996
4536
6749
-7874
-9996
517
-3576
-9996
-9207
2088
-9996
-621
3305
-2631
-9996
-9996
-9996
-9477
-9996
-9996
-9996
-9996
7871
-7301
5629
9309
-9996
-9996
-4709
1913
-1190
-9996
-9715
-519
-4425
-6359
-9996
-9996
-9996
-1625
-9996
-9996
7694
-9996
612
6344
-9996
-4814
-9996
4538
4315
5318
-647
-9996
-5085
9545
4248
4757
-9649
-9996
-9996
-9996
-9844
-9996
-9996
-9996
-7442
-3716
-7199
-5816
-4192
-2112
-9996
8247
-9996
-9996
4740
-5782
336
7561
-9996
9740
-9996
156
-9996
9300
9598
1677
5675
-5696
-9996
-9996
-995
-2113
-9996
-9996
1805
-9996
-9996
7555
-7821
-9499
-9996
-6620
-9996
-9996
-9996
-2243
-9996
-9996
3140
-9996
-8475
-9996
1944
-9996
-8466
-9996
-9996
-5216
-9996
-9996
5879
-9996
5616
-4354
-9996
6874
9533
8076
-9996
6917
2825
-9996
6655
-9996
-9996
6692
-9996
-9773
-9996
-9996
-9996
-1511
-619
-9996
-9996
6094
-9996
-1972
-9996
-9996
-9996
6400
-417
-9996
-6401
-9996
-5270
-9996
-9996
9673
1477
-9996
-9996
3574
-9996
2099
-9996
-9996
-9996
-9996
-8155
1149
3469
-9996
427
-9218
-372
-9996
-9996
3274
-9996
-9996
-9338
-9996
-9996
-718
-4834
-2095
8068
-9996
-9996
-9996
-4296
-9996
-9996
-7131
-9996
-9996
-9996
-7804
-9996
-9996
-5396
-109
-9946
-9996
-8620
-9996
8025
-849
-5881
-9996
5285
7643
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-9996
-8595
1857
8519
7007
3670
-8924
-9996
-9996
-9996
6261
-9996
982
220
-9996
-9996
-9996
4956
-9996
6835
-9996
6900
-6773
-9996
-9996
-4497
-6965
-6295
-9996
-9996
-4012
-35
-9996
-5255
-7015
-9996
9627
-9996
5952
3130
-8182
386
3727
-7473
3725
1490
-9996
-8005
-9992
-5669
-9992
-179
-9992
-9992
-2146
-6381
-3660
-6978
9313
-9992
-9992
7680
-9192
-9992
-9992
4308
-9992
-9992
-9992
8100
8487
3784
-9992
-9992
-6543
-9992
-9992
-9992
6578
3017
-9992
-3459
-2432
-3691
-6108
-9992
-6996
1484
-9065
-9992
-9992
-9992
-9992
-9992
-9992
719
-7270
2990
8607
-2912
-9992
935
3706
8679
-9992
-9992
-9992
-4312
-9992
8012
-2014
-9992
-9992
-9992
214
-9992
-9992
-8600
1110
7772
7276
-9992
7324
-9992
5907
-9992
-9992
-9992
3545
-9992
-9992
5044
2459
-9992
-9992
-9992
9891
-9992
-9992
-9992
-9992
9366
-9992
641
-9992
9072
-9992
-9992
-9992
3807
1526
-9992
-9992
-9992
-9992
-9992
6039
-9992
-9992
-9992
-9992
1146
-9992
-2481
6364
-9576
9596
-9992
6253
1702
-9992
-9992
-9992
-9992
-9992
-8605
-9992
-9992
-1051
-4216
-1267
-9992
9631
-9992
-9992
-9992
-2204
-9992
696
8741
-9992
-9992
5830
-9992
-9992
-4056
-9992
-2035
8842
-9992
-5608
5477
-9992
-5020
-1667
5280
-9992
-9847
5930
-9992
-9992
-4188
-9992
-8025
-6610
-9992
1187
-8020
-9992
-7418
-9992
-9992
-9992
-9992
5376
8319
-9992
4764
1726
-9992
-9992
-9992
4787
1011
-2944
-4296
-7951
-9992
-9992
-5404
-5736
-1013
-9992
7038
-9992
-8030
4683
-5765
-9992
-1119
7220
5966
9940
-9992
8150
-9992
-6118
3611
7162
-9992
-9992
-8101
-9992
-9992
8616
-9992
-9992
1209
-9992
-169
-9992
7241
-9992
-9992
-9992
-1155
5438
-2450
-9107
8727
-9992
-9992
-9992
-9992
-3271
-9992
-9057
-9992
1051
-2536
-9992
-1130
-9992
-9992
-9992
-9992
-9992
460
5853
2631
-9314
-9820
-9992
-4609
4897
5160
-1138
-731
-7690
-4837
-9992
-2630
-9992
-9992
-9992
6487
-9992
-9992
-9992
-9992
-698
-9992
-9992
4285
-9992
-9992
-9992
-9992
-5615
-2414
-9992
-9992
-9992
-9992
-9992
-9992
-7683
-9992
-9992
-5668
-9992
-5035
-4559
-9992
-9992
-8635
-330
-164
-9907
-9992
-6929
779
-9992
-9992
-9992
2877
-9992
-2759
4010
-9992
-5070
-9992
-6887
-9992
-9992
3830
2249
-9771
-9992
160
-9992
-9992
-9989
-9992
-9992
-8781
-500
1790
1119
-9992
-9992
-7008
8599
-9992
-9992
-9992
8416
-9992
3904
5583
-9992
-9992
9151
2366
-6490
1511
-9992
6971
-9992
8750
1848
-9992
-9992
-6136
-9992
7849
-9992
6364
-9992
1928
5942
-9992
-9992
-8642
-9992
9575
9620
6173
-2467
-9302
-9992
-9992
-9992
2781
-9992
-1979
3757
1209
-9992
-3296
-7387
-9992
-5581
6358
-9992
-9992
7374
-9992
-3931
-8426
-9992
-1398
-9992
-9992
-9992
2306
-9992
9189
-9992
-9992
3748
-2238
-4781
-9992
8804
-2989
-9992
-9992
-1766
-6507
387
-530
-7536
-9992
7529
-8565
-9992
6321
-8426
-9992
994
-4893
-9992
3419
4854
-9992
3031
-9992
1016
-9992
-9992
3172
-3846
-6409
5938
-2752
-9992
8357
758
-9992
-9992
-9992
4982
2921
6842
-9992
-9992
-9992
6347
-1779
-9992
-9992
-8387
-9992
1840
9532
-9992
-9992
5398
-6666
-9992
-9992
7580
-9992
-9992
-9992
-9992
-9992
-6670
-9992
-9992
6542
-9992
9120
-9992
-9992
-9992
-3813
-9992
-4792
-5921
918
-9073
-4286
-9992
1152
-9600
-9992
-9992
-8143
-9992
-9992
-9992
-9992
3134
6863
-9992
-7648
-9992
5826
836
6769
-5653
-9992
-1637
-1633
-9992
-5394
-9992
-9992
-3135
-2477
-9992
-6546
-9992
-9992
-9992
-5308
6495
-9992
-9992
-8446
-5630
4062
-9992
-9992
549
-9992
-9992
-6181
-9992
-9992
-9992
3018
-6881
24
2493
4034
3977
9771
-9234
-8724
-9992
-6905
-7007
-9992
-860
-9992
-9992
9486
5665
-9992
-9992
-9992
-2772
3951
1370
-9992
-9992
-9992
-9992
-9581
-9992
-9992
7566
-9992
-9992
9910
-9992
-9992
4969
-9992
-592
-9992
7564
2205
-9992
-9992
-9992
-5766
-9992
-4542
-8717
-9992
-6489
7281
6999
-9992
-9992
-9992
-9992
-9992
-9992
-9992
-9992
-9998
-9998
-9998
5624
-2014
-9998
-9998
-9998
-9998
-8262
-9998
-9998
-9998
-9998
6152
-9998
-7338
-9998
554
-9998
403
-1501
-9998
7073
-9998
537
-5597
-9998
2836
-9998
-9998
-8185
-3861
-9998
995
3689
5120
-5241
-9171
9231
7331
-9998
-9998
3796
-5018
-9998
-9998
9770
-5085
276
-9998
-9998
-9998
2143
-9998
804
-4026
-9998
-9998
-9998
-9998
7066
-9998
-9998
-9560
8671
7885
-9306
-9998
-6463
5872
5966
757
-1720
-9998
2503
-9998
-9998
-6763
-9385
-86
-7900
-9998
-9998
-2635
-9998
-2930
-9998
-9998
-9998
-9625
-1595
-9998
-9998
-4339
-9998
-9998
-4070
1636
-2231
6534
-9998
-9998
-9998
-9998
-9998
-4183
-9998
8685
-9998
-9998
2702
-8824
-9998
-4009
-9998
-9998
-9998
-1293
8152
-3389
-9998
-9998
-9998
-9998
-8032
-9998
-7574
-9998
611
-41
1246
787
-9998
-7686
-9998
-9998
-3877
-9998
7203
-9998
-7857
-4233
4357
4553
3262
-9998
7492
8597
-9998
-4968
-9998
-9998
9015
4455
3868
-9998
-9998
-9998
-2690
-9998
-9873
6066
-6633
-9998
-9998
-9998
-9998
-9998
-9998
-9998
1641
-9998
-9998
2313
-7740
-9998
-2816
-9998
2804
-9998
-5818
3670
-8633
8109
2044
4521
5288
4593
-9998
-9998
-9998
2008
2373
8055
-9998
-2704
-9998
-9998
-8518
-2361
6536
-9998
-9495
6404
2078
-5630
3115
1604
3233
-9998
-6234
4585
-9998
4465
-9998
-9998
-6622
-8448
-9998
5506
-9998
6908
-230
-9998
-305
-9998
-2375
-9998
-9007
-9998
-9998
5388
9221
5191
-7291
6248
5321
3271
5156
6562
7504
-9998
-9998
-5117
-4065
9703
-509
-9998
-9998
-9998
-9998
-8835
-9998
7799
-9998
-6916
-9998
-9998
4359
-6484
1856
-2743
-5942
-9998
-9998
-9998
-3759
-9998
-3440
-2763
-9998
9097
-1250
-9998
-7992
6773
-9998
-9998
-9998
-9998
1293
-9998
-5417
7871
-9998
-9998
-4907
-9998
2695
4225
-698
-2334
-9998
-9998
-9998
-9998
-1027
-9998
-1922
2180
-9157
-1440
-9998
2905
-9998
1375
-3936
-6396
-4920
4534
4702
7105
-9998
-9998
1713
8243
-9998
8780
-9998
-9998
340
665
5191
-9325
-5883
4052
-9998
-9998
-9998
1261
-9998
-2893
-9998
-9998
6942
9033
-9998
4924
-9998
-9998
8529
-756
7345
-9998
-2037
-9998
68
6597
-7701
-9998
-9998
1428
-336
9318
-9998
3986
-2159
8135
-9998
-3099
-9998
8199
581
-9998
-9998
-9998
-9998
-9998
-9998
-2462
-3736
4486
-2225
-9998
-9389
-9998
-3018
-9998
-9998
3231
-9998
5678
-5327
-9998
602
-328
-9998
3087
-9998
-9998
3491
-9998
3659
-9998
-9998
-9998
-8281
-9998
3108
-9998
-9112
-9998
-9998
-9998
9921
-9998
-8212
-9998
-4428
-4404
-9998
-9998
4858
-9998
-9998
9539
-9998
-9998
4983
8440
-1277
-9998
-6076
-5000
-4951
-9998
-9998
-1938
-9998
8337
-9998
-5881
7970
4315
-9998
-4448
-2920
-8036
3854
201
-9998
-9998
-9998
6391
-9998
-9998
7480
3651
-9998
-1730
-9998
5395
-5733
-9998
-324
8326
5109
-9998
-9998
3618
-9998
-9998
-9998
9183
-9998
9822
-9998
-8577
-9998
-5160
-9998
-449
8989
-9998
-4746
-9998
3742
-9998
-9998
-9388
-9998
-2352
-3735
722
-9998
7070
3714
-9998
-9998
-9998
-9998
9480
-4119
-8492
1517
8986
-9998
-9998
6079
-9998
-151
4495
-9998
-6146
-9998
-9998
-9998
7329
8041
-9956
1008
-2692
-7745
-9998
5351
-9795
-9998
9719
-9998
7219
9454
-9998
-2997
-9998
8795
-9998
-9998
-9998
4204
-1148
-1009
-9998
-4261
-9952
-552
-9998
4427
-267
-9998
-6492
-6664
-3711
-9998
-2938
3742
5379
-9507
4983
-9998
-9998
-9998
-9998
7808
-7244
-2580
7837
1006
-9998
-9998
-9998
2710
-1242
9899
-5225
436
-9998
3836
-2379
-9998
-8692
-756
-7908
-9998
3648
-9998
7994
5770
-3931
-7748
-8671
-6244
6469
-9998
-9998
-9998
-9998
-9266
-9998
-9998
-9998
0
-9998
-9998
7983
-9998
2697
-2659
-9998
4676
-1762
-9998
3454
403
-9998
-7232
-9998
-9998
729
-9998
-1183
-4789
-9998
-1217
9239
8258
-8158
-9192
9983
5923
-9998
1077
-1773
8108
-9998
6129
-9998
2
-9998
-2423
-9998
-9998
-9998
-4149
-5844
-9998
-9998
5747
-3601
-4417
6464
-9998
-9998
-9998
-9998
9297
-8548
-9998
-9998
-9998
6616
8704
-1492
7237
-9998
-7205
-2659
-9998
-1396
-9228
-9998
-9998
-9998
-9998
-9998
2747
-9998
-617
-8597
-8968
7569
192
-9998
3633
-4783
-9998
5402
-6007
-9998
-6300
-9998
-9998
-9998
-9998
6631
2715
4333
6413
-9998
-9998
-9998
-9998
-910
1781
-9998
-9998
-3654
-370
-9998
-9998
7052
-9998
-9998
1266
181
-2212
9110
5986
-7948
-9998
-9998
-9998
-9998
5809
-9998
-9998
7891
-9998
8711
1330
-8762
-9998
-9998
-5870
-9998
-9998
-9998
4819
-2093
-1057
3921
-9998
-9998
7454
9350
6947
-9998
-9998
-9998
-9998
-9998
-9998
-9998
-9998
-2460
-876
-9231
```


:::
