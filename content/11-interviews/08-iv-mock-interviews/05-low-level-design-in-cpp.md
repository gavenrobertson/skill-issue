---
title: "The Low-Level Design Round in C++"
summary: How the object-oriented / low-level design round works and how to run it in C++ - clarify, sketch the interfaces, inject the clock, then code - practised on four classics driven by command scripts - a token-bucket rate limiter, an LRU cache with TTL, a logger with levels and pluggable sinks, and a parking lot.
---

## What the round is

Many companies have a **low-level design** (LLD, "object-oriented design", "machine coding") round: design
and implement a small system (a cache, a rate limiter, a logger, an elevator, a parking lot) in about 45-60
minutes. It differs from an algorithm round in what gets graded:

- **Requirements.** You are expected to ask: which operations, what limits, single-threaded or not, what
  happens on bad input, what must be `O(1)`.
- **The model.** Which classes exist, what each one owns, what the interfaces are. In C++ the interviewer
  also watches **ownership** (who holds a `unique_ptr`, what is a non-owning reference), **const-correctness**,
  and whether you reach for inheritance only where there is real polymorphism.
- **Testability.** Anything time-dependent takes a **clock** you can control, instead of calling
  `std::chrono::steady_clock::now()` deep inside. Anything with output takes a **sink** you can replace.
- **Working code.** At the end you run it. A command-script driver (read commands, call the object, print
  results) is the fastest way to demo, and it is exactly how the exercises below are tested.

A good order of work: requirements (5 min), interfaces and data structures on the board (10 min), code the
core (25 min), run a script and discuss extensions (rest).

## Inject time

The single most useful habit in this round is to make time an input. Here is the shape of it:

```cpp run
#include <iostream>
#include <map>
#include <string>

struct Clock {
    virtual ~Clock() = default;
    virtual long long nowMs() const = 0;
};

struct FakeClock : Clock {
    long long t = 0;
    long long nowMs() const override { return t; }
};

class Debouncer {
public:
    explicit Debouncer(const Clock& clock, long long quietMs) : clock_(clock), quietMs_(quietMs) {}
    bool shouldFire(const std::string& key) {      // fire at most once per quiet period per key
        long long now = clock_.nowMs();
        auto [it, inserted] = last_.try_emplace(key, now);
        if (!inserted && now - it->second < quietMs_) return false;
        it->second = now;
        return true;
    }

private:
    const Clock& clock_;                           // non-owning: the clock outlives the debouncer
    long long quietMs_;
    std::map<std::string, long long> last_;
};

int main() {
    FakeClock clock;
    Debouncer d(clock, 100);
    for (long long t : {0, 50, 99, 100, 180, 250}) {
        clock.t = t;
        std::cout << t << ':' << d.shouldFire("disk-full") << ' ';
    }
    std::cout << '\n';
}
```

```output
0:1 50:0 99:0 100:1 180:0 250:1
```

In production the same class gets a `SteadyClock` whose `nowMs()` reads `std::chrono::steady_clock`. Some
codebases avoid the virtual call with a template parameter (`template <class Clock> class Debouncer`); both
are fine answers, and saying why you picked one is worth more than the choice. In the exercises the clock is
simply a time field on every command.

:::exercise Token-bucket rate limiter {medium}
Implement a per-client rate limiter. Each client has a **token bucket** with capacity `C` that starts full
and refills continuously at one token per `R` milliseconds (a request needs one whole token).

**Input:** `C R` on the first line, then commands:

- `req T CLIENT`: a request at time `T` (non-decreasing across all commands). Print `allow` or `deny`.
- `stats`: print `CLIENT allowed denied` for every client seen so far, in name order.

```cpp starter
#include <iostream>
#include <string>

int main() {
    long long c, r;
    std::cin >> c >> r;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "req") {
            long long t;
            std::string client;
            std::cin >> t >> client;
            std::cout << "allow\n";
        }
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <string>

// GCRA ("generic cell rate algorithm"): an exact, integer-only token bucket. Instead of a fractional
// token count, store the theoretical arrival time `tat`: the time at which the bucket would be full
// again. A request at time t is allowed iff the bucket holds a whole token, i.e. tat - t <= (C-1)*R.
class RateLimiter {
public:
    RateLimiter(long long capacity, long long refillMs) : capacity_(capacity), refillMs_(refillMs) {}

    bool allow(const std::string& client, long long t) {
        Client& c = clients_[client];
        long long tat = std::max(c.tat, t);
        bool ok = tat - t <= (capacity_ - 1) * refillMs_;
        if (ok) {
            c.tat = tat + refillMs_;
            ++c.allowed;
        } else {
            ++c.denied;
        }
        return ok;
    }

    void printStats(std::ostream& out) const {
        for (const auto& [name, c] : clients_) out << name << ' ' << c.allowed << ' ' << c.denied << '\n';
    }

private:
    struct Client {
        long long tat = 0;   // <= any request time: the bucket starts full
        long long allowed = 0, denied = 0;
    };
    long long capacity_, refillMs_;
    std::map<std::string, Client> clients_;
};

int main() {
    long long c, r;
    std::cin >> c >> r;
    RateLimiter limiter(c, r);
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "req") {
            long long t;
            std::string client;
            std::cin >> t >> client;
            std::cout << (limiter.allow(client, t) ? "allow" : "deny") << '\n';
        } else if (cmd == "stats") {
            limiter.printStats(std::cout);
        }
    }
}
```

```hint
The naive model stores `tokens` and `lastRefill` and adds `(t - lastRefill) / R` tokens per request; to
stay exact you must advance `lastRefill` by whole multiples of `R` and reset it when the bucket is full.
That works, but there's a neater formulation.
```

```hint
GCRA: keep one number per client, the time `tat` when its bucket will be full again. At time `t`,
`tat - t` (if positive) measures the "debt" in milliseconds; a request is allowed when the debt is at most
`(C - 1) * R`, and an allowed request adds `R` to `tat` (after `tat = max(tat, t)`).
```

```stdin
3 100
req 0 a
req 0 a
req 0 a
req 0 a
req 50 a
req 100 a
req 100 b
req 150 a
req 400 a
req 400 a
req 400 a
req 400 a
stats
```

```expected
allow
allow
allow
deny
deny
allow
allow
deny
allow
allow
allow
deny
a 7 4
b 1 0
```

```stdin
1 10
req 5 x
req 14 x
req 15 x
req 15 y
req 1000000000000 x
stats
```

```expected hidden
allow
deny
allow
allow
allow
x 3 1
y 1 0
```
:::

## Caches

:::exercise LRU cache with TTL {hard}
Implement a cache with a capacity, least-recently-used eviction and per-entry time-to-live.

**Input:** the capacity `N` (at least 1), then commands with non-decreasing times `T`:

- `put T KEY VALUE TTL`: store `KEY -> VALUE`, expiring at time `T + TTL` (`TTL >= 1`). If the key exists,
  replace its value and expiry. The entry becomes the most recently used.
- `get T KEY`: print the value, or `miss`. A hit makes the entry the most recently used.
- `size T`: print the number of live entries.

**Rules:** before executing a command at time `T`, every entry with expiry `<= T` is removed (silently). Then,
when a `put` inserts a **new** key into a full cache, the least recently used entry is evicted and you print
`evict KEY`.

Every command must run in `O(log n)` (amortized): don't scan the whole cache for expired entries.

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    std::size_t cap;
    std::cin >> cap;
    std::map<std::string, std::string> data;   // no eviction, no expiry
    std::string cmd, key, value;
    long long t, ttl;
    while (std::cin >> cmd >> t) {
        if (cmd == "put") {
            std::cin >> key >> value >> ttl;
            data[key] = value;
        } else if (cmd == "get") {
            std::cin >> key;
            auto it = data.find(key);
            std::cout << (it == data.end() ? "miss" : it->second) << '\n';
        } else {
            std::cout << data.size() << '\n';
        }
    }
}
```

```cpp solution
#include <iostream>
#include <list>
#include <optional>
#include <set>
#include <string>
#include <unordered_map>
#include <utility>

class TtlLruCache {
public:
    explicit TtlLruCache(std::size_t capacity) : capacity_(capacity) {}

    std::optional<std::string> put(long long now, const std::string& key, std::string value, long long ttl) {
        expire(now);
        std::optional<std::string> evicted;
        if (auto it = index_.find(key); it != index_.end()) {
            byExpiry_.erase({it->second->expiry, key});
            order_.erase(it->second);
            index_.erase(it);
        } else if (index_.size() == capacity_) {
            Entry& lru = order_.back();
            evicted = lru.key;
            byExpiry_.erase({lru.expiry, lru.key});
            index_.erase(lru.key);
            order_.pop_back();
        }
        order_.push_front({key, std::move(value), now + ttl});
        index_[key] = order_.begin();
        byExpiry_.insert({now + ttl, key});
        return evicted;
    }

    std::optional<std::string> get(long long now, const std::string& key) {
        expire(now);
        auto it = index_.find(key);
        if (it == index_.end()) return std::nullopt;
        order_.splice(order_.begin(), order_, it->second);   // move to front; iterators stay valid
        return it->second->value;
    }

    std::size_t size(long long now) {
        expire(now);
        return index_.size();
    }

private:
    struct Entry {
        std::string key, value;
        long long expiry;
    };

    void expire(long long now) {
        while (!byExpiry_.empty() && byExpiry_.begin()->first <= now) {
            const std::string& key = byExpiry_.begin()->second;
            auto it = index_.find(key);
            order_.erase(it->second);
            index_.erase(it);
            byExpiry_.erase(byExpiry_.begin());
        }
    }

    std::size_t capacity_;
    std::list<Entry> order_;                                            // front = most recently used
    std::unordered_map<std::string, std::list<Entry>::iterator> index_;
    std::set<std::pair<long long, std::string>> byExpiry_;               // earliest expiry first
};

int main() {
    std::size_t cap;
    std::cin >> cap;
    TtlLruCache cache(cap);
    std::string cmd, key, value;
    long long t, ttl;
    while (std::cin >> cmd >> t) {
        if (cmd == "put") {
            std::cin >> key >> value >> ttl;
            if (auto ev = cache.put(t, key, value, ttl)) std::cout << "evict " << *ev << '\n';
        } else if (cmd == "get") {
            std::cin >> key;
            auto v = cache.get(t, key);
            std::cout << (v ? *v : "miss") << '\n';
        } else {
            std::cout << cache.size(t) << '\n';
        }
    }
}
```

```hint
The classic LRU is a `std::list` (recency order) plus a hash map from key to list iterator; `splice`
moves a node to the front in `O(1)` without invalidating iterators.
```

```hint
For TTL add a third structure ordered by expiry: a `std::set<std::pair<expiry, key>>` (or a min-heap with
lazy deletion). Each entry is inserted and erased once, so purging expired entries is amortized
`O(log n)` per command. Keep all three structures in sync on every path: update, eviction, expiry.
```

```stdin
2
put 0 a 1 100
put 0 b 2 100
get 1 a
put 2 c 3 100
get 3 b
get 3 a
put 4 a 9 5
get 8 a
get 9 a
size 9
put 10 d 4 100
put 10 e 5 100
size 10
```

```expected
1
evict b
miss
1
9
miss
1
evict c
2
```

```stdin
3
put 0 x 1 10
put 5 y 2 10
put 6 z 3 1
size 7
get 10 x
get 10 y
put 15 y 7 10
put 15 x 8 10
put 15 w 9 10
put 15 v 6 10
get 24 y
get 25 y
size 25
```

```expected hidden
2
miss
2
evict y
miss
miss
0
```

```stdin
1
put 0 k 1 50
put 1 k 2 50
get 2 k
put 3 m 3 50
get 4 k
get 4 m
size 53
size 54
```

```expected hidden
2
evict k
miss
3
0
0
```
:::

## Polymorphism where it belongs

:::exercise Logger with levels and sinks {medium}
Design a logger with **severity levels** (`DEBUG < INFO < WARN < ERROR`) and pluggable **sinks**. The logger
has its own minimum level (initially `INFO`); every sink also has a minimum level. A record is delivered to
a sink if its level is at least both the logger's and the sink's level. Sinks receive records in the order
they were added.

Two kinds of sink:

- **console**: prints `NAME: [LEVEL] message` immediately.
- **ring**: keeps only the last `K` delivered records; `dump` prints them oldest first as
  `NAME: [LEVEL] message`, or `NAME: empty`.

**Commands:**

- `console NAME LEVEL` / `ring NAME LEVEL K`: add a sink
- `level LEVEL`: set the logger's minimum level
- `log LEVEL message words...`: log a record (the message is the rest of the line)
- `dump NAME`: dump a ring sink (unknown names or console sinks: print `no ring NAME`)
- `count`: print how many records were delivered to at least one sink, and how many were dropped by all
  sinks (including by the logger's own level), as `delivered D dropped X`

Use a `Sink` base class with a virtual `write`: the checker requires the word `virtual`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        std::string rest;
        std::getline(std::cin, rest);
        if (cmd == "log") std::cout << "console:" << rest << '\n';
    }
}
```

```cpp solution
#include <deque>
#include <iostream>
#include <memory>
#include <sstream>
#include <string>
#include <string_view>
#include <vector>

enum class Level { Debug, Info, Warn, Error };

constexpr std::string_view names[] = {"DEBUG", "INFO", "WARN", "ERROR"};

Level parseLevel(std::string_view s) {
    for (int i = 0; i < 4; ++i)
        if (names[i] == s) return static_cast<Level>(i);
    return Level::Info;
}

struct Record {
    Level level;
    std::string message;
};

class Sink {
public:
    Sink(std::string name, Level min) : name_(std::move(name)), min_(min) {}
    virtual ~Sink() = default;
    virtual void write(const Record& r) = 0;
    bool accepts(Level l) const { return l >= min_; }
    const std::string& name() const { return name_; }

protected:
    void format(std::ostream& out, const Record& r) const {
        out << name_ << ": [" << names[static_cast<int>(r.level)] << "] " << r.message << '\n';
    }

private:
    std::string name_;
    Level min_;
};

class ConsoleSink : public Sink {
public:
    ConsoleSink(std::string name, Level min, std::ostream& out) : Sink(std::move(name), min), out_(out) {}
    void write(const Record& r) override { format(out_, r); }

private:
    std::ostream& out_;
};

class RingSink : public Sink {
public:
    RingSink(std::string name, Level min, std::size_t k) : Sink(std::move(name), min), k_(k) {}
    void write(const Record& r) override {
        buf_.push_back(r);
        if (buf_.size() > k_) buf_.pop_front();
    }
    void dump(std::ostream& out) const {
        if (buf_.empty()) out << name() << ": empty\n";
        for (const Record& r : buf_) format(out, r);
    }

private:
    std::size_t k_;
    std::deque<Record> buf_;
};

class Logger {
public:
    void addSink(std::unique_ptr<Sink> s) { sinks_.push_back(std::move(s)); }
    void setLevel(Level l) { min_ = l; }
    void log(Level l, std::string message) {
        Record r{l, std::move(message)};
        bool any = false;
        if (l >= min_)
            for (auto& s : sinks_)
                if (s->accepts(l)) {
                    s->write(r);
                    any = true;
                }
        ++(any ? delivered_ : dropped_);
    }
    Sink* find(std::string_view name) const {
        for (auto& s : sinks_)
            if (s->name() == name) return s.get();
        return nullptr;
    }
    long long delivered() const { return delivered_; }
    long long dropped() const { return dropped_; }

private:
    Level min_ = Level::Info;
    std::vector<std::unique_ptr<Sink>> sinks_;   // the logger owns its sinks
    long long delivered_ = 0, dropped_ = 0;
};

int main() {
    Logger logger;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd, name, level;
        in >> cmd;
        if (cmd == "console") {
            in >> name >> level;
            logger.addSink(std::make_unique<ConsoleSink>(name, parseLevel(level), std::cout));
        } else if (cmd == "ring") {
            std::size_t k;
            in >> name >> level >> k;
            logger.addSink(std::make_unique<RingSink>(name, parseLevel(level), k));
        } else if (cmd == "level") {
            in >> level;
            logger.setLevel(parseLevel(level));
        } else if (cmd == "log") {
            in >> level >> std::ws;
            std::string message;
            std::getline(in, message);
            logger.log(parseLevel(level), message);
        } else if (cmd == "dump") {
            in >> name;
            auto* ring = dynamic_cast<RingSink*>(logger.find(name));
            if (ring) ring->dump(std::cout);
            else std::cout << "no ring " << name << '\n';
        } else if (cmd == "count") {
            std::cout << "delivered " << logger.delivered() << " dropped " << logger.dropped() << '\n';
        }
    }
}
```

```hint
`Logger` owns `std::vector<std::unique_ptr<Sink>>`; `Sink` has the name, the minimum level, a virtual
destructor and a pure virtual `write(const Record&)`. A console sink holds a `std::ostream&` (so a test
can pass a `std::ostringstream`), a ring sink holds a `std::deque<Record>`.
```

```hint
`dump` needs the concrete type: `dynamic_cast<RingSink*>` returns `nullptr` for a console sink. Read the
message with `in >> level >> std::ws` and then `std::getline` for the rest of the line.
```

```stdin
console out WARN
ring recent DEBUG 2
log INFO service started
log WARN disk 91% full
log DEBUG cache miss k1
level DEBUG
log DEBUG cache miss k2
log ERROR write failed: EIO
dump recent
dump out
dump nope
count
```

```expected
out: [WARN] disk 91% full
out: [ERROR] write failed: EIO
recent: [DEBUG] cache miss k2
recent: [ERROR] write failed: EIO
no ring out
no ring nope
delivered 4 dropped 1
```

```stdin
dump r
ring r ERROR 3
log WARN a
dump r
level ERROR
log ERROR b c  d
log ERROR e
log ERROR f
log ERROR g
dump r
console c DEBUG
log INFO h
count
```

```expected hidden
no ring r
r: empty
r: [ERROR] e
r: [ERROR] f
r: [ERROR] g
delivered 4 dropped 2
```

```checks
must virtual :: Use a Sink base class with a virtual write function.
```
:::

:::exercise Parking lot {hard}
The most famous LLD question. A lot has several levels; each level is a row of spots of size `S` (small),
`M` (medium) or `L` (large). Vehicles: a **motorcycle** fits any spot, a **car** fits `M` or `L`, a **bus**
needs **five consecutive free `L` spots** on one level.

**Input:** the number of levels, then one string per level (for example `SSMMLLLLLL`, up to 1000 spots
per level), then commands:

- `park PLATE motorcycle|car|bus`: print `PLATE at L.I` (level and spot index, both 0-based; for a bus the
  first of its five spots), or `PLATE full` if there is no room, or `PLATE already parked`.
- `leave PLATE`: free its spot(s) and print `PLATE left`, or `PLATE unknown`.
- `free`: print one line per level: `level L S=a M=b L=c` with the free spot counts.

**Placement (canonical):** a motorcycle tries sizes `S`, then `M`, then `L`; a car tries `M`, then `L`. For
the first size with any free spot anywhere, it takes the free spot of that size with the lowest
`(level, index)`. A bus takes the lowest `(level, start index)` run of five free `L` spots.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int levels;
    std::cin >> levels;
    for (int i = 0; i < levels; ++i) {
        std::string row;
        std::cin >> row;
    }
    std::string cmd, plate, type;
    while (std::cin >> cmd) {
        if (cmd == "park") {
            std::cin >> plate >> type;
            std::cout << plate << " full\n";
        } else if (cmd == "leave") {
            std::cin >> plate;
            std::cout << plate << " unknown\n";
        }
    }
}
```

```cpp solution
#include <array>
#include <iostream>
#include <map>
#include <set>
#include <string>
#include <utility>
#include <vector>

enum class Size { Small, Medium, Large };
enum class VehicleType { Motorcycle, Car, Bus };

struct SpotId {
    int level, index;
    auto operator<=>(const SpotId&) const = default;
};

class ParkingLot {
public:
    explicit ParkingLot(const std::vector<std::string>& rows) {
        for (int l = 0; l < static_cast<int>(rows.size()); ++l) {
            levels_.push_back({});
            for (int i = 0; i < static_cast<int>(rows[l].size()); ++i) {
                Size s = rows[l][i] == 'S' ? Size::Small : rows[l][i] == 'M' ? Size::Medium : Size::Large;
                levels_[l].push_back({s, false});
                free_[static_cast<int>(s)].insert({l, i});
            }
        }
    }

    enum class Result { Parked, Full, Duplicate };

    std::pair<Result, SpotId> park(const std::string& plate, VehicleType type) {
        if (parked_.count(plate)) return {Result::Duplicate, {}};
        if (type == VehicleType::Bus) return parkBus(plate);
        std::vector<Size> order = type == VehicleType::Motorcycle
                                      ? std::vector<Size>{Size::Small, Size::Medium, Size::Large}
                                      : std::vector<Size>{Size::Medium, Size::Large};
        for (Size s : order) {
            auto& pool = free_[static_cast<int>(s)];
            if (pool.empty()) continue;
            SpotId id = *pool.begin();
            occupy(id);
            parked_[plate] = {id, 1};
            return {Result::Parked, id};
        }
        return {Result::Full, {}};
    }

    bool leave(const std::string& plate) {
        auto it = parked_.find(plate);
        if (it == parked_.end()) return false;
        auto [first, count] = it->second;
        for (int k = 0; k < count; ++k) release({first.level, first.index + k});
        parked_.erase(it);
        return true;
    }

    void printFree(std::ostream& out) const {
        for (int l = 0; l < static_cast<int>(levels_.size()); ++l) {
            std::array<int, 3> n{};
            for (const Spot& s : levels_[l])
                if (!s.taken) ++n[static_cast<int>(s.size)];
            out << "level " << l << " S=" << n[0] << " M=" << n[1] << " L=" << n[2] << '\n';
        }
    }

private:
    struct Spot {
        Size size;
        bool taken;
    };

    std::pair<Result, SpotId> parkBus(const std::string& plate) {
        for (int l = 0; l < static_cast<int>(levels_.size()); ++l) {
            int run = 0;
            for (int i = 0; i < static_cast<int>(levels_[l].size()); ++i) {
                const Spot& s = levels_[l][i];
                run = (s.size == Size::Large && !s.taken) ? run + 1 : 0;
                if (run == 5) {
                    SpotId first{l, i - 4};
                    for (int k = 0; k < 5; ++k) occupy({l, first.index + k});
                    parked_[plate] = {first, 5};
                    return {Result::Parked, first};
                }
            }
        }
        return {Result::Full, {}};
    }

    void occupy(SpotId id) {
        Spot& s = levels_[id.level][id.index];
        s.taken = true;
        free_[static_cast<int>(s.size)].erase(id);
    }

    void release(SpotId id) {
        Spot& s = levels_[id.level][id.index];
        s.taken = false;
        free_[static_cast<int>(s.size)].insert(id);
    }

    std::vector<std::vector<Spot>> levels_;
    std::array<std::set<SpotId>, 3> free_;                      // free spots per size, lowest first
    std::map<std::string, std::pair<SpotId, int>> parked_;      // plate -> first spot, spot count
};

int main() {
    int n;
    std::cin >> n;
    std::vector<std::string> rows(n);
    for (auto& r : rows) std::cin >> r;
    ParkingLot lot(rows);
    std::string cmd, plate, type;
    while (std::cin >> cmd) {
        if (cmd == "park") {
            std::cin >> plate >> type;
            VehicleType vt = type == "bus" ? VehicleType::Bus : type == "car" ? VehicleType::Car : VehicleType::Motorcycle;
            auto [res, id] = lot.park(plate, vt);
            if (res == ParkingLot::Result::Parked) std::cout << plate << " at " << id.level << '.' << id.index << '\n';
            else if (res == ParkingLot::Result::Full) std::cout << plate << " full\n";
            else std::cout << plate << " already parked\n";
        } else if (cmd == "leave") {
            std::cin >> plate;
            std::cout << plate << (lot.leave(plate) ? " left" : " unknown") << '\n';
        } else if (cmd == "free") {
            lot.printFree(std::cout);
        }
    }
}
```

```hint
The model: `Spot { size, taken }`, levels as vectors of spots, and a map from plate to what it occupies.
For fast placement of motorcycles and cars keep, per size, an ordered set of free `(level, index)`
spots: `begin()` is the canonical choice.
```

```hint
A bus scans each level for a run of five free `L` spots: `O(spots)` per bus, which is fine. Mention in the
discussion that an interval structure (or a segment tree of "longest free run") makes it `O(log n)`.
Interviewers often push on whether `Vehicle` should be a class hierarchy: here vehicles carry no behaviour,
so an enum is the honest model.
```

```stdin
2
SMLLLLL
MLLLLLL
park m1 motorcycle
park m2 motorcycle
park c1 car
park b1 bus
park c2 car
park b2 bus
park b3 bus
leave b1
park b3 bus
park c1 car
leave zz
free
```

```expected
m1 at 0.0
m2 at 0.1
c1 at 1.0
b1 at 0.2
c2 at 1.1
b2 at 1.2
b3 full
b1 left
b3 at 0.2
c1 already parked
zz unknown
level 0 S=0 M=0 L=0
level 1 S=0 M=0 L=0
```

```stdin
1
LLLLLLLLLL
park c1 car
park b1 bus
park b2 bus
leave c1
park b2 bus
park m1 motorcycle
free
leave b1
leave b1
park m2 motorcycle
free
```

```expected hidden
c1 at 0.0
b1 at 0.1
b2 full
c1 left
b2 full
m1 at 0.0
level 0 S=0 M=0 L=4
b1 left
b1 unknown
m2 at 0.1
level 0 S=0 M=0 L=8
```

```stdin
3
SSS
MMLLLLL
LLLLLML
park b1 bus
park b2 bus
park m1 motorcycle
park m2 motorcycle
park m3 motorcycle
park m4 motorcycle
park c1 car
park c2 car
park c3 car
park c4 car
park c5 car
leave m1
park m5 motorcycle
leave b1
park c5 car
free
```

```expected hidden
b1 at 1.2
b2 at 2.0
m1 at 0.0
m2 at 0.1
m3 at 0.2
m4 at 1.0
c1 at 1.1
c2 at 2.5
c3 at 2.6
c4 full
c5 full
m1 left
m5 at 0.0
b1 left
c5 at 1.2
level 0 S=0 M=0 L=0
level 1 S=0 M=0 L=4
level 2 S=0 M=0 L=0
```
:::

:::quiz
In the logger, a console sink stores `std::ostream& out_` and the logger stores
`std::vector<std::unique_ptr<Sink>>`. What does this design say about ownership?

- [ ] The sink owns the stream and the logger shares the sinks
- [x] The logger owns its sinks; a console sink merely refers to a stream that must outlive it
- [ ] Nobody owns the sinks, so they leak unless deleted manually
- [ ] `unique_ptr` makes the sinks thread-safe

`unique_ptr` members make ownership explicit (and make `Logger` move-only); a reference member documents a
non-owning dependency whose lifetime the caller guarantees. Saying this out loud is part of what the LLD
round grades.
:::

:::quiz
An interviewer asks why the rate limiter takes the time as a parameter instead of calling
`std::chrono::steady_clock::now()` inside `allow`. Which answer is best?

- [ ] Calling `now()` is undefined behavior in a member function
- [ ] `steady_clock` is not monotonic
- [x] So the logic is deterministic and testable: tests can drive time explicitly, and the same code works
  with a simulated or recorded clock
- [ ] It is faster, because `now()` allocates

`steady_clock` is monotonic and cheap, but hidden time makes behavior untestable (tests would need sleeps
and would be flaky). Passing time in, or injecting a clock, is the standard answer.
:::
