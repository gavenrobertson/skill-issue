---
title: Queues and Design Problems
summary: Data-structure design questions - a queue from two stacks, a fixed-capacity circular buffer, an LRU cache built from std::list and a hash map with O(1) splicing, and an LFU cache - plus how to run a design interview: API, invariants, complexity per operation and follow-ups.
---

"Design a data structure that supports these operations in `O(1)`" is a staple of onsite loops. These
questions test whether you can **combine** containers so that each covers the other's weakness, and
whether you can state the invariant that ties them together. In C++ they also test whether you know which
iterators survive which operations.

## How to run a design question

1. **Pin down the API.** Names, arguments, return values, and what happens on the edge cases: `get` of a
   missing key, capacity `0`, `pop` on an empty structure.
2. **State the target complexity** of every operation before choosing containers.
3. **Choose containers and write the invariant** ("the list is ordered from most to least recently used;
   the map holds exactly the keys in the list, each with an iterator to its node").
4. **Code each operation** so that it restores the invariant, then walk through a short scenario.
5. **Follow-ups:** thread safety (one mutex around every operation; then finer-grained locking or sharding),
   memory overhead per entry, persistence, TTLs.

## A queue from two stacks

A classic warm-up: push onto `in`; to pop, if `out` is empty, move everything from `in` to `out` (which
reverses the order), then pop from `out`. Each element moves at most once from `in` to `out`, so every
operation is **amortized `O(1)`**, even though a single pop can cost `O(n)`. (The **Algorithms** track uses
this to build a queue with a minimum.)

## Circular buffers

A fixed-capacity FIFO queue on an array: keep the index of the front and the current size; the back is
`(front + size) % capacity`. No allocation after construction, `O(1)` everything, cache-friendly: this is
how real logging, audio and network buffers work, which makes it a common C++ interview question.

```cpp run
#include <iostream>
#include <vector>

class RingBuffer {
public:
    explicit RingBuffer(int capacity) : data_(capacity) {}
    bool push(int x) {
        if (size_ == static_cast<int>(data_.size())) return false;     // full
        data_[(front_ + size_) % data_.size()] = x;
        ++size_;
        return true;
    }
    bool pop(int& out) {
        if (size_ == 0) return false;                                  // empty
        out = data_[front_];
        front_ = (front_ + 1) % static_cast<int>(data_.size());
        --size_;
        return true;
    }

private:
    std::vector<int> data_;
    int front_ = 0, size_ = 0;
};

int main() {
    RingBuffer rb(3);
    for (int x : {1, 2, 3, 4}) std::cout << "push " << x << (rb.push(x) ? " ok" : " full") << '\n';
    int v = 0;
    rb.pop(v);
    std::cout << "pop " << v << '\n';
    std::cout << "push 5" << (rb.push(5) ? " ok" : " full") << '\n';   // wraps around to index 0
    while (rb.pop(v)) std::cout << v << ' ';
    std::cout << '\n';
}
```

```output
push 1 ok
push 2 ok
push 3 ok
push 4 full
pop 1
push 5 ok
2 3 5
```

Storing `size` (rather than only `front` and `back` indices) avoids the classic ambiguity where
`front == back` could mean either empty or full.

## LRU cache: `std::list` + hash map + `splice`

*"Design a cache with capacity `C`: `get(key)` and `put(key, value)` in `O(1)`; when full, evict the
**least recently used** key."*

- A **list** keeps keys in recency order and can move or remove any node in `O(1)`, given an iterator.
- A **hash map** finds a key's node in `O(1)`.

`std::list` has two properties that make the C++ version clean: its iterators stay valid when other nodes
are inserted, erased or moved, and `splice` moves a node to another position **without** copying or
invalidating it. So the map can store `std::list` iterators permanently:

```cpp run
#include <iostream>
#include <list>
#include <unordered_map>
#include <utility>

class LRUCache {
public:
    explicit LRUCache(int capacity) : capacity_(capacity) {}

    int get(int key) {
        auto it = pos_.find(key);
        if (it == pos_.end()) return -1;
        items_.splice(items_.begin(), items_, it->second);   // move to front: O(1), iterator stays valid
        return it->second->second;
    }

    void put(int key, int value) {
        if (auto it = pos_.find(key); it != pos_.end()) {
            it->second->second = value;
            items_.splice(items_.begin(), items_, it->second);
            return;
        }
        if (static_cast<int>(items_.size()) == capacity_) {
            std::cout << "evict " << items_.back().first << '\n';
            pos_.erase(items_.back().first);
            items_.pop_back();
        }
        items_.emplace_front(key, value);
        pos_[key] = items_.begin();
    }

private:
    int capacity_;
    std::list<std::pair<int, int>> items_;                                  // most recent first
    std::unordered_map<int, std::list<std::pair<int, int>>::iterator> pos_;
};

int main() {
    LRUCache cache(2);
    cache.put(1, 1);
    cache.put(2, 2);
    std::cout << cache.get(1) << '\n';   // 1 is now most recent
    cache.put(3, 3);                     // evicts 2
    std::cout << cache.get(2) << '\n';
    cache.put(4, 4);                     // evicts 1
    std::cout << cache.get(1) << ' ' << cache.get(3) << ' ' << cache.get(4) << '\n';
}
```

```output
1
evict 2
-1
evict 1
-1 3 4
```

> **Pitfall:** Erase from the map **before** popping the list node (or copy the key first):
> `items_.back().first` is a reference into the node that `pop_back` destroys. And a `std::vector` instead of
> the list would invalidate every stored iterator on insertion: say why you chose `std::list`.

## LFU cache

*"Evict the **least frequently used** key; among keys with the same frequency, the least recently used."*
The `O(1)` design keeps one LRU list **per frequency**:

- `std::unordered_map<int, Entry> entries` where an entry holds the value, its frequency, and an iterator into
  the list for that frequency;
- `std::unordered_map<int, std::list<int>> lists` from frequency to keys (most recent first);
- `minFreq`, the smallest frequency with a non-empty list.

Touching a key moves it from list `f` to the front of list `f + 1` (a `splice` between two lists works
too); if list `f` became empty and `f == minFreq`, then `minFreq = f + 1`. Inserting a new key sets
`minFreq = 1`. Evicting removes the **back** of list `minFreq`. A simpler `O(log n)` alternative keys a
`std::set` on `(frequency, lastUseTime)`: a fine first answer, which the interviewer may then ask you to
improve.

:::quiz
In the LRU cache, why can the hash map store `std::list` iterators for the whole lifetime of an entry?

- [ ] Because `std::list` stores its elements contiguously
- [x] `std::list` iterators remain valid when other elements are inserted, erased or spliced; only erasing that element invalidates it
- [ ] Because `splice` copies the element and updates the map automatically
- [ ] They can't: the iterators must be refreshed after every `put`

That stability guarantee (and `splice` moving nodes without copying) is exactly why `std::list` is the
right container here despite its poor cache locality.
:::

:::quiz
A queue is built from two stacks: push onto `in`; pop from `out`, refilling `out` from `in` only when
`out` is empty. What is the cost of `n` pushes followed by `n` pops?

- [ ] `O(n²)`: every pop moves the whole `in` stack
- [x] `O(n)` total: each element is moved from `in` to `out` exactly once
- [ ] `O(n log n)`
- [ ] `O(1)` total

Only the first pop finds `out` empty and moves all `n` elements; the remaining pops are `O(1)` each.
:::

## How to recognize this pattern

- "Design ... in `O(1)`" with ordering by **recency** → hash map + linked list (`std::list` + `splice`).
- Ordering by **frequency, then recency** → per-frequency lists + `minFreq`, or a `std::set` keyed on
  `(freq, time)` for `O(log n)`.
- "Fixed capacity", "streaming", "most recent `k` items", "no allocation" → circular buffer.
- "Queue with `O(1)` min / max" → two stacks with running minima, or a monotonic deque.
- "Hit counter in the last 300 seconds", "moving average" → a queue (or ring buffer) of timestamps.

## Exercises

:::exercise Circular buffer {easy}
Implement a fixed-capacity FIFO **on a `std::vector`** (no `std::deque`, `std::queue` or `std::list`).

**Input:** the capacity `k` (`1 ≤ k ≤ 1000`) on the first line, then commands: `push X`, `pop`, `front`,
`rear`, `size`.

**Output:**

- `push X`: `full` if the buffer is full (nothing changes), otherwise nothing
- `pop`: the removed value, or `empty`
- `front` / `rear`: the oldest / newest value, or `empty`
- `size`: the number of stored values

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int k;
    std::cin >> k;
    std::vector<long long> data(k);
    int head = 0, count = 0;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "push") {
            long long x;
            std::cin >> x;
        } else if (cmd == "size") {
            std::cout << count << '\n';
        }
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

int main() {
    int k;
    std::cin >> k;
    std::vector<long long> data(k);
    int head = 0, count = 0;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "push") {
            long long x;
            std::cin >> x;
            if (count == k) {
                std::cout << "full\n";
            } else {
                data[(head + count) % k] = x;
                ++count;
            }
        } else if (cmd == "size") {
            std::cout << count << '\n';
        } else if (count == 0) {
            std::cout << "empty\n";
        } else if (cmd == "pop") {
            std::cout << data[head] << '\n';
            head = (head + 1) % k;
            --count;
        } else if (cmd == "front") {
            std::cout << data[head] << '\n';
        } else if (cmd == "rear") {
            std::cout << data[(head + count - 1) % k] << '\n';
        }
    }
}
```

```checks
mustnot \bdeque\b|\bqueue\b|\blist\b :: Build the ring buffer on a std::vector with modular indices.
must % :: Wrap indices around with the modulo operator.
```

```stdin
3
push 1
push 2
push 3
push 4
rear
pop
push 5
front
rear
size
```

```expected
full
3
1
2
5
3
```

```stdin
1
pop
front
push 7
push 8
rear
pop
rear
size
```

```expected
empty
empty
full
7
7
empty
0
```

```stdin
2
push 1
pop
push 2
pop
push 3
push 4
front
rear
pop
pop
pop
```

```expected hidden
1
2
3
4
3
4
empty
```
:::

:::exercise LRU cache {medium}
**Input:** the capacity `C` (`1 ≤ C ≤ 10⁵`), then up to 2·10⁵ commands: `get K` and `put K V`.

**Output:**

- `get K`: the value, or `-1` if absent. A successful `get` makes `K` the most recently used.
- `put K V`: inserts or updates `K` and makes it the most recently used. If inserting a **new** key would
  exceed the capacity, first evict the least recently used key and print `evict K`.

Every operation must be `O(1)` (average): use `std::list` + `std::unordered_map` and move entries with
`splice`.

```cpp starter
#include <iostream>
#include <list>
#include <string>
#include <unordered_map>
#include <utility>

int main() {
    int capacity;
    std::cin >> capacity;
    std::string cmd;
    while (std::cin >> cmd) {
        int key;
        std::cin >> key;
        if (cmd == "put") {
            int value;
            std::cin >> value;
        } else {
            std::cout << -1 << '\n';
        }
    }
}
```

```cpp solution
#include <iostream>
#include <list>
#include <string>
#include <unordered_map>
#include <utility>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    int capacity;
    std::cin >> capacity;
    std::list<std::pair<int, int>> items;   // (key, value), most recent first
    std::unordered_map<int, std::list<std::pair<int, int>>::iterator> pos;
    std::string cmd;
    while (std::cin >> cmd) {
        int key;
        std::cin >> key;
        if (cmd == "get") {
            auto it = pos.find(key);
            if (it == pos.end()) {
                std::cout << -1 << '\n';
            } else {
                items.splice(items.begin(), items, it->second);
                std::cout << it->second->second << '\n';
            }
        } else {
            int value;
            std::cin >> value;
            if (auto it = pos.find(key); it != pos.end()) {
                it->second->second = value;
                items.splice(items.begin(), items, it->second);
                continue;
            }
            if (static_cast<int>(items.size()) == capacity) {
                int victim = items.back().first;
                std::cout << "evict " << victim << '\n';
                pos.erase(victim);
                items.pop_back();
            }
            items.emplace_front(key, value);
            pos[key] = items.begin();
        }
    }
}
```

```checks
must \.splice\s*\( :: Move recently used entries with std::list::splice.
```

```hint
Updating an existing key must not evict anything, even when the cache is full: check for the key first.
```

```stdin
2
put 1 1
put 2 2
get 1
put 3 3
get 2
put 4 4
get 1
get 3
get 4
```

```expected
1
evict 2
-1
evict 1
-1
3
4
```

```stdin
1
get 5
put 5 50
put 5 51
get 5
put 6 60
get 5
get 6
```

```expected
-1
51
evict 5
-1
60
```

```stdin
3
put 1 10
put 2 20
put 3 30
get 2
put 1 11
put 4 40
get 3
get 1
put 5 50
get 2
get 4
get 5
```

```expected hidden
20
evict 3
-1
11
evict 2
-1
40
50
```
:::

:::exercise LFU cache {hard}
Implement an LFU cache: on overflow, evict the key with the **smallest use count**; among those, the
**least recently used** one. A key's use count starts at 1 when it is inserted and increases by 1 on every
`get` or `put` that finds it.

**Input:** either the capacity `C` followed by commands `get K` and `put K V` (as in the LRU exercise), or
the line `gen Q C K seed`: `Q` commands for a cache of capacity `C`, generated with the track's splitmix64
`next()` as follows, for each command in order: `op = next() % 2`, `key = next() % K`; if `op == 0` it is
`get key`, otherwise `put key v` with `v = next() % 1000`.
`0 ≤ C ≤ 10⁵`, at most 2·10⁵ commands, keys and values non-negative and below 10⁹.

**Output:** for explicit input, `get` prints the value or `-1`, and an eviction prints `evict K` (before the
insertion that caused it). With capacity `0`, `put` does nothing and prints nothing. For `gen` input, print
only two numbers: the sum of `(result + 1)` over all `get`s, and the number of evictions.

An eviction that scans every key is `O(C)`: with `C = 5·10⁴` and 2·10⁵ commands it times out on the hidden
`gen` tests. Aim for `O(1)` (per-frequency lists and `minFreq`) or `O(log C)` (a `std::set` keyed on
`(count, last use time)`).

**Follow-up:** Make it thread-safe. Then: what does each entry cost in memory in your design, and how would
you cut it?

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
#include <cstdint>
#include <iostream>
#include <list>
#include <string>
#include <unordered_map>

class LFUCache {
public:
    explicit LFUCache(long long capacity) : capacity_(capacity) {}
    long long evictions = 0;
    bool verbose = true;

    long long get(long long key) {
        auto it = entries_.find(key);
        if (it == entries_.end()) return -1;
        touch(it->second, key);
        return it->second.value;
    }

    void put(long long key, long long value) {
        if (capacity_ == 0) return;
        if (auto it = entries_.find(key); it != entries_.end()) {
            it->second.value = value;
            touch(it->second, key);
            return;
        }
        if (static_cast<long long>(entries_.size()) == capacity_) {
            std::list<long long>& victims = lists_[minFreq_];
            long long victim = victims.back();               // least recently used of the least frequent
            victims.pop_back();
            entries_.erase(victim);
            ++evictions;
            if (verbose) std::cout << "evict " << victim << '\n';
        }
        lists_[1].push_front(key);
        entries_[key] = Entry{value, 1, lists_[1].begin()};
        minFreq_ = 1;
    }

private:
    struct Entry {
        long long value;
        long long freq;
        std::list<long long>::iterator pos;
    };
    long long capacity_;
    long long minFreq_ = 0;
    std::unordered_map<long long, Entry> entries_;
    std::unordered_map<long long, std::list<long long>> lists_;   // frequency -> keys, most recent first

    void touch(Entry& e, long long key) {
        std::list<long long>& from = lists_[e.freq];
        from.erase(e.pos);
        if (from.empty() && e.freq == minFreq_) ++minFreq_;
        ++e.freq;
        std::list<long long>& to = lists_[e.freq];
        to.push_front(key);
        e.pos = to.begin();
    }
};

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::string first;
    std::cin >> first;
    if (first == "gen") {
        long long q, c, k;
        std::uint64_t state;
        std::cin >> q >> c >> k >> state;
        auto next = [&state]() -> std::uint64_t {
            std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        LFUCache cache(c);
        cache.verbose = false;
        long long sum = 0;
        for (long long i = 0; i < q; ++i) {
            std::uint64_t op = next() % 2;
            long long key = static_cast<long long>(next() % static_cast<std::uint64_t>(k));
            if (op == 0) sum += cache.get(key) + 1;
            else cache.put(key, static_cast<long long>(next() % 1000));
        }
        std::cout << sum << ' ' << cache.evictions << '\n';
        return 0;
    }
    LFUCache cache(std::stoll(first));
    std::string cmd;
    while (std::cin >> cmd) {
        long long key;
        std::cin >> key;
        if (cmd == "get") {
            std::cout << cache.get(key) << '\n';
        } else {
            long long value;
            std::cin >> value;
            cache.put(key, value);
        }
    }
}
```

```hint
When a key's count goes from `f` to `f + 1`, it moves from the list for `f` to the **front** of the list
for `f + 1`. If the list for `f` became empty and `f` was the minimum, the new minimum is `f + 1`.
```

```hint
A brand-new key always has count 1, so after an insertion the minimum count is 1. Evict from the **back**
of the minimum count's list (its least recently used key).
```

```stdin
2
put 1 1
put 2 2
get 1
put 3 3
get 2
get 3
put 4 4
get 1
get 3
get 4
```

```expected
1
evict 2
-1
3
evict 1
-1
3
4
```

```stdin
0
put 0 0
get 0
```

```expected
-1
```

```stdin
3
put 1 10
put 2 20
put 3 30
get 1
get 2
get 2
put 4 40
put 3 31
get 3
put 5 50
get 4
get 1
put 1 12
get 1
```

```expected hidden
10
20
20
evict 3
evict 4
31
evict 1
-1
-1
evict 5
12
```

```stdin
gen 200000 50000 300000 41
```

```expected hidden
6186543 37462
```

```stdin
gen 200000 1000 5000 42
```

```expected hidden
9873395 79358
```
:::
