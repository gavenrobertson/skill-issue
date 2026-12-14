---
title: Ready Lists and Priority Bitmaps
summary: The data structures inside a scheduler - one ready list per priority, a bitmap of non-empty priorities with count-leading-zeros for O(1) selection, round-robin rotation within a priority, time slicing on the tick, and how FreeRTOS, Zephyr and uC/OS organize them.
---

## The question the scheduler answers

Every time something happens (a tick, a semaphore given, a task blocking), the kernel must answer one
question: **which ready task has the highest priority?** It answers it thousands of times per second, often
with interrupts masked, so the answer must be fast and, more importantly, take a **bounded** time that
doesn't grow with the number of tasks. "Scan all tasks" is O(n) and is out.

## One ready list per priority

The standard structure is an array with one list per priority level. Each list holds the ready tasks of that
priority, in order. In FreeRTOS this is `pxReadyTasksLists[configMAX_PRIORITIES]`, an array of doubly linked
lists, plus a variable `uxTopReadyPriority` that remembers the highest priority that may have ready tasks.

Making a task ready is O(1): append it to the list of its priority. Blocking it is O(1): unlink it (the list
nodes are embedded in the TCB, so no search and no allocation is needed). The remaining problem is finding
the highest non-empty list without scanning all of them.

## The priority bitmap

Keep one bit per priority: bit `p` is 1 exactly when list `p` is non-empty. With 32 priorities that's one
32-bit word, and the highest non-empty priority is the position of the **most significant set bit**:

```text
priorities with ready tasks: 0 (idle), 3, 7
bitmap  = 0b0000'0000'0000'0000'0000'0000'1000'1001  (bits 7, 3, 0)
countl_zero(bitmap) = 24       highest = 31 - 24 = 7
```

ARMv7-M cores (Cortex-M3 and up) compute count-leading-zeros in **one instruction**, `CLZ`. FreeRTOS uses
exactly this when `configUSE_PORT_OPTIMISED_TASK_SELECTION` is 1 (which limits the port to 32 priorities):

```c
#define portRECORD_READY_PRIORITY(prio, ready)  ((ready) |= (1UL << (prio)))
#define portRESET_READY_PRIORITY(prio, ready)   ((ready) &= ~(1UL << (prio)))
#define portGET_HIGHEST_PRIORITY(top, ready)    ((top) = (31UL - (uint32_t)__builtin_clz(ready)))
```

Cortex-M0/M0+ (ARMv6-M) have no `CLZ`, so their ports use the generic method: start from
`uxTopReadyPriority` and walk down until a non-empty list is found.

In C++20, `std::countl_zero` from `<bit>` compiles to `CLZ` on targets that have it (and to `LZCNT` or `BSR`
on x86), so the same code is portable:

```cpp run
#include <array>
#include <bit>
#include <cstdint>
#include <cstdio>
#include <deque>
#include <string>

class ReadyQueue {
public:
    void make_ready(const std::string& task, unsigned prio) {
        lists_[prio].push_back(task);
        bitmap_ |= 1u << prio;
    }
    void remove_head(unsigned prio) {
        lists_[prio].pop_front();
        if (lists_[prio].empty()) bitmap_ &= ~(1u << prio);   // keep the bitmap exact
    }
    // O(1): no loop over priorities, no loop over tasks.
    const std::string* highest(unsigned& prio) const {
        if (bitmap_ == 0) return nullptr;
        prio = 31u - static_cast<unsigned>(std::countl_zero(bitmap_));
        return &lists_[prio].front();
    }
    std::uint32_t bitmap() const { return bitmap_; }

private:
    std::array<std::deque<std::string>, 32> lists_;
    std::uint32_t bitmap_ = 0;
};

int main() {
    ReadyQueue rq;
    rq.make_ready("idle", 0);
    rq.make_ready("logger", 3);
    rq.make_ready("control", 7);
    rq.make_ready("comms", 3);
    unsigned p = 0;
    std::printf("bitmap 0x%08X\n", static_cast<unsigned>(rq.bitmap()));
    for (int i = 0; i < 4; ++i) {
        const std::string* t = rq.highest(p);
        std::printf("run %-8s (priority %u)\n", t->c_str(), p);
        rq.remove_head(p);   // pretend it blocked
    }
    std::printf("bitmap 0x%08X\n", static_cast<unsigned>(rq.bitmap()));
}
```

```output
bitmap 0x00000089
run control  (priority 7)
run logger   (priority 3)
run comms    (priority 3)
run idle     (priority 0)
bitmap 0x00000000
```

For more than 32 priorities, use **two levels**: a group word says which groups of 32 priorities have any
ready task, and one word per group says which priorities within it. Two `CLZ`s find the answer for 1024
priorities. The classic uC/OS-II kernel used the same idea at a smaller scale: 64 priorities as an 8 x 8
table (`OSRdyGrp` and `OSRdyTbl[]`) with a 256-entry lookup table instead of a `CLZ` instruction.

## Round-robin within a priority

Several ready tasks can share a priority. The list keeps them in order; the head runs. Two events rotate the
list:

- **yield** (`taskYIELD()`, `k_yield()`): the running task moves itself to the back of its list, so its
  peers get a turn. If it's alone, it keeps running.
- **time slicing**: on each tick, if the running task's list has other tasks, the kernel rotates the list so
  the next one runs. FreeRTOS does this when `configUSE_TIME_SLICING` is 1 (the default), with a slice of one
  tick; Zephyr has `CONFIG_TIMESLICING` with a configurable slice length.

Time slicing never helps lower priorities: a busy task at priority 5 shares the CPU only with other tasks at
priority 5.

> **Note:** FreeRTOS implements the rotation inside the list itself: each list has an index pointer, and
> selecting a task advances it to the next entry, so repeated selections cycle through equal-priority tasks.
> The effect is the round-robin described here.

## Other organizations

Zephyr lets you pick the ready queue implementation at build time: a simple ordered doubly linked list
(fastest for a handful of threads), a red-black tree (scales to many threads), or the "multi-queue": an
array of per-priority lists with a bitmap, as above. Linux's old O(1) scheduler used the same bitmap idea
with 140 priority levels. The principle is the same everywhere: **trade a little memory (one list head and
one bit per priority) for constant-time selection.**

:::quiz
The ready bitmap is `0x00010024`. Which priority runs (larger is higher)?

- [ ] 2
- [ ] 5
- [x] 16
- [ ] 31

Bits 16, 5 and 2 are set. `countl_zero(0x00010024)` is 15, and `31 - 15 = 16`.
:::

:::quiz
Task A (priority 4) is running; B and C (priority 4) and D (priority 2) are ready. Time slicing is on, and
none of them blocks. In what order do the next four ticks' tasks run?

- [ ] B, C, D, A
- [x] B, C, A, B
- [ ] A, A, A, A
- [ ] B, D, C, A

Time slicing rotates among the three priority-4 tasks. D never runs while any of them is ready.
:::

:::exercise Highest ready priority {easy}
Maintain a 32-bit ready bitmap and answer "highest priority" queries in O(1) with **count-leading-zeros**.

**Input:** commands `ready P` (priority `P`, 0-31, has a ready task: set its bit), `empty P` (clear its
bit) and `top`.

**Output:** for each `top`, `top P` with the highest priority whose bit is set, or `top none`. Also, after
every `ready` or `empty`, print `bitmap 0xXXXXXXXX` (8 uppercase hex digits).

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    std::uint32_t bitmap = 0;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "top") {
            std::cout << "top none\n";
            continue;
        }
        unsigned p;
        std::cin >> p;
    }
    (void)bitmap;
}
```

```cpp solution
#include <bit>
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

int main() {
    std::uint32_t bitmap = 0;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "top") {
            if (bitmap == 0) std::printf("top none\n");
            else std::printf("top %d\n", 31 - std::countl_zero(bitmap));
            continue;
        }
        unsigned p;
        std::cin >> p;
        if (cmd == "ready") bitmap |= 1u << p;
        else if (cmd == "empty") bitmap &= ~(1u << p);
        std::printf("bitmap 0x%08X\n", static_cast<unsigned>(bitmap));
    }
}
```

```hint
`#include <bit>` and use `31 - std::countl_zero(bitmap)`. It returns 32 for a zero bitmap, so check for
zero first.
```

```stdin
top
ready 0
ready 5
ready 3
top
empty 5
top
ready 31
top
empty 31
empty 3
empty 0
top
```

```expected
top none
bitmap 0x00000001
bitmap 0x00000021
bitmap 0x00000029
top 5
bitmap 0x00000009
top 3
bitmap 0x80000009
top 31
bitmap 0x00000009
bitmap 0x00000001
bitmap 0x00000000
top none
```

```stdin
ready 17
empty 17
empty 17
top
ready 1
top
```

```expected hidden
bitmap 0x00020000
bitmap 0x00000000
bitmap 0x00000000
top none
bitmap 0x00000002
top 1
```

```checks
must countl_zero|__builtin_clz|bit_width :: Find the highest set bit with count-leading-zeros (std::countl_zero).
mustnot for\s*\( :: No loops over the priorities: one bitmap operation answers the query.
```
:::

:::exercise Ready lists with time slicing {medium}
Implement a scheduler's ready structure: one FIFO list per priority (0-31, larger is higher), a bitmap of
non-empty lists, and time slicing.

**Model:** the running task is always the **head** of the highest non-empty list (it stays in its list
while running). If every list is empty, `idle` runs.

**Commands:**

- `add NAME PRIO`: a new task is appended to the back of its list.
- `block NAME`: the task leaves its list (it may be anywhere in it).
- `unblock NAME`: a blocked task is appended to the back of its list.
- `prio NAME P`: change a task's priority. If it is ready, it leaves its list and is appended to the back of
  the new one; if it is blocked, it will join the new list when unblocked.
- `yield`: the running task (if any) moves from the head to the back of its list.
- `tick`: time slicing: the list of the running task is rotated (head to back) if it has more than one task.
  Then print `tick T: NAME` with the tick number (from 1) and the task now running.

After every command other than `tick`, if the running task changed, print `-> NAME`. Commands always refer
to existing tasks in a valid state.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
    }
}
```

```cpp solution
#include <array>
#include <bit>
#include <cstdint>
#include <deque>
#include <iostream>
#include <map>
#include <string>

std::array<std::deque<std::string>, 32> lists;
std::uint32_t bitmap = 0;
std::map<std::string, unsigned> priority;

void append(const std::string& name) {
    unsigned p = priority[name];
    lists[p].push_back(name);
    bitmap |= 1u << p;
}

void remove(const std::string& name) {
    unsigned p = priority[name];
    auto& l = lists[p];
    for (auto it = l.begin(); it != l.end(); ++it)
        if (*it == name) { l.erase(it); break; }
    if (l.empty()) bitmap &= ~(1u << p);
}

bool isReady(const std::string& name) {
    for (const std::string& n : lists[priority[name]])
        if (n == name) return true;
    return false;
}

std::string running() {
    if (bitmap == 0) return "idle";
    return lists[31u - static_cast<unsigned>(std::countl_zero(bitmap))].front();
}

void rotateTop() {
    if (bitmap == 0) return;
    auto& l = lists[31u - static_cast<unsigned>(std::countl_zero(bitmap))];
    if (l.size() > 1) {
        l.push_back(l.front());
        l.pop_front();
    }
}

int main() {
    std::string cmd, name;
    int ticks = 0;
    std::string current = "idle";
    while (std::cin >> cmd) {
        if (cmd == "add") {
            unsigned p;
            std::cin >> name >> p;
            priority[name] = p;
            append(name);
        } else if (cmd == "block") {
            std::cin >> name;
            remove(name);
        } else if (cmd == "unblock") {
            std::cin >> name;
            append(name);
        } else if (cmd == "prio") {
            unsigned p;
            std::cin >> name >> p;
            bool ready = isReady(name);
            if (ready) remove(name);
            priority[name] = p;
            if (ready) append(name);
        } else if (cmd == "yield") {
            rotateTop();
        } else if (cmd == "tick") {
            rotateTop();
            current = running();
            std::cout << "tick " << ++ticks << ": " << current << '\n';
            continue;
        }
        if (running() != current) {
            current = running();
            std::cout << "-> " << current << '\n';
        }
    }
}
```

```hint
Because the running task is the head of the highest list, `yield` and the time-slice rotation are the same
operation: rotate the highest non-empty list by one.
```

```stdin
add a 2
add b 2
add c 1
tick
tick
tick
block a
tick
block b
tick
add d 5
unblock a
tick
block d
tick
tick
```

```expected
-> a
tick 1: b
tick 2: a
tick 3: b
tick 4: b
-> c
tick 5: c
-> d
tick 6: d
-> a
tick 7: a
tick 8: a
```

```stdin
add x 1
add y 3
prio x 4
tick
block x
prio x 0
yield
tick
unblock x
tick
block y
tick
block x
tick
```

```expected hidden
-> x
-> y
-> x
tick 1: x
-> y
tick 2: y
tick 3: y
-> x
tick 4: x
-> idle
tick 5: idle
```
:::

:::exercise Two-level priority bitmap {hard}
Scale the bitmap to **1024 priorities** (0-1023, larger is higher) with two levels: a 32-bit group word
whose bit `g` says that group `g` (priorities `32g` to `32g + 31`) has any bit set, and 32 words for the
groups. Every query must take a constant number of operations (count-leading-zeros on at most two words
for `top`, at most three for `below`).

**Commands:**

- `set P`, `clear P`: mark priority `P` as having (or not having) ready tasks. Setting a set bit or clearing
  a clear bit changes nothing.
- `top`: print the highest set priority, or `none`.
- `below P`: print the highest set priority **strictly less** than `P` (0 to 1024), or `none`. (A scheduler
  uses this to find the next candidate when the top one is excluded.)
- `count`: print how many priorities are set (keep a counter; don't scan).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "top" || cmd == "count") { std::cout << "none\n"; continue; }
        int p;
        std::cin >> p;
        if (cmd == "below") std::cout << "none\n";
    }
}
```

```cpp solution
#include <array>
#include <bit>
#include <cstdint>
#include <iostream>
#include <string>

class PriorityBitmap {
public:
    void set(unsigned p) {
        std::uint32_t bit = 1u << (p % 32);
        if (words_[p / 32] & bit) return;
        words_[p / 32] |= bit;
        groups_ |= 1u << (p / 32);
        ++count_;
    }
    void clear(unsigned p) {
        std::uint32_t bit = 1u << (p % 32);
        if (!(words_[p / 32] & bit)) return;
        words_[p / 32] &= ~bit;
        if (words_[p / 32] == 0) groups_ &= ~(1u << (p / 32));
        --count_;
    }
    int top() const { return highestIn(groups_); }
    int below(unsigned p) const {
        if (p == 0) return -1;
        unsigned limit = p - 1;   // highest allowed priority
        unsigned g = limit / 32, bit = limit % 32;
        std::uint32_t mask = bit == 31 ? 0xFFFFFFFFu : ((1u << (bit + 1)) - 1u);
        std::uint32_t inGroup = words_[g] & mask;
        if (inGroup) return static_cast<int>(32 * g + 31u - static_cast<unsigned>(std::countl_zero(inGroup)));
        std::uint32_t lowerGroups = g == 0 ? 0u : groups_ & ((1u << g) - 1u);
        return highestIn(lowerGroups);
    }
    unsigned count() const { return count_; }

private:
    int highestIn(std::uint32_t groupMask) const {
        if (groupMask == 0) return -1;
        unsigned g = 31u - static_cast<unsigned>(std::countl_zero(groupMask));
        return static_cast<int>(32 * g + 31u - static_cast<unsigned>(std::countl_zero(words_[g])));
    }
    std::array<std::uint32_t, 32> words_{};
    std::uint32_t groups_ = 0;
    unsigned count_ = 0;
};

void print(int v) {
    if (v < 0) std::cout << "none\n";
    else std::cout << v << '\n';
}

int main() {
    PriorityBitmap bm;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "top") { print(bm.top()); continue; }
        if (cmd == "count") { std::cout << bm.count() << '\n'; continue; }
        unsigned p;
        std::cin >> p;
        if (cmd == "set") bm.set(p);
        else if (cmd == "clear") bm.clear(p);
        else if (cmd == "below") print(bm.below(p));
    }
}
```

```hint
`top`: find the highest set group with one `countl_zero` on the group word, then the highest bit in that
group's word with a second one.
```

```hint
`below P`: look at `P - 1`'s group first, masking off the bits above `P - 1`. If nothing is left there, mask
the group word to the groups below and fall back to the `top` method on that mask.
```

```stdin
top
set 5
set 700
set 31
set 32
top
below 700
below 32
below 6
below 5
count
clear 700
clear 700
top
count
```

```expected
none
700
32
31
5
none
4
32
3
```

```stdin
set 1023
set 0
below 1024
below 1023
below 1
below 0
clear 1023
top
clear 0
top
below 1024
count
```

```expected
1023
0
0
none
0
none
none
0
```

```stdin
set 237
set 714
clear 558
clear 796
set 719
clear 22
below 33
set 694
clear 30
set 491
clear 332
clear 383
clear 691
clear 939
clear 626
set 242
set 507
set 451
clear 985
clear 720
top
clear 998
below 13
clear 514
clear 166
below 603
set 168
set 528
set 183
clear 475
set 28
set 392
clear 745
clear 176
clear 815
set 600
clear 674
below 888
set 996
clear 153
clear 632
clear 609
set 978
set 639
below 523
set 447
clear 768
clear 522
set 777
set 269
clear 691
set 484
below 376
clear 93
set 482
clear 963
below 267
clear 817
set 171
clear 328
clear 327
clear 953
clear 418
set 727
set 901
set 307
clear 100
top
clear 458
clear 691
set 692
set 815
set 889
clear 868
clear 280
top
clear 627
set 756
clear 5
set 757
top
below 75
top
set 269
count
set 846
set 658
clear 620
clear 575
clear 151
clear 889
set 593
clear 284
clear 365
clear 77
set 719
set 351
clear 304
set 294
set 1017
set 472
clear 497
set 462
clear 572
set 346
count
top
set 915
clear 125
set 177
set 591
set 221
clear 29
clear 453
top
set 981
clear 726
set 201
set 59
clear 609
clear 351
clear 569
clear 693
set 147
top
clear 718
clear 554
clear 261
clear 1003
clear 285
clear 450
clear 709
clear 555
clear 992
set 784
set 713
set 193
set 341
below 605
set 415
set 30
clear 442
set 342
clear 416
set 234
top
set 752
clear 533
clear 987
clear 560
clear 986
set 18
set 466
clear 966
set 953
clear 690
clear 202
set 316
set 570
clear 614
clear 552
clear 13
clear 152
clear 436
set 76
clear 1013
clear 168
clear 125
clear 23
set 751
set 461
set 621
clear 366
set 565
set 408
top
set 602
clear 301
below 739
top
below 175
set 363
set 968
clear 594
clear 829
set 263
set 623
count
set 747
set 1008
set 229
top
set 412
set 624
set 569
top
set 908
top
top
clear 142
set 703
below 488
clear 10
count
set 744
set 630
set 93
clear 410
set 437
set 320
set 350
set 288
set 600
clear 144
clear 795
set 74
set 460
clear 332
clear 33
set 692
set 747
below 67
clear 403
set 997
set 132
top
below 28
clear 227
clear 125
set 378
clear 214
below 813
clear 255
clear 308
below 603
set 266
clear 704
set 13
set 740
clear 631
set 176
set 356
top
top
clear 145
set 811
clear 991
set 256
clear 20
clear 573
set 601
set 50
set 369
set 67
set 635
top
top
clear 836
set 848
clear 796
clear 133
below 846
clear 970
set 132
clear 97
clear 382
set 438
below 618
set 823
clear 689
clear 522
clear 402
set 582
set 498
clear 711
set 110
clear 661
clear 564
set 732
clear 748
clear 55
top
clear 853
below 427
set 661
set 75
set 890
set 329
set 93
clear 256
clear 178
clear 818
clear 645
set 495
clear 620
clear 907
set 836
clear 319
clear 265
set 272
clear 837
clear 994
clear 9
set 563
set 631
top
set 563
set 634
clear 462
clear 905
set 742
count
set 935
clear 67
clear 49
below 582
top
top
set 712
clear 227
set 887
clear 49
set 426
clear 940
clear 314
clear 839
set 266
clear 638
set 435
set 963
set 961
clear 755
clear 790
clear 91
clear 456
set 446
set 468
clear 468
clear 688
set 342
set 180
clear 501
set 52
set 30
set 497
clear 723
clear 329
clear 492
set 716
clear 809
set 858
set 381
clear 982
set 155
clear 535
clear 948
set 857
clear 658
set 777
set 32
clear 297
below 885
clear 867
set 669
clear 189
below 212
clear 196
set 123
clear 167
clear 138
count
set 410
clear 104
clear 869
clear 788
clear 882
top
set 522
clear 251
clear 337
below 935
set 410
clear 880
count
top
set 695
set 659
set 492
clear 366
clear 319
clear 91
set 435
count
clear 533
set 429
top
clear 912
set 323
set 189
set 916
set 755
set 289
set 261
set 251
clear 258
set 975
set 940
clear 488
clear 420
set 555
set 357
clear 915
below 487
set 322
clear 788
clear 799
set 633
clear 900
clear 11
set 623
clear 140
clear 743
clear 260
clear 331
top
set 606
clear 934
clear 468
top
clear 939
clear 705
set 53
set 427
set 135
clear 75
set 544
set 904
top
below 753
top
below 40
set 842
clear 410
top
top
clear 486
count
set 900
set 1011
clear 828
set 0
clear 718
set 461
clear 289
set 118
set 354
clear 315
set 709
below 444
clear 704
clear 15
clear 242
top
set 359
clear 363
below 950
set 345
set 469
top
clear 409
clear 671
set 614
clear 416
set 479
set 64
set 909
clear 313
clear 421
clear 658
clear 11
set 704
count
clear 903
set 27
clear 110
below 595
clear 245
set 1005
set 974
clear 915
set 505
clear 149
clear 813
clear 209
set 427
clear 1000
clear 0
below 914
clear 46
clear 252
set 381
set 669
clear 574
clear 383
clear 64
clear 320
set 67
clear 248
set 96
set 29
clear 461
set 332
clear 541
set 99
set 830
clear 650
clear 943
clear 186
clear 443
set 547
top
clear 499
set 780
clear 344
clear 435
set 905
set 421
clear 420
set 981
clear 967
set 907
set 454
set 730
clear 509
clear 1019
clear 377
set 40
clear 465
set 700
clear 546
below 654
set 43
top
set 36
set 235
clear 601
set 90
clear 765
clear 48
clear 866
top
clear 182
set 863
set 534
clear 1017
set 1016
below 628
set 315
set 236
clear 3
set 466
below 273
set 37
clear 416
clear 8
clear 329
set 396
clear 977
clear 547
set 93
clear 952
clear 678
clear 948
set 173
set 355
top
set 457
clear 641
clear 366
set 856
clear 199
clear 231
top
set 535
clear 198
set 443
clear 615
set 187
count
count
set 220
below 402
set 218
clear 384
set 126
clear 989
clear 273
clear 104
set 18
clear 395
clear 129
clear 828
set 283
set 972
clear 1020
set 698
set 125
set 603
top
set 383
top
clear 591
clear 139
set 721
top
clear 723
clear 345
set 897
top
clear 606
clear 913
clear 113
clear 869
clear 612
set 996
clear 859
set 469
count
set 641
clear 67
clear 88
top
clear 271
set 103
clear 66
set 319
set 908
set 265
count
set 982
clear 756
count
set 162
clear 502
below 483
clear 809
set 566
set 724
set 210
set 13
clear 345
set 449
set 829
clear 490
set 317
clear 965
set 292
set 242
set 284
set 508
clear 656
top
clear 722
clear 293
clear 772
clear 457
set 676
clear 268
clear 334
clear 276
clear 931
clear 9
below 667
below 468
set 737
top
set 173
clear 149
clear 526
clear 635
clear 903
clear 875
below 564
count
set 428
clear 743
set 161
set 816
set 904
below 249
set 980
clear 208
clear 17
clear 158
set 448
set 90
set 782
clear 102
set 762
clear 809
top
set 331
set 667
below 306
set 599
clear 563
set 542
clear 61
below 349
set 227
clear 616
clear 373
set 65
set 567
clear 469
clear 226
set 176
clear 109
set 519
set 224
top
set 85
clear 807
clear 622
set 303
set 598
set 347
set 717
set 338
clear 534
clear 833
set 774
clear 0
set 984
top
set 359
clear 586
clear 849
below 689
top
clear 188
set 683
clear 762
clear 362
set 955
clear 595
below 57
set 376
below 506
set 460
clear 152
clear 8
set 246
set 96
set 922
below 770
set 587
clear 796
clear 927
clear 69
clear 360
clear 569
clear 49
set 501
clear 397
top
set 22
clear 288
set 835
clear 610
set 92
below 556
top
clear 275
clear 847
below 833
top
clear 227
set 975
clear 822
top
clear 746
set 857
clear 550
top
set 715
clear 372
set 55
set 207
clear 510
set 906
clear 985
clear 672
top
top
set 745
clear 959
clear 243
top
set 109
set 320
set 371
clear 451
clear 728
set 387
set 512
clear 223
set 466
set 12
clear 741
clear 499
clear 872
set 524
clear 745
clear 211
clear 42
clear 384
clear 374
below 739
clear 806
set 257
clear 864
count
clear 603
set 153
set 267
clear 551
set 952
set 953
set 415
top
clear 625
below 712
set 722
clear 471
set 378
set 115
clear 125
clear 1011
below 577
clear 651
clear 324
set 936
set 432
clear 104
top
set 557
clear 615
set 170
clear 973
set 76
set 281
set 466
set 898
clear 867
clear 105
top
set 122
clear 990
set 851
clear 398
set 939
clear 627
set 886
set 431
clear 591
set 569
clear 685
clear 638
top
clear 799
clear 510
set 112
clear 34
clear 671
set 412
set 230
set 808
clear 760
below 607
clear 921
clear 825
set 164
count
clear 154
set 766
clear 292
set 360
set 120
set 397
set 224
set 281
set 999
set 544
top
clear 476
set 632
clear 346
set 465
set 1013
clear 683
set 84
set 806
below 740
top
set 413
set 109
clear 999
set 333
set 391
top
clear 1012
set 830
below 615
set 264
set 464
top
clear 151
clear 543
clear 189
below 447
set 476
clear 938
clear 949
set 794
set 393
top
clear 238
top
clear 1020
set 620
set 592
clear 616
below 459
clear 761
clear 369
set 404
clear 702
set 727
set 771
clear 852
set 321
clear 691
clear 543
set 748
set 241
clear 758
set 537
set 699
set 869
top
set 388
clear 109
set 834
clear 431
set 130
clear 761
count
count
set 311
set 165
set 504
clear 868
below 579
clear 776
clear 728
set 314
below 645
set 521
set 998
set 399
clear 683
set 240
set 331
top
count
set 811
set 458
set 502
set 309
clear 910
set 730
set 11
clear 898
set 33
set 15
set 736
clear 226
set 184
set 452
set 155
clear 730
set 174
clear 313
top
set 460
set 553
set 366
set 525
set 153
set 855
top
clear 671
set 511
top
clear 290
clear 801
set 396
set 95
set 805
set 37
set 867
clear 500
clear 921
set 87
set 605
clear 493
clear 348
clear 200
clear 385
clear 926
clear 869
set 571
clear 95
clear 203
clear 195
clear 713
set 942
set 77
set 758
clear 73
clear 978
top
set 868
count
set 935
clear 377
clear 426
set 551
set 164
set 1001
clear 268
clear 655
set 463
clear 524
below 593
set 744
set 120
clear 125
clear 942
set 251
clear 667
clear 187
clear 417
set 1015
top
clear 262
clear 191
set 297
set 893
clear 334
set 882
below 905
set 897
below 94
set 499
top
set 225
clear 590
set 103
count
set 70
top
set 135
clear 935
clear 196
set 700
clear 94
clear 651
set 247
top
set 423
below 393
clear 233
top
set 182
set 1008
set 453
set 580
clear 601
set 173
clear 731
set 370
set 598
clear 682
set 617
clear 113
clear 1020
set 419
clear 884
clear 285
clear 510
set 415
top
set 194
set 768
set 745
set 23
set 61
clear 502
clear 108
set 224
set 1015
set 968
clear 340
clear 694
top
set 331
clear 136
set 699
below 938
clear 931
set 301
clear 379
below 398
set 843
clear 289
clear 649
clear 248
set 311
below 254
set 286
clear 605
count
set 910
clear 494
top
clear 452
clear 367
set 811
clear 780
set 108
set 35
set 184
below 524
clear 95
clear 376
set 213
clear 846
set 625
clear 653
top
clear 417
clear 1006
clear 956
set 999
clear 579
set 39
count
clear 816
set 977
clear 407
clear 583
set 486
set 652
set 671
below 244
top
set 172
top
set 305
below 170
set 909
set 502
set 841
set 840
top
set 844
set 756
clear 575
below 790
clear 466
set 934
set 854
set 41
set 78
clear 977
clear 705
clear 463
clear 663
set 249
clear 865
set 77
top
clear 835
clear 21
set 406
below 371
clear 523
clear 971
set 999
top
set 666
clear 333
clear 293
clear 155
clear 512
clear 395
clear 839
set 168
set 19
clear 687
set 440
clear 782
clear 258
top
clear 248
clear 960
clear 681
set 990
set 428
clear 16
clear 866
below 556
set 157
clear 480
set 590
set 250
set 150
set 995
below 166
clear 621
set 907
clear 711
clear 207
set 605
set 788
clear 1009
set 46
clear 130
clear 804
set 909
set 69
clear 173
clear 48
clear 117
clear 141
set 862
set 849
set 203
clear 561
clear 129
set 105
set 142
clear 87
top
clear 936
below 87
clear 397
set 359
set 31
top
set 280
clear 742
set 752
set 251
clear 376
clear 195
set 623
set 969
set 116
clear 690
clear 456
set 654
set 526
set 315
set 698
set 83
clear 760
set 94
clear 506
clear 528
below 323
set 477
set 407
clear 878
set 945
clear 72
clear 153
set 973
clear 463
clear 243
clear 463
clear 429
clear 528
set 940
clear 568
clear 120
set 587
set 1020
set 494
clear 827
clear 778
set 143
set 569
top
top
clear 179
set 41
below 182
top
clear 196
set 257
clear 866
set 586
clear 923
clear 868
clear 911
clear 60
set 320
set 981
set 29
below 433
clear 734
set 101
set 749
clear 998
top
set 750
clear 484
top
top
clear 540
clear 513
set 166
clear 520
clear 314
clear 616
set 293
set 453
set 914
top
set 542
below 810
clear 377
set 618
below 847
clear 615
set 112
top
clear 595
set 907
set 996
below 52
clear 935
clear 78
top
set 952
set 692
top
set 617
clear 639
set 195
clear 598
set 560
set 868
set 162
clear 385
clear 234
set 662
set 833
below 892
top
set 382
clear 15
clear 611
clear 174
set 458
set 402
clear 151
clear 745
clear 202
set 855
set 732
set 910
top
set 710
set 900
set 612
top
set 812
set 5
clear 241
set 137
clear 555
set 274
top
set 696
set 394
set 461
set 928
clear 938
set 466
set 670
clear 218
set 620
clear 127
set 544
clear 587
top
set 352
clear 513
clear 292
clear 917
set 145
clear 634
clear 966
clear 967
set 271
set 835
set 758
clear 241
set 912
set 453
clear 335
set 359
top
set 421
clear 353
set 422
set 514
set 666
set 179
below 703
below 588
set 227
set 486
clear 187
clear 426
set 36
clear 1007
clear 495
clear 774
clear 101
top
set 834
below 780
set 530
set 284
set 10
set 404
clear 295
set 698
set 13
clear 845
top
clear 1020
set 924
clear 993
clear 994
set 365
clear 917
clear 232
clear 942
set 893
clear 21
set 874
clear 684
clear 76
clear 132
below 888
clear 723
clear 722
count
clear 404
below 460
set 908
clear 782
set 828
clear 788
clear 626
clear 357
set 679
set 614
clear 1010
set 926
clear 114
count
clear 235
set 809
clear 207
below 559
set 750
clear 875
top
clear 122
clear 825
clear 483
set 324
clear 445
clear 699
set 369
set 541
set 945
clear 924
below 684
set 199
set 612
clear 239
set 291
clear 867
clear 232
clear 932
set 726
clear 256
set 980
set 840
set 407
clear 937
clear 288
set 113
set 88
set 191
set 829
set 599
clear 1020
set 158
clear 64
set 935
set 200
count
clear 70
set 665
set 465
set 97
clear 102
set 574
set 83
clear 312
top
clear 671
clear 178
clear 363
set 543
clear 491
clear 458
set 474
set 382
clear 194
set 377
set 52
top
set 746
clear 68
set 81
count
set 466
set 244
clear 951
set 415
clear 886
clear 691
set 362
set 765
set 376
clear 253
clear 474
set 919
clear 283
top
set 873
set 792
clear 749
set 400
clear 317
clear 162
clear 887
set 434
top
set 724
set 584
below 980
set 460
set 146
set 219
set 271
set 1002
below 493
below 960
set 779
count
set 392
clear 107
set 887
clear 659
set 424
top
set 151
clear 11
clear 211
clear 280
clear 630
set 580
set 634
set 45
set 706
set 253
clear 116
set 43
clear 121
top
clear 160
set 618
clear 132
set 11
set 1010
set 774
clear 623
set 941
below 604
set 322
set 420
clear 35
top
set 10
set 956
top
clear 399
below 635
clear 527
set 748
set 454
clear 404
set 231
set 137
clear 697
clear 472
set 714
clear 336
set 794
clear 719
clear 297
clear 997
set 536
set 620
set 187
clear 650
set 266
top
clear 439
clear 303
clear 63
count
set 733
clear 586
top
clear 964
clear 998
clear 720
set 659
below 887
clear 860
set 20
set 521
clear 918
clear 714
set 121
clear 305
clear 354
below 435
clear 1004
set 637
below 311
set 857
top
set 266
clear 975
set 201
clear 594
clear 200
top
set 974
set 656
set 613
clear 189
clear 763
clear 691
clear 426
clear 1021
set 3
clear 232
top
set 205
set 618
count
set 161
clear 468
clear 121
clear 920
clear 532
clear 77
clear 981
set 842
clear 480
set 784
clear 341
set 426
set 197
clear 383
clear 282
clear 517
clear 1010
below 627
clear 663
clear 990
set 964
clear 727
set 685
top
set 458
set 871
set 874
below 9
set 70
top
set 284
clear 66
clear 104
clear 836
set 214
clear 773
clear 877
set 902
set 922
below 695
clear 193
clear 842
clear 491
set 259
set 227
clear 327
clear 221
clear 886
set 131
set 812
set 135
clear 555
top
clear 496
set 124
set 795
set 322
set 939
set 737
clear 639
below 1021
set 862
clear 760
clear 619
clear 258
clear 621
clear 395
clear 1022
top
set 438
clear 283
clear 850
set 24
clear 698
clear 914
set 552
set 331
clear 793
count
clear 829
clear 20
set 434
set 630
clear 848
clear 833
set 1016
set 48
set 101
below 805
set 152
clear 834
set 356
set 324
clear 489
set 717
clear 208
clear 333
clear 1012
top
count
set 67
set 867
set 709
clear 345
set 708
clear 844
count
clear 1005
set 640
set 295
clear 861
top
set 24
clear 853
clear 829
clear 512
top
set 859
clear 42
set 622
set 719
clear 953
set 602
set 311
set 122
set 603
set 160
set 1001
set 82
top
set 568
top
clear 223
clear 225
set 328
clear 493
set 613
clear 173
clear 808
set 566
clear 534
set 255
below 841
set 812
top
set 409
clear 127
below 201
top
set 144
count
set 505
set 894
clear 753
set 994
clear 673
below 845
below 605
set 402
set 400
clear 280
set 470
set 194
clear 521
set 33
clear 559
below 857
below 672
below 501
count
clear 223
clear 501
set 455
set 850
set 438
set 474
set 235
clear 818
set 452
set 96
set 471
set 93
clear 937
set 282
below 892
clear 545
set 756
clear 288
clear 310
top
clear 395
below 304
top
clear 502
set 844
set 251
below 939
set 206
set 542
clear 506
set 415
top
top
set 178
set 760
clear 535
set 875
set 13
clear 478
set 115
set 960
below 932
below 368
clear 648
set 585
set 716
set 416
clear 230
top
set 778
set 691
clear 138
set 178
clear 375
set 712
set 31
top
set 382
set 842
set 305
clear 525
top
clear 921
set 532
set 789
set 192
set 665
clear 122
clear 403
set 796
top
clear 331
set 163
clear 341
set 1021
clear 8
set 364
clear 381
count
set 899
set 239
below 266
clear 478
clear 602
set 167
set 546
set 199
set 555
clear 158
top
set 359
clear 916
set 694
set 331
set 192
set 171
clear 754
clear 919
clear 338
clear 175
clear 640
set 160
set 878
clear 370
count
top
set 407
clear 530
below 814
clear 807
clear 94
clear 214
below 853
set 801
set 338
clear 68
set 546
clear 350
clear 215
set 160
clear 298
set 326
set 351
set 819
below 837
set 299
set 779
clear 12
clear 901
top
set 619
set 294
below 492
set 280
top
set 405
clear 421
clear 217
clear 56
clear 561
set 113
set 319
set 554
set 843
set 434
set 289
clear 309
clear 549
top
below 6
set 304
set 10
clear 662
below 276
clear 147
set 840
set 34
count
set 225
clear 507
set 573
set 138
top
set 363
set 792
set 336
set 342
set 967
clear 96
clear 152
set 511
below 160
below 796
clear 802
clear 554
clear 72
clear 941
set 708
clear 941
set 539
top
set 67
below 658
set 212
count
clear 110
set 401
set 38
set 436
set 401
set 319
set 820
set 374
clear 79
below 434
set 711
clear 284
clear 145
set 705
clear 288
clear 939
set 169
set 741
clear 109
set 587
set 91
top
clear 332
clear 78
clear 363
set 205
set 705
clear 517
set 853
set 675
set 895
set 153
clear 602
clear 639
top
set 539
set 723
set 172
clear 375
set 682
set 587
set 503
clear 767
clear 746
clear 222
clear 338
set 127
set 821
set 459
set 774
set 525
set 632
clear 34
set 332
clear 972
set 679
set 322
clear 912
below 538
clear 240
top
set 1012
clear 697
clear 596
set 797
clear 587
top
clear 163
set 21
set 840
clear 177
clear 994
set 272
clear 836
clear 542
set 838
clear 204
set 498
set 1000
top
set 226
clear 136
clear 185
set 744
top
count
clear 603
clear 325
set 74
set 267
clear 685
clear 635
clear 477
below 929
set 335
set 723
set 80
clear 826
set 286
clear 64
below 356
set 308
set 115
top
set 159
set 676
below 437
set 801
set 244
set 629
top
clear 43
set 269
set 550
set 396
set 383
clear 412
clear 699
set 936
set 37
set 100
set 585
set 874
set 371
set 1016
set 841
set 462
clear 942
set 725
set 698
clear 541
clear 55
clear 522
set 996
clear 995
clear 139
set 245
set 284
clear 636
set 447
clear 995
top
set 185
set 690
clear 853
clear 727
set 387
set 676
clear 758
count
top
clear 735
clear 526
clear 777
count
set 121
clear 415
clear 489
set 199
set 656
clear 290
clear 157
set 740
clear 375
clear 547
set 286
clear 34
clear 804
set 76
set 626
below 943
clear 122
top
top
set 470
set 833
clear 986
clear 559
set 405
clear 591
set 523
set 969
set 361
count
top
clear 956
set 154
clear 338
clear 309
clear 1006
clear 628
top
clear 92
below 128
below 359
clear 350
clear 379
clear 605
set 86
clear 453
clear 10
set 582
set 709
set 450
set 173
top
set 173
clear 876
top
set 790
set 566
set 323
clear 364
set 733
set 507
set 452
set 169
below 882
set 263
top
set 217
set 585
set 978
set 488
clear 576
set 184
clear 354
set 621
clear 561
top
clear 783
clear 410
top
set 116
clear 137
set 223
set 446
set 356
top
set 757
clear 390
set 631
set 987
clear 966
set 92
clear 922
set 581
set 62
clear 39
set 695
clear 930
set 423
top
clear 755
set 523
set 166
clear 709
clear 600
set 961
top
set 148
clear 127
clear 964
clear 921
set 310
clear 426
clear 638
set 323
clear 476
set 986
set 366
set 349
set 69
set 813
clear 980
set 62
clear 669
clear 245
clear 546
set 949
below 6
clear 691
clear 792
set 239
clear 677
set 885
set 42
top
clear 507
clear 780
set 721
set 674
set 599
clear 973
clear 63
count
clear 744
set 179
set 194
top
clear 265
clear 416
set 195
clear 702
set 198
set 709
clear 858
clear 857
set 399
clear 271
clear 755
clear 352
set 943
clear 664
top
set 579
set 838
clear 847
clear 115
clear 103
set 679
clear 878
clear 62
set 76
below 460
clear 86
count
set 694
clear 362
set 953
clear 118
set 445
below 983
clear 935
clear 302
set 10
clear 13
set 230
set 397
top
set 527
set 490
set 119
set 169
clear 638
clear 734
set 320
clear 783
below 706
below 602
set 362
set 967
set 70
below 376
set 902
clear 867
top
clear 537
below 845
clear 520
clear 416
set 880
set 919
clear 242
clear 796
clear 561
count
clear 781
set 515
clear 486
set 105
set 424
set 193
below 804
set 15
clear 304
set 597
set 897
clear 45
clear 845
clear 309
set 953
clear 588
clear 283
clear 425
top
clear 244
set 914
clear 434
clear 798
set 942
set 649
clear 197
set 105
clear 841
top
set 652
set 730
set 430
clear 666
set 756
top
clear 806
clear 847
clear 653
clear 367
clear 358
clear 621
clear 14
set 593
clear 908
set 529
set 678
clear 485
clear 395
below 455
set 545
clear 693
clear 979
set 570
clear 570
set 351
set 747
below 489
top
set 918
below 928
top
set 215
set 538
set 705
top
top
set 738
set 748
clear 739
set 621
clear 326
top
set 209
clear 439
clear 530
clear 252
top
clear 852
clear 764
clear 367
clear 588
clear 884
set 563
clear 179
set 660
set 882
set 362
clear 726
clear 183
clear 981
clear 556
top
clear 36
top
clear 613
set 909
count
set 37
below 39
clear 330
clear 664
set 74
below 313
set 297
clear 600
set 963
set 527
set 688
below 362
set 342
below 962
clear 149
set 174
below 945
set 836
set 284
top
clear 323
set 796
set 676
set 467
set 616
clear 265
below 663
clear 327
clear 350
set 743
set 911
clear 629
top
clear 569
set 130
below 301
set 206
clear 393
clear 983
clear 540
clear 275
top
set 185
set 269
clear 767
clear 168
below 389
below 588
clear 729
clear 495
set 559
clear 786
set 997
clear 868
clear 844
below 108
clear 451
clear 46
clear 576
set 117
top
set 208
set 141
clear 976
clear 364
top
set 2
set 783
clear 272
top
top
clear 710
clear 719
set 282
set 167
set 569
set 611
set 339
set 842
set 349
top
clear 138
set 771
clear 954
clear 82
clear 551
set 540
clear 120
clear 486
set 275
set 696
top
clear 508
set 60
clear 390
set 537
top
clear 588
set 544
clear 30
set 744
clear 111
clear 87
count
clear 866
set 914
top
clear 989
clear 110
set 555
set 339
set 954
top
clear 511
set 737
clear 840
clear 535
clear 170
set 773
clear 33
clear 832
below 573
set 42
clear 337
set 946
clear 938
top
clear 102
set 149
clear 620
below 691
set 113
clear 237
clear 406
set 637
clear 1008
clear 476
set 848
clear 926
set 339
set 399
below 1009
clear 731
clear 273
clear 993
set 265
set 834
clear 1006
clear 963
set 1015
set 207
clear 244
set 249
set 927
set 909
set 703
clear 628
set 785
set 202
clear 736
top
below 441
clear 963
clear 98
set 102
clear 841
set 943
clear 608
set 330
set 15
set 729
clear 512
below 110
clear 588
clear 401
set 42
clear 974
set 304
clear 980
top
set 571
clear 56
set 13
set 566
set 326
clear 186
count
clear 950
set 230
set 786
set 900
clear 532
clear 488
set 162
set 790
set 584
clear 330
clear 812
clear 1000
set 500
set 932
set 935
clear 67
top
clear 776
set 336
set 583
set 497
set 464
set 370
count
set 767
set 155
set 318
clear 140
set 275
set 450
clear 987
clear 306
set 698
set 140
below 876
below 376
below 563
below 535
clear 83
clear 125
set 74
set 535
clear 361
clear 219
set 210
set 168
top
clear 715
set 480
set 252
top
clear 567
below 724
clear 959
clear 174
set 503
clear 273
clear 922
clear 879
clear 160
set 373
top
clear 656
set 801
top
set 508
clear 155
set 80
top
set 733
clear 393
below 514
set 186
clear 816
set 935
top
set 571
below 389
clear 728
clear 796
below 732
set 560
set 212
clear 755
set 618
set 780
set 20
clear 311
clear 517
set 233
clear 627
top
set 1007
count
set 366
clear 795
clear 20
clear 880
clear 1006
set 267
set 219
set 296
clear 793
clear 832
clear 657
clear 84
clear 332
clear 158
set 745
set 123
clear 312
clear 229
set 796
set 834
below 455
set 293
clear 536
below 48
set 61
set 683
clear 794
top
clear 398
clear 453
clear 327
set 670
clear 70
clear 38
clear 141
clear 17
clear 522
top
below 433
set 643
count
clear 389
set 112
clear 136
set 823
top
clear 539
set 714
set 455
set 645
clear 254
clear 382
below 299
clear 129
set 929
set 263
set 683
set 32
set 948
clear 285
set 309
clear 748
set 231
set 702
clear 877
clear 52
clear 220
set 535
set 679
set 808
top
clear 265
set 783
set 725
clear 305
count
below 396
set 935
clear 285
clear 953
set 457
clear 577
clear 521
clear 796
set 739
clear 431
set 410
set 712
clear 285
set 747
clear 688
set 152
set 153
set 753
top
set 857
set 468
set 976
clear 330
count
set 873
set 505
top
set 784
clear 951
set 1009
clear 218
clear 982
set 652
clear 171
set 702
set 1019
set 602
clear 861
clear 71
set 697
clear 462
set 592
set 811
set 55
set 178
set 168
clear 197
count
top
set 381
set 32
clear 549
set 95
set 1001
clear 368
set 541
set 802
clear 765
clear 0
set 52
clear 408
clear 325
set 507
clear 427
top
set 975
set 322
below 914
set 850
clear 67
clear 599
top
set 287
clear 904
below 268
set 1020
set 12
clear 702
clear 920
set 616
clear 1005
clear 7
set 482
clear 20
set 918
set 254
below 713
clear 1000
top
set 718
set 86
set 234
set 485
set 634
set 758
clear 803
clear 202
clear 555
clear 935
clear 619
clear 11
clear 783
set 805
below 289
set 497
count
set 388
set 37
clear 574
set 972
set 424
top
set 845
below 129
count
set 37
set 897
clear 127
set 220
clear 169
set 932
clear 569
set 818
clear 666
clear 941
clear 151
clear 659
set 599
clear 718
clear 76
clear 477
set 250
set 109
set 226
set 756
set 613
clear 717
clear 946
clear 792
count
set 171
clear 802
set 729
clear 256
clear 892
set 389
clear 847
set 820
set 737
set 950
clear 725
set 877
set 265
set 619
set 251
clear 124
clear 483
set 285
set 861
clear 539
set 398
set 933
set 992
clear 794
top
clear 845
set 759
top
clear 620
set 351
set 552
set 813
set 407
set 861
below 410
clear 657
set 231
clear 859
clear 100
set 613
clear 595
below 99
below 727
set 692
set 5
clear 174
clear 564
set 813
clear 973
clear 799
clear 971
clear 600
set 278
clear 982
clear 206
set 987
set 685
set 154
below 996
top
set 729
set 110
clear 363
top
set 359
clear 650
set 291
clear 736
clear 17
set 407
clear 705
set 240
set 487
clear 996
clear 814
clear 460
set 158
below 989
clear 264
clear 848
set 445
set 782
set 1012
set 270
set 315
set 423
clear 40
set 889
clear 330
count
set 3
set 2
set 303
set 647
clear 860
set 589
clear 1015
clear 172
clear 21
set 809
set 407
clear 528
below 637
set 477
clear 66
set 306
clear 893
set 551
clear 142
set 675
clear 102
set 902
set 607
set 47
clear 568
below 175
set 633
clear 121
clear 441
clear 169
set 675
clear 154
set 757
clear 31
set 630
set 362
set 910
clear 999
clear 40
count
count
set 281
clear 295
set 712
set 519
clear 406
top
clear 262
clear 775
set 561
set 797
set 92
clear 305
clear 814
clear 196
clear 910
clear 778
set 932
set 300
set 598
clear 157
clear 127
clear 977
top
clear 591
clear 692
below 595
set 542
clear 530
set 666
set 392
top
set 157
clear 670
clear 435
set 501
clear 1019
set 346
top
set 858
below 32
clear 201
clear 901
below 90
top
clear 733
clear 57
count
set 30
clear 410
clear 675
clear 50
set 363
clear 676
set 693
set 642
set 601
set 886
set 674
set 455
clear 1010
clear 329
set 316
clear 38
set 388
top
below 270
clear 40
set 192
top
clear 327
below 61
clear 861
below 502
top
clear 557
top
set 8
clear 805
clear 660
below 527
below 179
clear 7
set 541
set 484
set 516
set 831
clear 110
clear 273
set 563
set 425
set 753
set 719
clear 137
set 131
set 869
top
below 212
below 614
clear 123
set 690
clear 432
clear 539
below 34
set 127
clear 791
set 941
clear 110
clear 891
top
top
clear 1001
clear 345
below 811
set 639
set 875
clear 369
clear 273
set 280
clear 700
set 209
clear 366
below 833
set 753
set 699
set 810
top
clear 93
set 106
set 77
set 385
set 773
clear 769
clear 983
count
clear 778
clear 459
set 777
clear 456
set 414
set 123
clear 561
clear 484
set 481
top
top
clear 522
set 534
top
clear 506
clear 470
set 90
clear 939
clear 610
below 421
set 5
count
clear 84
set 506
clear 1015
set 312
set 1020
set 907
set 1022
set 962
set 685
clear 32
clear 232
clear 397
clear 269
set 708
set 69
clear 614
set 363
clear 882
below 643
clear 304
clear 732
set 57
set 968
set 489
count
set 485
clear 724
clear 621
clear 758
clear 354
clear 511
clear 747
set 160
set 360
clear 275
clear 756
clear 716
clear 279
clear 114
set 803
clear 3
set 992
clear 712
set 421
set 923
clear 417
set 930
clear 54
set 581
clear 324
set 334
clear 828
set 396
set 130
set 840
set 167
clear 814
set 244
set 808
set 653
set 55
set 635
top
set 917
clear 963
set 582
clear 1002
set 383
set 726
clear 28
clear 833
set 516
clear 1010
clear 912
clear 723
below 145
set 133
set 292
clear 199
set 293
clear 37
set 386
set 620
set 977
set 656
clear 41
clear 666
clear 3
set 655
set 188
top
set 561
below 884
set 783
below 923
clear 215
set 106
set 348
clear 761
clear 814
set 430
set 711
clear 808
clear 732
below 334
set 167
set 832
set 601
set 839
clear 499
set 347
clear 714
set 980
clear 57
set 237
set 375
set 363
clear 567
top
set 926
clear 259
clear 614
clear 473
clear 247
clear 22
set 867
top
set 606
set 325
set 216
top
set 989
set 319
below 207
top
top
clear 502
clear 134
clear 846
top
set 835
clear 188
clear 983
clear 638
set 935
set 912
set 347
set 663
set 1017
clear 431
below 429
set 834
clear 759
below 241
below 648
clear 393
set 560
clear 593
set 446
clear 786
clear 1015
set 541
set 420
set 605
clear 577
set 572
top
clear 813
top
set 525
set 831
set 237
clear 444
set 493
set 807
set 30
set 907
set 849
set 175
clear 470
set 99
clear 663
clear 303
clear 926
set 657
clear 290
set 238
clear 711
clear 894
set 325
clear 656
clear 11
clear 756
below 34
below 814
set 637
top
clear 958
below 499
set 979
set 372
set 292
clear 624
clear 193
clear 354
clear 402
set 496
set 862
set 330
set 113
top
top
set 811
set 813
top
clear 442
clear 657
count
clear 479
clear 629
clear 106
clear 482
set 296
set 323
set 646
set 304
clear 53
clear 23
set 406
set 17
set 325
set 1008
clear 96
set 408
set 843
clear 800
set 191
set 180
set 578
clear 73
clear 781
set 520
clear 384
set 496
set 803
top
clear 436
set 36
clear 146
clear 900
clear 193
clear 914
clear 46
set 263
below 1020
clear 765
top
set 369
below 143
clear 489
set 976
set 689
set 894
top
set 703
set 428
clear 837
clear 919
set 557
set 435
below 156
clear 452
clear 296
clear 654
set 57
clear 975
clear 677
clear 505
set 326
clear 829
clear 822
set 344
clear 29
clear 818
clear 595
set 564
clear 390
set 513
clear 128
clear 648
set 305
set 95
clear 797
set 921
set 465
set 890
set 93
set 1022
set 356
clear 249
set 95
set 375
set 266
set 586
set 210
set 1011
clear 892
set 760
top
set 206
clear 119
clear 391
top
set 189
set 865
clear 965
set 442
set 353
set 246
set 363
clear 574
clear 588
set 114
clear 824
clear 697
top
below 932
set 1019
set 973
clear 944
set 978
clear 526
clear 672
clear 262
below 376
below 649
clear 938
set 807
set 251
set 303
set 465
set 369
set 687
below 776
clear 514
set 481
clear 526
set 976
set 980
set 984
set 801
clear 609
set 428
set 478
top
set 686
set 953
set 601
clear 433
clear 604
clear 535
clear 441
clear 882
clear 347
clear 234
clear 23
clear 238
set 565
clear 572
set 890
set 267
set 76
top
set 259
clear 953
set 560
set 557
set 668
clear 934
clear 258
set 817
clear 876
clear 348
set 366
set 638
set 526
set 750
top
set 497
count
clear 67
set 943
set 103
set 610
clear 369
below 766
set 792
clear 715
below 39
below 170
clear 800
clear 832
set 34
below 930
clear 463
clear 858
set 32
clear 605
set 691
set 643
count
clear 210
set 337
clear 856
clear 241
set 270
clear 378
set 667
clear 88
set 297
clear 569
below 959
clear 143
set 804
set 13
set 689
below 705
below 40
clear 278
clear 4
set 843
set 715
set 145
clear 914
set 61
set 615
clear 111
below 237
clear 120
clear 248
top
clear 170
top
clear 162
clear 699
clear 26
set 840
set 595
clear 304
set 480
top
set 49
clear 385
set 906
clear 1014
clear 457
set 719
set 971
clear 516
clear 160
set 317
set 75
clear 431
clear 95
clear 215
set 29
set 858
clear 981
clear 426
clear 586
set 936
clear 129
set 556
clear 34
top
clear 14
clear 543
set 913
clear 165
clear 35
clear 988
set 673
clear 799
clear 745
clear 192
clear 502
clear 110
clear 141
set 634
below 655
clear 435
clear 18
set 336
below 342
clear 313
clear 115
set 404
set 312
clear 585
clear 773
set 530
set 943
clear 746
set 26
clear 1003
set 338
clear 279
clear 80
clear 70
below 56
clear 909
set 855
clear 355
clear 225
set 690
set 316
set 623
clear 573
clear 20
clear 840
top
clear 20
clear 508
clear 291
set 962
set 757
clear 54
set 97
top
clear 984
clear 155
clear 772
clear 450
count
set 362
clear 129
clear 50
clear 55
set 800
set 693
clear 670
set 537
below 417
clear 294
clear 867
clear 861
set 828
set 173
top
set 806
clear 619
clear 94
set 217
set 448
clear 295
clear 489
clear 669
count
set 594
clear 822
set 808
clear 778
clear 383
clear 619
clear 873
set 151
clear 358
set 291
set 431
clear 999
set 928
clear 555
clear 167
set 39
set 33
clear 496
set 434
clear 43
clear 904
top
set 631
top
clear 954
clear 447
set 822
set 715
set 719
clear 511
clear 482
set 197
clear 141
clear 145
clear 939
clear 890
set 992
clear 592
clear 32
clear 528
set 21
clear 191
set 277
set 472
clear 884
set 242
set 839
set 958
set 2
clear 895
clear 284
set 468
set 725
set 702
set 952
clear 326
below 411
clear 547
set 847
clear 244
set 801
count
set 518
clear 1005
clear 158
clear 44
set 784
set 10
set 136
set 569
clear 220
clear 923
top
set 352
clear 454
clear 0
set 773
set 211
clear 141
clear 683
set 330
set 92
set 955
clear 19
set 138
set 30
set 765
clear 468
set 252
set 305
clear 650
set 208
set 272
set 354
clear 909
set 488
below 418
clear 605
set 962
set 483
below 614
set 959
set 859
set 405
set 700
set 184
set 713
clear 826
set 434
clear 379
count
top
set 468
set 530
clear 552
clear 949
top
clear 979
clear 305
clear 719
clear 988
set 623
clear 483
set 967
set 218
clear 81
set 636
set 400
clear 168
clear 173
set 620
set 400
set 84
set 134
clear 423
clear 174
clear 958
clear 50
clear 563
set 177
clear 129
set 1010
clear 454
clear 353
```

```expected hidden
none
719
none
507
719
507
269
242
996
996
996
28
996
31
39
1017
1017
1017
600
1017
1017
727
1017
171
70
1017
1017
1017
1017
484
78
59
1017
18
784
602
1017
1017
1017
1017
815
602
1017
415
1017
118
570
1017
1017
858
201
134
1017
915
136
1017
139
1017
484
1017
1017
1017
752
1017
32
1017
1017
157
438
1017
940
1017
168
593
909
1017
639
1017
1017
624
272
1016
1016
196
196
396
1016
1016
1016
1016
204
1016
207
207
482
1016
661
466
1016
563
218
242
1016
294
346
1016
1016
676
1016
53
505
757
1016
555
1016
830
1016
1016
1016
1016
1016
1016
737
256
1016
709
570
1016
1016
1016
602
274
1016
737
1016
1016
614
1016
446
1016
1016
454
1016
297
297
570
641
1016
305
1016
1016
1016
1016
324
592
1016
904
93
1016
328
1016
1016
392
1016
1016
1016
936
397
251
341
1016
522
1016
344
242
1016
1016
165
1016
784
1016
370
1016
1016
555
165
1016
85
1016
322
1020
1020
180
1020
432
1020
1020
1020
1020
808
844
1020
50
1020
1020
890
1020
1020
1020
1020
1020
1020
700
586
1020
777
1020
887
392
458
392
557
1016
679
400
1016
1016
403
1016
1016
975
492
955
410
1016
1016
602
1016
1016
634
1016
413
1016
882
434
309
1016
1016
1016
416
625
1016
5
1016
692
1016
1016
1016
417
795
1016
416
418
1016
1016
1016
1016
840
1016
199
1016
428
843
603
856
670
499
431
890
1016
301
1016
935
1016
1016
928
366
1016
1016
1016
1016
449
265
1021
450
1021
812
851
835
1021
486
1021
1021
5
274
453
1021
157
795
1021
656
456
432
1021
1021
537
1021
1021
1021
1021
469
928
355
1021
436
1021
1021
474
1021
472
940
1021
1021
476
1021
1021
127
356
1021
1021
878
1021
1021
1021
1021
1021
1021
5
1021
477
1021
1021
459
470
982
1021
705
599
374
1021
844
473
801
1021
1021
1021
454
488
1021
926
1021
1021
1021
1021
1021
1021
1021
475
38
311
361
961
943
1021
661
1021
299
1021
388
585
105
1021
1021
1021
1021
1021
1021
1021
484
1021
1021
571
1021
690
1002
1021
440
108
1021
488
1021
489
875
374
560
529
1021
1021
723
1021
1021
1021
508
1021
388
730
1021
492
454
42
1021
1021
432
487
1021
297
1021
487
394
1021
492
1021
494
1021
1021
911
1021
267
712
1021
287
498
1021
126
499
496
1021
1021
409
97
724
992
1021
1021
987
505
634
173
502
502
1021
1021
593
1021
1021
29
88
1021
503
1021
269
1021
60
501
1021
1021
525
178
1021
210
613
32
1021
1021
809
831
1021
508
1021
1021
1021
420
509
642
508
1022
144
1022
877
919
331
1022
1022
1022
205
1022
1022
1022
428
240
647
1022
1022
30
811
1022
498
1022
1022
1022
516
1022
1017
1022
140
1022
153
1022
1022
1022
930
375
647
774
1022
1022
1022
528
760
36
168
929
530
955
704
36
236
1022
1022
1022
1022
653
339
55
1022
1022
517
414
1022
516
1022
1022
409
519
1022
414
613
528
1022
1022
```

```checks
must countl_zero|__builtin_clz :: Use count-leading-zeros to find the highest set bit.
```
:::
