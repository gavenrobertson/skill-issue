---
title: "Systems and Low-Level Rounds: Challenges"
summary: A timed 75-minute systems round - a longest-prefix-match router, a matching engine with market, IOC and amend semantics, a hashed timing wheel, and a strict fixed-point price parser - each with the follow-up an interviewer would ask next.
---

## The round

This is the shape of a final systems or low-latency onsite: **75 minutes, four problems**. The problems
are not algorithmically deep; what is graded is that every edge case in the specification is handled, the
data structures have the right complexity, and you can say where the time goes. Before coding each one,
write down the invariants of your data structure; after coding, walk one tricky input through by hand.

Each problem ends with a **Follow-up:** paragraph: the question you'd get in the last minutes.

## Warm-up: predict the output

:::quiz
On x86-64 Linux, what does this print?

```cpp
struct alignas(64) Counter { long value; };
struct Pair { char tag; Counter c; };
std::cout << sizeof(Counter) << ' ' << alignof(Pair) << ' ' << sizeof(Pair);
```

- [ ] `8 8 16`
- [ ] `64 8 72`
- [x] `64 64 128`
- [ ] `64 64 72`

`alignas(64)` raises `Counter`'s alignment, and its size is rounded up to a multiple of it. `Pair` inherits
the 64-byte alignment: `tag` at 0, 63 bytes of padding, `c` at 64, total 128.
:::

:::quiz
What does this print?

```cpp
std::uint8_t a = 200, b = 100;
auto c = a + b;
std::uint8_t d = a + b;
std::cout << c << ' ' << +d << ' ' << sizeof(c);
```

- [ ] `44 44 1`
- [x] `300 44 4`
- [ ] `300 300 4`
- [ ] Undefined behavior: unsigned overflow

Both operands are promoted to `int` before the addition, so `c` is an `int` holding 300 (4 bytes). Storing
300 into a `uint8_t` converts modulo 256: 44. (Unsigned arithmetic never has UB; it wraps.) The unary `+`
prints `d` as a number instead of a character.
:::

## Problems

:::exercise Longest-prefix-match router {hard}
Implement an IPv4 routing table: routes are prefixes in CIDR notation, and a lookup returns the route with
the **longest** prefix that contains the address.

**Input commands** (up to `2 * 10^5`):

- `add A.B.C.D/LEN HOP`: add or replace the route for that prefix (`0 <= LEN <= 32`; bits of the address
  beyond `LEN` may be set and must be ignored, so `10.1.2.3/8` means `10.0.0.0/8`)
- `del A.B.C.D/LEN`: remove that exact prefix; print `no such route` if absent
- `lookup A.B.C.D`: print `A.B.C.D -> HOP (P/LEN)` where `P/LEN` is the matching prefix in canonical form
  (host bits zero), or `A.B.C.D -> unreachable`

Each operation must take `O(32)`.

**Follow-up:** "A router must do 100 million lookups per second. What changes?" A binary trie costs up to
32 dependent memory accesses per lookup. Multibit tries (stride 8 or 16), DIR-24-8 (a 2^24-entry table
indexed by the top 24 bits, with a second level for longer prefixes), or Poptrie (bitmap-compressed
nodes with popcount indexing) cut that to 1-3 cache misses. Updates become more expensive, which is the
right trade for a routing table.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd, arg;
    while (std::cin >> cmd >> arg) {
        if (cmd == "add") { std::string hop; std::cin >> hop; }
        else if (cmd == "lookup") std::cout << arg << " -> unreachable\n";
    }
}
```

```cpp solution
#include <array>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

std::uint32_t parseIp(const std::string& s) {
    std::uint32_t ip = 0, part = 0;
    for (char c : s) {
        if (c == '.') {
            ip = ip << 8 | part;
            part = 0;
        } else {
            part = part * 10 + static_cast<std::uint32_t>(c - '0');
        }
    }
    return ip << 8 | part;
}

std::string formatIp(std::uint32_t ip) {
    return std::to_string(ip >> 24) + '.' + std::to_string(ip >> 16 & 255) + '.' + std::to_string(ip >> 8 & 255) +
           '.' + std::to_string(ip & 255);
}

std::uint32_t maskFor(int len) { return len == 0 ? 0u : ~0u << (32 - len); }   // avoid shifting by 32

struct Node {
    std::array<int, 2> child{-1, -1};
    int hop = -1;   // index into hops, -1 = no route ends here
};

std::vector<Node> nodes(1);
std::vector<std::string> hops;

int walk(std::uint32_t ip, int len, bool create) {
    int cur = 0;
    for (int b = 0; b < len; ++b) {
        int bit = static_cast<int>(ip >> (31 - b) & 1u);
        if (nodes[cur].child[bit] < 0) {
            if (!create) return -1;
            nodes[cur].child[bit] = static_cast<int>(nodes.size());
            nodes.emplace_back();
        }
        cur = nodes[cur].child[bit];
    }
    return cur;
}

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::string cmd, arg;
    while (std::cin >> cmd >> arg) {
        if (cmd == "add" || cmd == "del") {
            auto slash = arg.find('/');
            int len = std::stoi(arg.substr(slash + 1));
            std::uint32_t prefix = parseIp(arg.substr(0, slash)) & maskFor(len);
            if (cmd == "add") {
                std::string hop;
                std::cin >> hop;
                int n = walk(prefix, len, true);
                hops.push_back(hop);
                nodes[n].hop = static_cast<int>(hops.size()) - 1;
            } else {
                int n = walk(prefix, len, false);
                if (n < 0 || nodes[n].hop < 0) std::cout << "no such route\n";
                else nodes[n].hop = -1;
            }
        } else if (cmd == "lookup") {
            std::uint32_t ip = parseIp(arg);
            int cur = 0, bestHop = nodes[0].hop, bestLen = 0;
            for (int b = 0; b < 32; ++b) {
                int next = nodes[cur].child[ip >> (31 - b) & 1u];
                if (next < 0) break;
                cur = next;
                if (nodes[cur].hop >= 0) {
                    bestHop = nodes[cur].hop;
                    bestLen = b + 1;
                }
            }
            if (bestHop < 0) std::cout << arg << " -> unreachable\n";
            else
                std::cout << arg << " -> " << hops[bestHop] << " (" << formatIp(ip & maskFor(bestLen)) << '/'
                          << bestLen << ")\n";
        }
    }
}
```

```hint
A binary trie over the address bits, most significant first: a route of length `LEN` marks the node
reached after `LEN` steps. A lookup walks the address's bits and remembers the **last** marked node it
passed (including the root, for a `/0` default route).
```

```hint
`~0u << 32` is undefined: build the mask for length 0 separately. Mask the prefix before inserting so
host bits don't create wrong paths.
```

```stdin
add 10.0.0.0/8 core
add 10.1.0.0/16 east
add 10.1.2.0/24 rack7
lookup 10.1.2.3
lookup 10.1.9.9
lookup 10.200.0.1
lookup 11.0.0.1
add 0.0.0.0/0 internet
lookup 11.0.0.1
```

```expected
10.1.2.3 -> rack7 (10.1.2.0/24)
10.1.9.9 -> east (10.1.0.0/16)
10.200.0.1 -> core (10.0.0.0/8)
11.0.0.1 -> unreachable
11.0.0.1 -> internet (0.0.0.0/0)
```

```stdin
add 192.168.1.77/24 lan
lookup 192.168.1.1
del 192.168.1.0/24
lookup 192.168.1.1
del 192.168.1.0/24
add 192.168.1.1/32 host
add 192.168.1.1/32 host2
lookup 192.168.1.1
lookup 192.168.1.2
del 192.168.0.0/16
```

```expected
192.168.1.1 -> lan (192.168.1.0/24)
192.168.1.1 -> unreachable
no such route
192.168.1.1 -> host2 (192.168.1.1/32)
192.168.1.2 -> unreachable
no such route
```

```stdin
add 128.0.0.0/1 upper
add 0.0.0.0/1 lower
add 255.255.255.255/32 top
lookup 255.255.255.255
lookup 255.255.255.254
lookup 127.255.255.255
del 0.0.0.0/0
del 128.0.0.0/1
lookup 200.1.1.1
```

```expected hidden
255.255.255.255 -> top (255.255.255.255/32)
255.255.255.254 -> upper (128.0.0.0/1)
127.255.255.255 -> lower (0.0.0.0/1)
no such route
200.1.1.1 -> unreachable
```
:::

:::exercise Matching engine with market, IOC and amend {hard}
Extend the order book from lesson 5 (same `book` output and `trade` lines, same duplicate-id `reject ID`
rule) with the order types real venues have:

- `limit ID SIDE PRICE QTY` as before, and `limit ID SIDE PRICE QTY ioc`: **immediate-or-cancel**: match
  what you can, then print `expired ID REMAINING` instead of resting (only if `REMAINING > 0`).
- `market ID SIDE QTY`: match against the best prices with no limit; an unfilled remainder prints
  `expired ID REMAINING`.
- `amend ID NEWQTY`: for a resting order with remaining quantity `R`: if `NEWQTY == 0`, cancel it (print
  `cancelled ID R`); if `NEWQTY < R`, reduce it **in place, keeping its time priority**; if `NEWQTY > R`,
  set it to `NEWQTY` and move it to the **back** of its price level (it loses priority); if equal, do
  nothing. Print `amended ID NEWQTY` in the last three cases. A non-resting `ID` prints
  `reject amend ID`.
- `cancel ID`: as before.

**Follow-up:** "Two orders from the same firm would trade with each other. How do you add self-trade
prevention?" Each order carries an owner id; when the incoming and resting owners match, apply a policy:
cancel the resting order, cancel the incoming one, or cancel both (decrement-and-cancel is another variant).
It must be decided **before** printing a trade, and the policy must be deterministic.

```cpp starter
#include <iostream>
#include <sstream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        in >> cmd;
        if (cmd == "book") std::cout << "---\n";
    }
}
```

```cpp solution
#include <algorithm>
#include <climits>
#include <functional>
#include <iostream>
#include <iterator>
#include <list>
#include <map>
#include <sstream>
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

std::map<long long, Level, std::greater<>> bids;
std::map<long long, Level> asks;
std::unordered_map<long long, Locator> resting;
std::unordered_set<long long> seen;

template <class Book>
long long match(Book& book, bool incomingBuy, long long id, long long price, long long qty) {
    while (qty > 0 && !book.empty()) {
        auto level = book.begin();
        if (incomingBuy ? level->first > price : level->first < price) break;
        Level& orders = level->second;
        while (qty > 0 && !orders.empty()) {
            Order& r = orders.front();
            long long q = std::min(qty, r.qty);
            std::cout << "trade " << (incomingBuy ? id : r.id) << ' ' << (incomingBuy ? r.id : id) << ' '
                      << level->first << ' ' << q << '\n';
            qty -= q;
            r.qty -= q;
            if (r.qty == 0) {
                resting.erase(r.id);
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
void removeResting(Book& book, const Locator& loc) {
    auto lvl = book.find(loc.price);
    lvl->second.erase(loc.it);
    if (lvl->second.empty()) book.erase(lvl);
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

void submit(long long id, bool buy, long long price, long long qty, bool restRemainder) {
    if (!seen.insert(id).second) {
        std::cout << "reject " << id << '\n';
        return;
    }
    long long left = buy ? match(asks, true, id, price, qty) : match(bids, false, id, price, qty);
    if (left == 0) return;
    if (!restRemainder) std::cout << "expired " << id << ' ' << left << '\n';
    else if (buy) rest(bids, true, id, price, left);
    else rest(asks, false, id, price, left);
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "limit") {
            long long id, price, qty;
            std::string side, flag;
            in >> id >> side >> price >> qty >> flag;
            submit(id, side == "buy", price, qty, flag != "ioc");
        } else if (cmd == "market") {
            long long id, qty;
            std::string side;
            in >> id >> side >> qty;
            bool buy = side == "buy";
            submit(id, buy, buy ? LLONG_MAX : LLONG_MIN, qty, false);
        } else if (cmd == "cancel" || cmd == "amend") {
            long long id, newQty = 0;
            in >> id;
            if (cmd == "amend") in >> newQty;
            auto f = resting.find(id);
            if (f == resting.end()) {
                std::cout << (cmd == "amend" ? "reject amend " : "reject cancel ") << id << '\n';
                continue;
            }
            Locator loc = f->second;
            long long cur = loc.it->qty;
            if (cmd == "cancel" || newQty == 0) {
                if (loc.buy) removeResting(bids, loc);
                else removeResting(asks, loc);
                resting.erase(f);
                std::cout << "cancelled " << id << ' ' << cur << '\n';
            } else if (newQty < cur) {
                loc.it->qty = newQty;                         // keeps its place in the queue
                std::cout << "amended " << id << ' ' << newQty << '\n';
            } else if (newQty > cur) {
                if (loc.buy) { removeResting(bids, loc); rest(bids, true, id, loc.price, newQty); }
                else { removeResting(asks, loc); rest(asks, false, id, loc.price, newQty); }
                std::cout << "amended " << id << ' ' << newQty << '\n';
            }
        } else if (cmd == "book") {
            printSide(asks, "ask", true);
            printSide(bids, "bid", false);
            std::cout << "---\n";
        }
    }
}
```

```hint
All three order types share one matching routine; they differ only in the price limit (a market order's
limit is "anything": the largest or smallest representable price) and in what happens to the remainder:
rest it, or print `expired`.
```

```hint
Amend down: change the quantity in place. Amend up: erase the order from its level and push it at the
back, updating its locator (the old list iterator is invalid after erasing).
```

```stdin
limit 1 sell 100 5
limit 2 sell 100 5
limit 3 sell 102 5
market 4 buy 7
book
limit 5 buy 101 10 ioc
limit 6 buy 103 4 ioc
book
```

```expected
trade 4 1 100 5
trade 4 2 100 2
ask 102 5 1
ask 100 3 1
---
trade 5 2 100 3
expired 5 7
trade 6 3 102 4
ask 102 1 1
---
```

```stdin
limit 1 buy 50 5
limit 2 buy 50 5
amend 1 3
limit 3 sell 50 4
book
amend 1 10
amend 2 1
limit 4 sell 50 2
book
amend 2 0
amend 2 5
market 5 sell 100
```

```expected
amended 1 3
trade 1 3 50 3
trade 2 3 50 1
bid 50 4 1
---
reject amend 1
amended 2 1
trade 2 4 50 1
ask 50 1 1
---
reject amend 2
reject amend 2
expired 5 100
```

```stdin
limit 1 sell 10 5
limit 2 sell 10 5
amend 1 6
limit 3 buy 10 5
book
limit 3 buy 10 1
market 9 buy 0
limit 4 sell 9 1 ioc
book
```

```expected hidden
amended 1 6
trade 3 2 10 5
ask 10 6 1
---
reject 3
expired 4 1
ask 10 6 1
---
```
:::

:::exercise Hashed timing wheel {hard}
Network stacks and exchanges keep millions of timers (retransmits, timeouts, order expiry) and need `O(1)`
start and cancel. Implement a **hashed timing wheel** with `S` slots: a timer due at tick `T` lives in slot
`T % S` with a "rounds remaining" count, and each tick only visits one slot.

Semantics (these define the output, so any correct design prints the same): time starts at 0. `add ID D`
schedules timer `ID` to fire at `now + D` (`D >= 1`). `cancel ID` removes a pending timer (print
`cancelled ID`, or `no timer ID`). `tick N` advances time by `N` ticks, one at a time; at each tick `T`,
the timers due at `T` fire in the order they were **added**, printing `t=T fire ID`. A fired or cancelled
id may be added again. `gen N S SEED` runs a generated workload (below) on a fresh wheel and prints a
checksum.

**Input:** first line `wheel S` (`1 <= S <= 4096`), then commands. For `gen`, using splitmix64 with
`state = SEED`: repeat `N` times: `r = splitmix64(state)`; if `r % 10 < 6`, add id `r >> 40` with delay
`1 + (r >> 8) % 5000` (if that id is pending, cancel it first, silently); if `r % 10 < 8`, cancel id
`(r >> 40) - 1` silently if pending; otherwise tick `1 + (r >> 20) % 100` ticks. Then tick until no timers
remain. Print `fired F checksum C` where `C` is the sum over fires of `(id * 31 + T) % 1000000007`, taken mod
`1000000007`. Don't print the individual fires in `gen`.

**Constraints:** `add` and `cancel` in `O(1)` (average); no ordered maps, sets or heaps.

**Follow-up:** "Delays range from 1 ms to 1 hour with 1 ms ticks. How many slots?" With one wheel, either a
huge array or many rounds per slot (each tick rescans long-lived timers). **Hierarchical** wheels (like a
clock: milliseconds, seconds, minutes) keep every level small and cascade timers down a level when its
coarser slot comes due: the design of the Linux kernel timers and Kafka's purgatory.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    long long s;
    std::cin >> cmd >> s;
    while (std::cin >> cmd) {
        long long a, b;
        if (cmd == "add") std::cin >> a >> b;
        else if (cmd == "cancel") { std::cin >> a; std::cout << "no timer " << a << '\n'; }
        else if (cmd == "tick") std::cin >> a;
        else if (cmd == "gen") { long long c; std::cin >> a >> b >> c; std::cout << "fired 0 checksum 0\n"; }
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <iterator>
#include <list>
#include <string>
#include <unordered_map>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& x) {
    std::uint64_t z = (x += 0x9E3779B97F4A7C15ULL);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
    return z ^ (z >> 31);
}

class TimingWheel {
    struct Timer {
        std::uint64_t id;
        std::uint64_t rounds;   // full revolutions still to wait
    };
    using Slot = std::list<Timer>;

public:
    explicit TimingWheel(std::size_t slots) : slots_(slots) {}

    void add(std::uint64_t id, std::uint64_t delay) {
        std::uint64_t due = now_ + delay;
        std::size_t slot = static_cast<std::size_t>(due % slots_.size());
        // The slot is visited at now+1, now+2, ...: the first visit at or after `due` is `due` itself,
        // after (delay - 1) / S full extra revolutions.
        Slot& s = slots_[slot];
        s.push_back({id, (delay - 1) / slots_.size()});
        where_[id] = {slot, std::prev(s.end())};
    }

    bool cancel(std::uint64_t id) {
        auto f = where_.find(id);
        if (f == where_.end()) return false;
        slots_[f->second.first].erase(f->second.second);
        where_.erase(f);
        return true;
    }

    bool pending(std::uint64_t id) const { return where_.count(id) != 0; }
    bool empty() const { return where_.empty(); }

    template <class OnFire>
    void tick(OnFire onFire) {
        ++now_;
        Slot& s = slots_[now_ % slots_.size()];
        for (auto it = s.begin(); it != s.end();) {
            if (it->rounds == 0) {
                std::uint64_t id = it->id;
                where_.erase(id);
                it = s.erase(it);
                onFire(id, now_);
            } else {
                --it->rounds;
                ++it;
            }
        }
    }

private:
    std::vector<Slot> slots_;
    std::unordered_map<std::uint64_t, std::pair<std::size_t, Slot::iterator>> where_;
    std::uint64_t now_ = 0;
};

int main() {
    std::string cmd;
    std::size_t s;
    std::cin >> cmd >> s;
    TimingWheel wheel(s);
    while (std::cin >> cmd) {
        if (cmd == "add") {
            std::uint64_t id, d;
            std::cin >> id >> d;
            wheel.add(id, d);
        } else if (cmd == "cancel") {
            std::uint64_t id;
            std::cin >> id;
            if (wheel.cancel(id)) std::cout << "cancelled " << id << '\n';
            else std::cout << "no timer " << id << '\n';
        } else if (cmd == "tick") {
            long long n;
            std::cin >> n;
            for (long long i = 0; i < n; ++i)
                wheel.tick([](std::uint64_t id, std::uint64_t t) { std::cout << "t=" << t << " fire " << id << '\n'; });
        } else if (cmd == "gen") {
            std::uint64_t n, slots, seed;
            std::cin >> n >> slots >> seed;
            TimingWheel w(static_cast<std::size_t>(slots));
            const std::uint64_t MOD = 1'000'000'007;
            std::uint64_t fired = 0, checksum = 0;
            auto onFire = [&](std::uint64_t id, std::uint64_t t) {
                ++fired;
                checksum = (checksum + (id * 31 + t) % MOD) % MOD;
            };
            for (std::uint64_t i = 0; i < n; ++i) {
                std::uint64_t r = splitmix64(seed);
                if (r % 10 < 6) {
                    std::uint64_t id = r >> 40;
                    w.cancel(id);
                    w.add(id, 1 + (r >> 8) % 5000);
                } else if (r % 10 < 8) {
                    w.cancel((r >> 40) - 1);
                } else {
                    std::uint64_t k = 1 + (r >> 20) % 100;
                    for (std::uint64_t j = 0; j < k; ++j) w.tick(onFire);
                }
            }
            while (!w.empty()) w.tick(onFire);
            std::cout << "fired " << fired << " checksum " << checksum << '\n';
        }
    }
}
```

```hint
Slot of a timer: `(now + D) % S`. It must survive `(D - 1) / S` visits of that slot before firing (the
first visit to its slot after `now` is at most `S` ticks away). On each tick, walk the current slot: fire
the timers with `rounds == 0`, decrement the others.
```

```hint
Appending to the slot's list keeps "added earlier fires earlier" for equal due times, because timers due at
the same tick always share a slot. Keep `id -> (slot, list iterator)` for `O(1)` cancel.
```

```checks
mustnot priority_queue|std::map|std::set|multimap|multiset :: Use a timing wheel, not an ordered structure.
```

```stdin
wheel 8
add 1 3
add 2 11
add 3 3
add 4 8
tick 4
cancel 2
add 2 1
cancel 9
tick 10
```

```expected
t=3 fire 1
t=3 fire 3
cancelled 2
no timer 9
t=5 fire 2
t=8 fire 4
```

```stdin
wheel 1
add 5 2
add 6 1
add 7 2
tick 1
add 6 1
tick 3
cancel 5
```

```expected
t=1 fire 6
t=2 fire 5
t=2 fire 7
t=2 fire 6
no timer 5
```

```stdin
wheel 4
add 1 4
add 2 8
add 3 12
tick 3
add 4 1
tick 9
gen 200000 256 42
```

```expected hidden
t=4 fire 1
t=4 fire 4
t=8 fire 2
t=12 fire 3
fired 119760 checksum 830959004
```

```stdin
wheel 4096
gen 300000 4096 7
gen 100000 3 9
```

```expected hidden
fired 179703 checksum 828996620
fired 59935 checksum 772088852
```
:::

:::exercise Strict fixed-point price parser {hard}
Trading systems convert decimal prices to integers once, at the edge, and reject anything suspicious.
Write the parser and the formatter.

**Input commands:**

- `parse SCALE TEXT` (`0 <= SCALE <= 9`): convert `TEXT` to the integer `value * 10^SCALE` as a
  `long long`. Accept an optional leading `-`, at least one digit before an optional `.`, and at least one
  digit after it if a `.` is present. Leading zeros are fine. Digits beyond `SCALE` decimal places are
  allowed only if they are all `0`. Output `TEXT = N`, or one error:
  `TEXT: malformed` (bad syntax, including `+`, spaces, empty parts, `-0` is allowed),
  `TEXT: off tick` (non-zero digits beyond `SCALE`), `TEXT: overflow` (outside the `long long` range;
  note `-9223372036854775808` at scale 0 is valid). Check in that priority order: malformed first.
- `format SCALE N`: print `N` divided by `10^SCALE` with exactly `SCALE` decimals (no `.` when
  `SCALE = 0`), e.g. `format 2 -5` prints `-0.05`.

No floating point anywhere (the checks enforce it).

**Follow-up:** "Why not just `std::stod` and multiply?" `0.1` has no exact binary representation, so
`stod("4.35") * 100` is `434.99999999999994`, and truncating gives 434: an off-by-one-tick price that
passes every sanity check. Integer parsing is also faster and has no locale surprises. `std::from_chars`
is the right primitive for the integer parts.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd, text;
    int scale;
    while (std::cin >> cmd >> scale >> text) {
        if (cmd == "parse") std::cout << text << ": malformed\n";
        else std::cout << text << '\n';
    }
}
```

```cpp solution
#include <climits>
#include <iostream>
#include <string>

std::string parse(int scale, const std::string& text) {
    std::size_t i = 0;
    bool neg = false;
    if (i < text.size() && text[i] == '-') { neg = true; ++i; }
    std::size_t intStart = i;
    while (i < text.size() && text[i] >= '0' && text[i] <= '9') ++i;
    std::string intPart = text.substr(intStart, i - intStart), frac;
    bool hasDot = false;
    if (i < text.size() && text[i] == '.') {
        hasDot = true;
        std::size_t f = ++i;
        while (i < text.size() && text[i] >= '0' && text[i] <= '9') ++i;
        frac = text.substr(f, i - f);
    }
    if (i != text.size() || intPart.empty() || (hasDot && frac.empty())) return text + ": malformed";
    for (std::size_t k = static_cast<std::size_t>(scale); k < frac.size(); ++k)
        if (frac[k] != '0') return text + ": off tick";
    if (frac.size() > static_cast<std::size_t>(scale)) frac.resize(static_cast<std::size_t>(scale));
    frac.append(static_cast<std::size_t>(scale) - frac.size(), '0');
    // Accumulate the NEGATIVE value so LLONG_MIN fits; check before every step.
    long long v = 0;
    for (char c : intPart + frac) {
        int d = c - '0';
        if (v < (LLONG_MIN + d) / 10) return text + ": overflow";
        v = v * 10 - d;
    }
    if (!neg) {
        if (v == LLONG_MIN) return text + ": overflow";
        v = -v;
    }
    return text + " = " + std::to_string(v);
}

std::string format(int scale, long long n) {
    unsigned long long mag = n < 0 ? 0ULL - static_cast<unsigned long long>(n) : static_cast<unsigned long long>(n);
    std::string digits = std::to_string(mag);
    if (digits.size() <= static_cast<std::size_t>(scale)) digits.insert(0, static_cast<std::size_t>(scale) + 1 - digits.size(), '0');
    std::string out = n < 0 ? "-" : "";
    out += digits.substr(0, digits.size() - static_cast<std::size_t>(scale));
    if (scale > 0) out += '.' + digits.substr(digits.size() - static_cast<std::size_t>(scale));
    return out;
}

int main() {
    std::string cmd, text;
    int scale;
    while (std::cin >> cmd >> scale >> text) {
        if (cmd == "parse") std::cout << parse(scale, text) << '\n';
        else std::cout << format(scale, std::stoll(text)) << '\n';
    }
}
```

```hint
Split the work: a syntax pass that extracts the sign, the integer digits and the fraction digits (and
rejects anything else); a tick pass over fraction digits beyond the scale; then build the digit string
`integer + fraction padded/truncated to SCALE` and convert it with an overflow check before each step.
```

```hint
Accumulating the **negative** value handles `-9223372036854775808` without special cases; for positive
input, `LLONG_MIN` at the end means the value was `2^63`, which overflows.
```

```hint
Formatting: work on the unsigned magnitude, left-pad the digits with zeros to at least `SCALE + 1`
digits, and insert the point `SCALE` digits from the right.
```

```checks
mustnot \bdouble\b|\bfloat\b|stod|stof|strtod|atof :: No floating point.
```

```stdin
parse 2 4.35
parse 2 -0.5
parse 2 1.230
parse 2 1.235
parse 0 007
format 2 435
format 2 -5
format 0 -17
```

```expected
4.35 = 435
-0.5 = -50
1.230 = 123
1.235: off tick
007 = 7
4.35
-0.05
-17
```

```stdin
parse 2 .5
parse 2 5.
parse 2 +5
parse 2 1.2.3
parse 2 --1
parse 2 -
parse 3 12a
parse 0 -0
parse 4 0.00009
```

```expected
.5: malformed
5.: malformed
+5: malformed
1.2.3: malformed
--1: malformed
-: malformed
12a: malformed
-0 = 0
0.00009: off tick
```

```stdin
parse 0 9223372036854775807
parse 0 9223372036854775808
parse 0 -9223372036854775808
parse 0 -9223372036854775809
parse 9 9223372036.854775807
parse 9 9223372036.854775808
parse 2 92233720368547758.0700
parse 1 1.x5
format 9 -9223372036854775808
format 3 0
format 3 1000
```

```expected hidden
9223372036854775807 = 9223372036854775807
9223372036854775808: overflow
-9223372036854775808 = -9223372036854775808
-9223372036854775809: overflow
9223372036.854775807 = 9223372036854775807
9223372036.854775808: overflow
92233720368547758.0700 = 9223372036854775807
1.x5: malformed
-9223372036.854775808
0.000
1.000
```
:::
