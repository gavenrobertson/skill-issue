---
title: The Trading Round and the Code-Review Round
summary: What low-latency and trading firms probe and the classic order book with price-time priority matching, then the debugging and code-review round - how to read unfamiliar code for bugs systematically, and the bug classes that show up again and again.
---

Two rounds look nothing like LeetCode. Trading and low-latency firms ask you to build a small **matching
engine** and then grill you on its data structures and latency. Many companies (and almost all
infrastructure and embedded teams) run a **code-review round**: here is 40 lines of plausible C++, find
what's wrong. Both reward the same skill: being precise about semantics and edge cases.

## What trading firms probe

- **Correct semantics first.** Matching rules, partial fills, cancels of partially filled orders, rejecting
  bad input. A fast wrong engine fails the round.
- **Integer prices.** Prices are an integer number of **ticks** (or fixed-point), never `double`: equality
  must be exact and sums must not drift.
- **Data structures and their constants.** `std::map` per side is the expected first answer
  (`O(log L)` per new price level `L`); the follow-up is "how would you make it faster?": price levels in
  an array indexed by tick offset from a reference price (`O(1)`), intrusive linked lists of orders, a
  pre-allocated pool of order objects (no `new` on the hot path), and a hash map (or a direct-indexed array
  of order ids) for `O(1)` cancel.
- **Determinism.** The same input must give the same output (exchanges are audited, and tests replay
  days of messages). No unordered-container iteration in output, no time-dependent behaviour.
- **Latency awareness.** Where does the time go? Allocation, cache misses (pointer chasing through tree
  nodes and list nodes), branch mispredictions, logging on the hot path, and contention if you share the
  book between threads (usually you don't: one thread owns a book).

## Price-time priority

A **limit order** says "buy up to `Q` at price `P` or better". The book keeps resting orders on two sides:
**bids** (buy orders, best = highest price) and **asks** (sell orders, best = lowest price). An incoming
order **matches** while it crosses the best opposite price: a buy at `P` matches asks priced `<= P`, best
price first, and within one price, **oldest first** (time priority). Each fill trades at the **resting**
order's price. Whatever is left of the incoming order rests in the book at its own price.

The textbook structure, and what to say about it:

```cpp
struct Order { std::uint64_t id; long qty; };
std::map<long, std::list<Order>, std::greater<>> bids;   // best bid = bids.begin()
std::map<long, std::list<Order>> asks;                   // best ask = asks.begin()
std::unordered_map<std::uint64_t, Locator> index;        // id -> (side, price, list iterator) for O(1) cancel
```

`std::list` iterators stay valid when other orders are inserted or erased, which is why the index can store
them (the iterator-invalidation table from the knowledge-round module, in action). A
`std::deque` per level would be faster to iterate but would make cancel-from-the-middle `O(n)`.

```cpp run
#include <functional>
#include <iostream>
#include <map>

int main() {
    std::map<long, long, std::greater<>> bids{{100, 5}, {101, 2}, {99, 7}};   // price -> total quantity
    std::map<long, long> asks{{103, 4}, {102, 1}, {105, 9}};
    std::cout << "best bid " << bids.begin()->first << ", best ask " << asks.begin()->first
              << ", spread " << asks.begin()->first - bids.begin()->first << '\n';
    // A buy for 3 @ 103 crosses: it takes 1 @ 102, then 2 @ 103.
    long want = 3, limit = 103;
    for (auto it = asks.begin(); want > 0 && it != asks.end() && it->first <= limit;) {
        long q = std::min(want, it->second);
        std::cout << "fill " << q << " @ " << it->first << '\n';
        want -= q;
        if ((it->second -= q) == 0) it = asks.erase(it);
        else ++it;
    }
    std::cout << "best ask now " << asks.begin()->first << " (" << asks.begin()->second << " left)\n";
}
```

```output
best bid 101, best ask 102, spread 1
fill 1 @ 102
fill 2 @ 103
best ask now 103 (2 left)
```

## The code-review round

You get a function and "this has some bugs; find them" (sometimes "this passed review; would you approve
it?"). Read it like a reviewer with a checklist, out loud, rather than staring:

1. **Contract.** What should it do for empty input, one element, the maximum size, negative numbers,
   duplicates? Write two or three cases down before reading the body.
2. **Types.** Integer overflow (`int` sums of large values, `a * b`), signed/unsigned mixing
   (`size() - 1` when empty, `i < v.size() - k`), truncating conversions, integer division and rounding of
   negative values (`/` truncates toward zero, it does not floor).
3. **Bounds.** Off-by-one loop limits, `<=` versus `<`, the last window or the last element missed,
   indexing before checking emptiness.
4. **Lifetimes.** References or iterators into a container that is then modified (`push_back` can
   reallocate), returning references to locals, `string_view`s of temporaries.
5. **Initialization.** Accumulators started at `0` when the answer can be negative, uninitialized locals,
   "best so far" initialized from an element that may not exist.
6. **Resources and errors.** Leaks on early return or exceptions, unchecked return values, missing
   `noexcept` on moves, locks held while calling out.

Then report each bug with **the input that triggers it** and the fix. "Line 7 overflows when the values are
near 10^9; use `long long`" scores far better than "there might be an overflow somewhere".

:::quiz
A buy order for 10 @ 101 arrives. The asks are: 4 @ 100 (order A, older), 3 @ 100 (order B, newer),
5 @ 101 (order C). What trades happen?

- [ ] 10 @ 101 with C, A and B
- [x] 4 @ 100 with A, 3 @ 100 with B, 3 @ 101 with C
- [ ] 3 @ 100 with B, 4 @ 100 with A, 3 @ 101 with C
- [ ] 5 @ 101 with C, then 4 @ 100 with A, 1 @ 100 with B

Best price first (100 before 101), oldest first within a price (A before B), and every fill at the resting
order's price. C keeps 2 @ 101.
:::

:::quiz
In a code review you see `for (std::size_t i = 0; i <= v.size() - k; ++i)`. Which input breaks it?

- [ ] `k == v.size()`
- [x] `k > v.size()`
- [ ] `k == 1`
- [ ] An empty `v` with `k == 0`

With `k > v.size()`, the unsigned subtraction wraps to a huge number, and the loop reads far out of
bounds. Rewrite as `i + k <= v.size()`.
:::

:::exercise Order book with price-time priority {hard}
Implement a limit order book for one instrument.

**Input commands:**

- `limit ID buy|sell PRICE QTY`: a new limit order (`ID` a positive integer, `PRICE` and `QTY` positive
  integers). If `ID` was ever used before, print `reject ID` and ignore the order. Otherwise match it
  against the opposite side while it crosses (a buy matches asks with price `<= PRICE`, a sell matches bids
  with price `>= PRICE`), best price first and oldest first within a price. Each fill prints
  `trade BUY_ID SELL_ID PRICE QTY` at the resting order's price. Any remainder rests in the book.
- `cancel ID`: remove the order's remaining quantity from the book; print `cancelled ID QTY` (the quantity
  removed), or `reject cancel ID` if the order is not resting (unknown, fully filled, or already cancelled).
- `book`: print the asks from the **highest** price to the lowest, then the bids from the highest to the
  lowest, one line per price level: `ask PRICE TOTAL_QTY ORDER_COUNT` / `bid PRICE TOTAL_QTY ORDER_COUNT`;
  then `---`.

Up to `2 * 10^5` commands; cancels must not scan the book.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "limit") {
            long long id, price, qty;
            std::string side;
            std::cin >> id >> side >> price >> qty;
        } else if (cmd == "cancel") {
            long long id;
            std::cin >> id;
            std::cout << "reject cancel " << id << '\n';
        } else if (cmd == "book") {
            std::cout << "---\n";
        }
    }
}
```

```cpp solution
#include <algorithm>
#include <functional>
#include <iostream>
#include <iterator>
#include <list>
#include <map>
#include <string>
#include <unordered_map>
#include <unordered_set>

struct Order {
    long long id, qty;
};
using Level = std::list<Order>;

struct Locator {
    bool buy;
    long long price;
    Level::iterator it;
};

std::map<long long, Level, std::greater<>> bids;   // best (highest) first
std::map<long long, Level> asks;                   // best (lowest) first
std::unordered_map<long long, Locator> resting;
std::unordered_set<long long> seen;

template <class Book>
long long match(Book& book, bool incomingBuy, long long id, long long price, long long qty) {
    while (qty > 0 && !book.empty()) {
        auto level = book.begin();
        bool crosses = incomingBuy ? level->first <= price : level->first >= price;
        if (!crosses) break;
        Level& orders = level->second;
        while (qty > 0 && !orders.empty()) {
            Order& resting_order = orders.front();
            long long q = std::min(qty, resting_order.qty);
            long long buyId = incomingBuy ? id : resting_order.id;
            long long sellId = incomingBuy ? resting_order.id : id;
            std::cout << "trade " << buyId << ' ' << sellId << ' ' << level->first << ' ' << q << '\n';
            qty -= q;
            resting_order.qty -= q;
            if (resting_order.qty == 0) {
                resting.erase(resting_order.id);
                orders.pop_front();
            }
        }
        if (orders.empty()) book.erase(level);
    }
    return qty;
}

template <class Book>
void rest(Book& book, bool buy, long long id, long long price, long long qty) {
    Level& lvl = book[price];
    lvl.push_back({id, qty});
    resting[id] = {buy, price, std::prev(lvl.end())};
}

template <class Book>
void printSide(const Book& book, const char* name, bool reverse) {
    auto line = [&](const auto& kv) {
        long long total = 0;
        for (const Order& o : kv.second) total += o.qty;
        std::cout << name << ' ' << kv.first << ' ' << total << ' ' << kv.second.size() << '\n';
    };
    if (reverse) for (auto it = book.rbegin(); it != book.rend(); ++it) line(*it);
    else for (const auto& kv : book) line(kv);
}

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "limit") {
            long long id, price, qty;
            std::string side;
            std::cin >> id >> side >> price >> qty;
            if (!seen.insert(id).second) {
                std::cout << "reject " << id << '\n';
                continue;
            }
            bool buy = side == "buy";
            long long left = buy ? match(asks, true, id, price, qty) : match(bids, false, id, price, qty);
            if (left > 0) {
                if (buy) rest(bids, true, id, price, left);
                else rest(asks, false, id, price, left);
            }
        } else if (cmd == "cancel") {
            long long id;
            std::cin >> id;
            auto f = resting.find(id);
            if (f == resting.end()) {
                std::cout << "reject cancel " << id << '\n';
                continue;
            }
            Locator loc = f->second;
            long long qty = loc.it->qty;
            if (loc.buy) {
                auto lvl = bids.find(loc.price);
                lvl->second.erase(loc.it);
                if (lvl->second.empty()) bids.erase(lvl);
            } else {
                auto lvl = asks.find(loc.price);
                lvl->second.erase(loc.it);
                if (lvl->second.empty()) asks.erase(lvl);
            }
            resting.erase(f);
            std::cout << "cancelled " << id << ' ' << qty << '\n';
        } else if (cmd == "book") {
            printSide(asks, "ask", true);    // asks: highest first
            printSide(bids, "bid", false);   // bids map is already highest first
            std::cout << "---\n";
        }
    }
}
```

```hint
Two ordered maps from price to a FIFO list of orders: bids sorted with `std::greater<>` so that
`begin()` is the best bid, asks with the default `less` so that `begin()` is the best ask. Matching only
ever looks at `begin()` of the opposite side.
```

```hint
For `O(1)` cancel, keep `id -> (side, price, list iterator)`. `std::list` iterators survive other
insertions and erasures. Remove an order from the index when it is fully filled, and erase empty price
levels so `begin()` stays meaningful.
```

```hint
Remember the set of all ids ever seen for the duplicate check: an id stays used after its order is filled
or cancelled.
```

```stdin
limit 1 sell 101 5
limit 2 sell 100 3
limit 3 sell 100 4
limit 4 buy 99 10
book
limit 5 buy 101 9
book
```

```expected
ask 101 5 1
ask 100 7 2
bid 99 10 1
---
trade 5 2 100 3
trade 5 3 100 4
trade 5 1 101 2
ask 101 3 1
bid 99 10 1
---
```

```stdin
limit 10 buy 50 5
limit 11 buy 50 5
limit 12 buy 51 1
cancel 10
cancel 10
limit 13 sell 50 4
cancel 11
cancel 12
limit 11 sell 1 1
cancel 99
book
```

```expected
cancelled 10 5
reject cancel 10
trade 12 13 51 1
trade 11 13 50 3
cancelled 11 2
reject cancel 12
reject 11
reject cancel 99
---
```

```stdin
limit 1 buy 100 5
limit 2 buy 100 5
limit 3 sell 90 7
book
limit 4 sell 100 10
limit 5 buy 200 12
book
cancel 5
book
```

```expected hidden
trade 1 3 100 5
trade 2 3 100 2
bid 100 3 1
---
trade 2 4 100 3
trade 5 4 100 7
bid 200 5 1
---
cancelled 5 5
---
```
:::

:::exercise Find the five bugs {medium}
This function passed a quick review, but it has **five** bugs. Fix them all.

**Specification:** given samples and a window size `w >= 1`, compute the average of every window of `w`
consecutive samples (there are `n - w + 1` windows when `w <= n`, none otherwise), where an average is the
window sum divided by `w` **rounded down** (toward negative infinity). Print `windows: a1 a2 ...` and
`best: X` (the largest average), or `no windows` if there are none. Samples are in
`[-10^9, 10^9]`, `n <= 10^5`.

**Input:** test cases until end of input: `n w`, then `n` integers.

```cpp starter
#include <iostream>
#include <vector>

void summarize(const std::vector<int>& samples, std::size_t w) {
    std::vector<long long> averages;
    for (std::size_t start = 0; start + w < samples.size(); ++start) {
        int sum = 0;
        for (std::size_t i = start; i < start + w; ++i) sum += samples[i];
        averages.push_back(sum / static_cast<long long>(w));
    }
    long long best = 0;
    for (long long a : averages)
        if (a > best) best = a;
    if (samples.size() - w > samples.size()) {
        std::cout << "no windows\n";
        return;
    }
    std::cout << "windows:";
    for (long long a : averages) std::cout << ' ' << a;
    std::cout << "\nbest: " << best << '\n';
}

int main() {
    std::size_t n, w;
    while (std::cin >> n >> w) {
        std::vector<int> v(n);
        for (auto& x : v) std::cin >> x;
        summarize(v, w);
    }
}
```

```cpp solution
#include <iostream>
#include <vector>

long long floorDiv(long long a, long long b) {   // b > 0
    long long q = a / b;
    if (a % b != 0 && a < 0) --q;               // bug 4: '/' truncates toward zero
    return q;
}

void summarize(const std::vector<int>& samples, std::size_t w) {
    if (w > samples.size()) {                   // bug 3: check before using the windows (no wrap-around tricks)
        std::cout << "no windows\n";
        return;
    }
    std::vector<long long> averages;
    for (std::size_t start = 0; start + w <= samples.size(); ++start) {   // bug 2: include the last window
        long long sum = 0;                                                // bug 1: int overflows
        for (std::size_t i = start; i < start + w; ++i) sum += samples[i];
        averages.push_back(floorDiv(sum, static_cast<long long>(w)));
    }
    long long best = averages.front();          // bug 5: 0 is wrong when every average is negative
    for (long long a : averages)
        if (a > best) best = a;
    std::cout << "windows:";
    for (long long a : averages) std::cout << ' ' << a;
    std::cout << "\nbest: " << best << '\n';
}

int main() {
    std::size_t n, w;
    while (std::cin >> n >> w) {
        std::vector<int> v(n);
        for (auto& x : v) std::cin >> x;
        summarize(v, w);
    }
}
```

```hint
Walk through the checklist: types (what is the largest possible window sum?), bounds (how many windows
does `n = w` give?), rounding (what is `-7 / 2` in C++?), initialization (what if all samples are
negative?), and the "no windows" check (when does it run, and what does `samples.size() - w` do?).
```

```hint
All five: `int sum` overflows; `start + w < size` skips the last window; the "no windows" check runs too
late and relies on unsigned wrap-around (and the loop before it already ran); `/` truncates toward zero
instead of flooring; `best = 0` is wrong for all-negative averages.
```

```stdin
5 2
1 2 3 4 5
3 3
-1 -2 -4
```

```expected
windows: 1 2 3 4
best: 4
windows: -3
best: -3
```

```stdin
2 3
1 2
3 2
1000000000 1000000000 -1
```

```expected
no windows
windows: 1000000000 499999999
best: 1000000000
```

```stdin
4 1
-5 -3 -9 -1
2 2
-1000000000 -999999999
1 1
0
```

```expected hidden
windows: -5 -3 -9 -1
best: -1
windows: -1000000000
best: -1000000000
windows: 0
best: 0
```
:::
