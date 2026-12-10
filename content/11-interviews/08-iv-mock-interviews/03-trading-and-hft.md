---
title: "Mock Loop: Trading and HFT C++"
summary: A mock loop for a trading firm or HFT C++ role - what they probe (exactness, latency awareness, C++ depth, comfort with numbers) - with three problems and their follow-ups - rolling VWAP by count and by time, stock trading with k transactions and with fees and cooldown, and maintaining top of book from a market-data feed with sequence gaps.
---

## What this loop probes

Trading firms (market makers, HFT shops, the trading-technology teams of banks) hire C++ developers for
systems where a microsecond matters and a wrong number costs real money. Their loops tend to include:

- **Coding with exact arithmetic.** Prices are integer ticks; averages are computed with integer
  division and a stated rounding rule; overflow is considered for every product. A solution that prints
  `101.33333` where `101` was specified fails, and so does one that overflows on large volumes.
- **Streaming thinking.** Data arrives one message at a time; you maintain state incrementally (a sliding
  window, a book) in `O(1)` or `O(log n)` per message instead of recomputing.
- **C++ depth and latency.** Expect questions on what allocates, what a virtual call costs, cache
  behaviour, `std::map` versus a flat array, lock-free queues, and what the compiler is allowed to do.
- **Numeracy.** Some firms add probability or mental-math questions; those are outside this course, but be
  ready to estimate ("how many messages per second can one core parse?") out loud.

Simulate it: **25 minutes per problem plus follow-up**, and say the overflow analysis for every sum you
introduce.

## Round 1: VWAP

:::exercise Rolling VWAP by count {easy}
The volume-weighted average price of a set of trades is `sum(price * qty) / sum(qty)`. After each trade,
print the VWAP of the **last `N` trades** (or of all trades so far, if fewer than `N`), rounded **down** to
an integer.

**Input:** `N`, then trades `price qty` until end of input (`1 <= price, qty <= 10^6`, `N <= 10^5`, up to
`2 * 10^5` trades).

**Output:** one VWAP per trade.

Each trade must be processed in `O(1)`.

```cpp starter
#include <iostream>

int main() {
    long long n, price, qty;
    std::cin >> n;
    while (std::cin >> price >> qty) std::cout << price << '\n';
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <utility>

int main() {
    std::size_t n;
    long long price, qty;
    std::cin >> n;
    std::deque<std::pair<long long, long long>> window;
    long long notional = 0, volume = 0;   // <= 10^5 * 10^12 = 10^17: fits in long long
    while (std::cin >> price >> qty) {
        window.push_back({price, qty});
        notional += price * qty;
        volume += qty;
        if (window.size() > n) {
            notional -= window.front().first * window.front().second;
            volume -= window.front().second;
            window.pop_front();
        }
        std::cout << notional / volume << '\n';   // both positive: '/' floors
    }
}
```

```hint
Keep running sums of `price * qty` and `qty` for the window. When a trade enters, add it; when the window
holds more than `N`, subtract the oldest one. A `std::deque` (or a ring buffer of size `N`) holds the
window.
```

```hint
Overflow check: `price * qty <= 10^12`, and the window holds at most `10^5` trades, so sums stay below
`10^17 < 9.2 * 10^18`.
```

```stdin
3
100 10
102 10
101 20
110 10
```

```expected
100
101
101
103
```

```stdin
1
5 1
1000000 1000000
7 3
```

```expected hidden
5
1000000
7
```
:::

:::exercise Follow-up: VWAP over a time window {medium}
"Now the window is the last `W` microseconds: after a trade at time `t`, report the VWAP of all trades
with time `> t - W`." Timestamps are non-decreasing; several trades can share a timestamp.

**Input:** `W`, then trades `t price qty` (`0 <= t <= 10^15`, other limits as before).

**Output:** one VWAP per trade, rounded down.

```cpp starter
#include <iostream>

int main() {
    long long w, t, price, qty;
    std::cin >> w;
    while (std::cin >> t >> price >> qty) std::cout << price << '\n';
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <tuple>

int main() {
    long long w, t, price, qty;
    std::cin >> w;
    std::deque<std::tuple<long long, long long, long long>> window;
    long long notional = 0, volume = 0;
    while (std::cin >> t >> price >> qty) {
        window.push_back({t, price, qty});
        notional += price * qty;
        volume += qty;
        while (std::get<0>(window.front()) <= t - w) {   // the new trade itself always stays (w >= 1)
            auto [ot, op, oq] = window.front();
            notional -= op * oq;
            volume -= oq;
            window.pop_front();
        }
        std::cout << notional / volume << '\n';
    }
}
```

```hint
Same running sums, but evict from the front **while** the oldest trade's time is `<= t - W`. Each trade
is pushed and popped once: amortized `O(1)`.
```

```hint
The window size is now unbounded by a count. State the new overflow bound: with up to `2 * 10^5` trades
in the window, `2 * 10^5 * 10^12 = 2 * 10^17` still fits.
```

```stdin
10
0 100 10
5 110 10
10 120 10
15 90 30
30 50 1
```

```expected
100
105
115
97
50
```

```stdin
1
7 10 1
7 20 1
8 40 2
```

```expected hidden
10
15
40
```
:::

## Round 2: trading with a model

:::exercise At most k transactions {medium}
Given daily prices, find the maximum profit with at most `k` buy-sell transactions (you must sell before
buying again; a transaction buys on one day and sells on a later day).

**Input:** test cases until end of input: `k n`, then `n` prices (`k <= 100`, `n <= 10^4`, prices
`<= 10^6`).

**Output:** the maximum profit per test case.

**Example:** `k = 2`, prices `3 2 6 5 0 3`: buy at 2 sell at 6, buy at 0 sell at 3: `7`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    int k, n;
    while (std::cin >> k >> n) {
        std::vector<long long> p(n);
        for (auto& x : p) std::cin >> x;
        std::cout << 0 << '\n';
    }
}
```

```cpp solution
#include <algorithm>
#include <climits>
#include <iostream>
#include <vector>

int main() {
    int k, n;
    while (std::cin >> k >> n) {
        std::vector<long long> p(n);
        for (auto& x : p) std::cin >> x;
        // hold[j]: best cash while holding a share during transaction j; cash[j]: after completing j sells.
        std::vector<long long> hold(k + 1, LLONG_MIN / 2), cash(k + 1, 0);
        for (long long price : p)
            for (int j = 1; j <= k; ++j) {
                hold[j] = std::max(hold[j], cash[j - 1] - price);   // buy, starting transaction j
                cash[j] = std::max(cash[j], hold[j] + price);       // sell, completing transaction j
            }
        std::cout << (k > 0 ? cash[k] : 0) << '\n';
    }
}
```

```hint
A state machine per transaction count: `hold[j]` (bought for the `j`-th time, not yet sold) and `cash[j]`
(sold `j` times). For each day: `hold[j] = max(hold[j], cash[j-1] - price)`,
`cash[j] = max(cash[j], hold[j] + price)`.
```

```hint
`O(n * k)` time and `O(k)` memory. When `k >= n / 2` the limit doesn't bind and the answer is the sum of
all positive day-to-day differences: a classic optimization to mention.
```

```stdin
2 6
3 2 6 5 0 3
2 3
2 4 1
```

```expected
7
2
```

```stdin
0 3
1 2 3
1 5
7 6 4 3 1
3 8
1 3 2 8 4 9 1 10
```

```expected hidden
0
0
21
```
:::

:::exercise Follow-up: fees and a cooldown {medium}
"Now there is no limit on the number of transactions, but each completed transaction pays a fee `F`, and
after selling you must wait one day before buying again (cooldown)."

**Input:** test cases: `F n`, then `n` prices.

**Output:** the maximum profit per test case.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    long long f;
    int n;
    while (std::cin >> f >> n) {
        std::vector<long long> p(n);
        for (auto& x : p) std::cin >> x;
        std::cout << 0 << '\n';
    }
}
```

```cpp solution
#include <algorithm>
#include <climits>
#include <iostream>
#include <vector>

int main() {
    long long f;
    int n;
    while (std::cin >> f >> n) {
        std::vector<long long> p(n);
        for (auto& x : p) std::cin >> x;
        long long hold = LLONG_MIN / 2;   // holding a share
        long long sold = LLONG_MIN / 2;   // sold today: tomorrow is a cooldown day
        long long rest = 0;              // free to buy
        for (long long price : p) {
            long long newHold = std::max(hold, rest - price);
            long long newSold = hold + price - f;
            long long newRest = std::max(rest, sold);
            hold = newHold;
            sold = newSold;
            rest = newRest;
        }
        std::cout << std::max(rest, sold) << '\n';
    }
}
```

```hint
Three states per day: **holding**, **just sold** (can't buy tomorrow), **resting** (free to buy). Write the
transitions between yesterday's and today's states, then roll them with three variables.
```

```hint
Compute all three new values from the **old** ones before assigning, or a sale and a buy can sneak into the
same day.
```

```stdin
0 5
1 2 3 0 2
2 6
1 3 2 8 4 9
```

```expected
3
6
```

```stdin
0 1
5
1 4
1 1 1 9
10 4
1 5 2 8
```

```expected hidden
0
7
0
```
:::

:::quiz
A candidate stores price levels in a `std::map<long, Level>`. The interviewer asks for something faster
for an instrument whose price rarely moves more than 1000 ticks from the open. What is the standard
answer?

- [ ] `std::unordered_map<long, Level>`, for `O(1)` average lookup
- [x] A flat array of levels indexed by `price - basePrice`, plus the index of the best level
- [ ] A `std::list` of levels kept sorted
- [ ] A `std::vector` of levels sorted by price with binary search

Direct indexing is `O(1)` with no hashing and no pointer chasing, and neighbouring levels are adjacent in
memory. Finding the next best level after the best one empties is a short scan (or a bitmap with
`countr_zero`). `unordered_map` can't find the best price.
:::

## Round 3: market data

:::exercise Top of book from a feed {medium}
An exchange feed sends order-level messages. Maintain the book and print the **top of book** after every
message.

**Messages:**

- `add ID buy|sell PRICE QTY`
- `mod ID QTY`: the order's remaining quantity is now `QTY` (`QTY > 0`)
- `del ID`

All messages are valid (ids exist when modified or deleted, ids are not reused).

**Output:** after each message, `bid PRICE QTY ask PRICE QTY`, where each side is the best price and the
**total** quantity at that price, or `bid - ask -` style `-` when a side is empty (for example
`bid 100 25 ask -`).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        std::string rest;
        std::getline(std::cin, rest);
        std::cout << "bid - ask -\n";
    }
}
```

```cpp solution
#include <functional>
#include <iostream>
#include <map>
#include <string>
#include <unordered_map>

struct Order {
    bool buy;
    long long price, qty;
};

std::map<long long, long long, std::greater<>> bids;   // price -> total qty
std::map<long long, long long> asks;
std::unordered_map<long long, Order> orders;

void adjust(bool buy, long long price, long long delta) {
    if (buy) {
        if ((bids[price] += delta) == 0) bids.erase(price);
    } else {
        if ((asks[price] += delta) == 0) asks.erase(price);
    }
}

template <class Book>
void printSide(const char* name, const Book& book) {
    std::cout << name;
    if (book.empty()) std::cout << " -";
    else std::cout << ' ' << book.begin()->first << ' ' << book.begin()->second;
}

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        long long id;
        std::cin >> id;
        if (cmd == "add") {
            std::string side;
            long long price, qty;
            std::cin >> side >> price >> qty;
            orders[id] = {side == "buy", price, qty};
            adjust(side == "buy", price, qty);
        } else if (cmd == "mod") {
            long long qty;
            std::cin >> qty;
            Order& o = orders[id];
            adjust(o.buy, o.price, qty - o.qty);
            o.qty = qty;
        } else if (cmd == "del") {
            Order o = orders[id];
            adjust(o.buy, o.price, -o.qty);
            orders.erase(id);
        }
        printSide("bid", bids);
        std::cout << ' ';
        printSide("ask", asks);
        std::cout << '\n';
    }
}
```

```hint
Keep `id -> (side, price, qty)` and, per side, an ordered map `price -> total quantity`. Every message is a
delta to one price level; erase the level when its total reaches zero so `begin()` is always the best.
```

```stdin
add 1 buy 100 10
add 2 buy 100 15
add 3 sell 102 5
add 4 buy 101 1
mod 2 5
del 4
del 3
```

```expected
bid 100 10 ask -
bid 100 25 ask -
bid 100 25 ask 102 5
bid 101 1 ask 102 5
bid 101 1 ask 102 5
bid 100 15 ask 102 5
bid 100 15 ask -
```

```stdin
add 7 sell 50 3
add 8 sell 49 1
del 8
mod 7 9
del 7
```

```expected hidden
bid - ask 50 3
bid - ask 49 1
bid - ask 50 3
bid - ask 50 9
bid - ask -
```
:::

:::exercise Follow-up: sequence numbers, gaps and crossed books {hard}
"Real feeds are UDP multicast: messages carry sequence numbers and can be lost, duplicated or reordered.
Handle that."

Every message now starts with a sequence number: `SEQ add ...`, `SEQ mod ...`, `SEQ del ...`. The first
expected sequence number is `1`. For each message:

- `SEQ` smaller than expected: a duplicate or a late packet; print `stale SEQ` and ignore it.
- `SEQ` larger than expected: print `gap EXPECTED-(SEQ-1)` (the missing range, e.g. `gap 4-5`), then
  the book can no longer be trusted: clear it entirely, print `reset`, and set the expected number to
  `SEQ + 1` **without applying this message** (wait for fresh state).
- `SEQ` equal to expected: apply it and advance. While recovering after a reset, a `mod` or `del` for an
  unknown id is ignored silently; otherwise apply as before.

After every applied message print the top of book as before, followed by ` CROSSED` if the best bid is
`>=` the best ask (a sign of a missed message).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) std::cout << "bid - ask -\n";
}
```

```cpp solution
#include <functional>
#include <iostream>
#include <map>
#include <string>
#include <unordered_map>

struct Order {
    bool buy;
    long long price, qty;
};

std::map<long long, long long, std::greater<>> bids;
std::map<long long, long long> asks;
std::unordered_map<long long, Order> orders;

void adjust(bool buy, long long price, long long delta) {
    if (buy) {
        if ((bids[price] += delta) == 0) bids.erase(price);
    } else {
        if ((asks[price] += delta) == 0) asks.erase(price);
    }
}

template <class Book>
void printSide(const char* name, const Book& book) {
    std::cout << name;
    if (book.empty()) std::cout << " -";
    else std::cout << ' ' << book.begin()->first << ' ' << book.begin()->second;
}

int main() {
    long long seq, expected = 1;
    std::string cmd;
    while (std::cin >> seq >> cmd) {
        long long id;
        std::cin >> id;
        std::string side;
        long long price = 0, qty = 0;
        if (cmd == "add") std::cin >> side >> price >> qty;
        else if (cmd == "mod") std::cin >> qty;
        if (seq < expected) {
            std::cout << "stale " << seq << '\n';
            continue;
        }
        if (seq > expected) {
            std::cout << "gap " << expected << '-' << seq - 1 << '\n';
            bids.clear();
            asks.clear();
            orders.clear();
            std::cout << "reset\n";
            expected = seq + 1;
            continue;
        }
        ++expected;
        if (cmd == "add") {
            orders[id] = {side == "buy", price, qty};
            adjust(side == "buy", price, qty);
        } else {
            auto it = orders.find(id);
            if (it == orders.end()) continue;   // unknown after a reset: ignore silently
            Order& o = it->second;
            if (cmd == "mod") {
                adjust(o.buy, o.price, qty - o.qty);
                o.qty = qty;
            } else {
                adjust(o.buy, o.price, -o.qty);
                orders.erase(it);
            }
        }
        printSide("bid", bids);
        std::cout << ' ';
        printSide("ask", asks);
        if (!bids.empty() && !asks.empty() && bids.begin()->first >= asks.begin()->first) std::cout << " CROSSED";
        std::cout << '\n';
    }
}
```

```hint
Parse the whole message first (so the stream stays in sync even for messages you drop), then decide by
comparing `SEQ` with the expected number.
```

```hint
A silently ignored `mod`/`del` for an unknown id prints nothing at all, not even the top of book, since
nothing was applied. Only applied messages print the book.
```

```stdin
1 add 1 buy 100 10
2 add 2 sell 101 5
2 add 2 sell 101 5
3 mod 1 4
6 add 9 sell 105 1
7 del 1
8 add 3 buy 99 2
9 add 4 sell 98 1
```

```expected
bid 100 10 ask -
bid 100 10 ask 101 5
stale 2
bid 100 4 ask 101 5
gap 4-5
reset
bid 99 2 ask -
bid 99 2 ask 98 1 CROSSED
```

```stdin
3 add 1 buy 10 1
1 add 2 buy 11 1
4 add 3 sell 12 1
5 del 3
6 mod 3 5
```

```expected hidden
gap 1-2
reset
stale 1
bid - ask 12 1
bid - ask -
```

```stdin
1 add 1 buy 100 5
2 add 2 sell 100 5
3 del 2
4 mod 1 1
```

```expected hidden
bid 100 5 ask -
bid 100 5 ask 100 5 CROSSED
bid 100 5 ask -
bid 100 1 ask -
```
:::

:::quiz
A market-data thread spins waiting for a flag written by another thread: `while (!ready) {}` with
`bool ready;` (not atomic). With `-O2` it never exits even after the other thread sets `ready = true`. Why?

- [ ] The CPU cache never sees the update without `volatile`
- [x] The unsynchronized read is a data race (undefined behavior), so the compiler may hoist the load out of
  the loop and spin forever on a register copy
- [ ] `-O2` removes the other thread's store as dead code
- [ ] Spinning is not allowed on Linux

Make it `std::atomic<bool>` (acquire load, release store). Caches are coherent on x86 and ARM; the problem
is the compiler, which is entitled to assume no other thread changes a plain variable.
:::
