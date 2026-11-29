---
title: "Performance Engineering: Challenges"
summary: Hard problems that model and exploit the hardware - a set-associative cache simulator, a branch predictor simulator (bimodal and gshare), a struct layout calculator, an Eytzinger-layout search, and an allocation-free CSV aggregator.
---

Real performance work means understanding the machine well enough to **predict** what code will do. Most
of these problems ask you to simulate a piece of hardware precisely (a cache, a branch predictor, the
compiler's struct layout), which turns the rules from this module into something you can check against
your intuition. The last two are classic speed techniques: a cache-friendly search layout, and parsing
without allocations.

## Warm-up: predict the output

:::quiz
On x86-64 with GCC, what does this print?

```cpp
struct A { char c; int i; char d; };
struct B { int i; char c; char d; };
struct C { char c; char d; int i; double x; };
std::cout << sizeof(A) << ' ' << sizeof(B) << ' ' << sizeof(C);
```

- [ ] `6 6 14`
- [x] `12 8 16`
- [ ] `12 8 24`
- [ ] `9 6 14`

`A`: `c` at 0, `i` at 4, `d` at 8, size rounded up to a multiple of 4: 12. `B`: `i` at 0, `c` at 4, `d` at 5,
rounded up to 8. `C`: `c` 0, `d` 1, `i` 4, `x` 8, size 16 (alignment 8).
:::

:::quiz
A direct-mapped cache has 4 lines of 64 bytes (256 bytes in total). A loop reads the bytes at addresses
`0, 256, 0, 256, ...` (100 reads in total). How many hits?

- [ ] 98
- [ ] 50
- [x] 0
- [ ] 99

Both addresses map to line `(address / 64) % 4 = 0`, so each read evicts the other: every access is a
**conflict miss**, even though the cache is nearly empty. A 2-way set-associative cache of the same size
would hit 98 times.
:::

## Problems

:::exercise Cache simulator {hard}
Simulate a **set-associative cache with LRU replacement** on an address trace and report hit and miss
statistics.

The cache has `S` sets of `W` ways each, with lines of `L` bytes (`S`, `L` powers of two). For an
address `a`: the block number is `a / L`, the set is `block % S`, and the tag is `block / S`. On an access,
if the set holds the tag, it's a **hit** and the line becomes the set's most recently used. Otherwise it's
a **miss**: if the set already holds `W` lines, the least recently used one is **evicted**, then the new
line is inserted as most recently used. A miss is **compulsory** if that block was never accessed
before (it would miss even in an infinite cache).

`W = 1` is a direct-mapped cache, `S = 1` a fully associative one.

**Input:** `S W L`, then trace lines until end of input. A line is either a single address, or
`seq start count stride` meaning the addresses `start + i * stride` for `i = 0 .. count-1`. Numbers are
decimal or hexadecimal with a `0x` prefix (`std::stoull(text, nullptr, 0)` reads both).
**Output:**

```
accesses N
hits H
misses M (compulsory C)
evictions E
hit rate P%
```

with `P` = `100 * H / N` to one decimal (`0.0` if there were no accesses).

```cpp starter
#include <iostream>
#include <string>

int main() {
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <list>
#include <sstream>
#include <string>
#include <unordered_set>
#include <vector>

class Cache {
public:
    Cache(std::uint64_t sets, std::uint64_t ways, std::uint64_t line)
        : sets_(sets), ways_(ways), line_(line), lru_(sets) {}

    void access(std::uint64_t addr) {
        const std::uint64_t block = addr / line_;
        const std::uint64_t set = block % sets_;
        const std::uint64_t tag = block / sets_;
        auto& order = lru_[set];   // front = most recently used tag
        if (seen_.insert(block).second) ++compulsory_;   // first touch of this line ever
        for (auto it = order.begin(); it != order.end(); ++it) {
            if (*it == tag) {
                order.splice(order.begin(), order, it);
                ++hits_;
                return;
            }
        }
        ++misses_;
        if (order.size() == ways_) {
            order.pop_back();
            ++evictions_;
        }
        order.push_front(tag);
    }
    std::uint64_t hits() const { return hits_; }
    std::uint64_t misses() const { return misses_; }
    std::uint64_t evictions() const { return evictions_; }
    std::uint64_t compulsory() const { return compulsory_; }

private:
    std::uint64_t sets_, ways_, line_;
    std::vector<std::list<std::uint64_t>> lru_;
    std::unordered_set<std::uint64_t> seen_;
    std::uint64_t hits_ = 0, misses_ = 0, evictions_ = 0, compulsory_ = 0;
};

int main() {
    std::uint64_t sets, ways, line;
    std::cin >> sets >> ways >> line;
    Cache cache(sets, ways, line);
    std::string text;
    std::getline(std::cin, text);
    while (std::getline(std::cin, text)) {
        std::istringstream in(text);
        std::string first;
        if (!(in >> first)) continue;
        if (first == "seq") {
            std::string a, n, s;
            in >> a >> n >> s;
            const std::uint64_t start = std::stoull(a, nullptr, 0), count = std::stoull(n, nullptr, 0),
                                stride = std::stoull(s, nullptr, 0);
            for (std::uint64_t i = 0; i < count; ++i) cache.access(start + i * stride);
        } else {
            cache.access(std::stoull(first, nullptr, 0));
        }
    }
    const std::uint64_t total = cache.hits() + cache.misses();
    std::cout << "accesses " << total << "\nhits " << cache.hits() << "\nmisses " << cache.misses()
              << " (compulsory " << cache.compulsory() << ")\nevictions " << cache.evictions() << "\nhit rate "
              << std::fixed << std::setprecision(1)
              << (total ? 100.0 * static_cast<double>(cache.hits()) / static_cast<double>(total) : 0.0) << "%\n";
}
```

```hint
Keep one small LRU list per set: a `std::vector<std::list<std::uint64_t>>` of tags, most recent at the
front. Sets have at most a handful of ways, so a linear search through a set is fine (and it's what the
hardware does, in parallel).
```

```hint
Compulsory misses: keep a `std::unordered_set` of every block number ever seen. The first access to a
block is always a miss, and it's compulsory.
```

```hint
Read line by line with `std::getline` and parse each line with an `std::istringstream`: the first word is
either `seq` or an address.
```

```stdin
4 1 16
0x0
0x4
0x40
0x0
0x10
```

```expected
accesses 5
hits 1
misses 4 (compulsory 3)
evictions 2
hit rate 20.0%
```

```stdin
8 2 64
seq 0 1024 4
```

```expected
accesses 1024
hits 960
misses 64 (compulsory 64)
evictions 48
hit rate 93.8%
```

```stdin
8 2 64
seq 0 32 128
seq 4 32 128
seq 8 32 128
seq 12 32 128
seq 16 32 128
seq 20 32 128
seq 24 32 128
seq 28 32 128
seq 32 32 128
seq 36 32 128
seq 40 32 128
seq 44 32 128
seq 48 32 128
seq 52 32 128
seq 56 32 128
seq 60 32 128
seq 64 32 128
seq 68 32 128
seq 72 32 128
seq 76 32 128
seq 80 32 128
seq 84 32 128
seq 88 32 128
seq 92 32 128
seq 96 32 128
seq 100 32 128
seq 104 32 128
seq 108 32 128
seq 112 32 128
seq 116 32 128
seq 120 32 128
seq 124 32 128
```

```expected hidden
accesses 1024
hits 0
misses 1024 (compulsory 64)
evictions 1008
hit rate 0.0%
```

```stdin
1 4 64
0x0
0x40
0x80
0xc0
0x100
0x0
0x40
0x80
0xc0
0x100
0x1000
0x0
```

```expected hidden
accesses 12
hits 0
misses 12 (compulsory 6)
evictions 8
hit rate 0.0%
```

```stdin
16 4 32
0x40ee
0x4061
0x20f3
0x505f
0x10e4
0x3048
0x1015
0x50ca
0x4050
0x5007
0x5020
0x1012
0x207b
0x500f
0x40a7
0x4064
0x5077
0x30ff
0x102b
0x408e
0x402a
0x30a1
0x2093
0x1023
0x5037
0x4037
0x30c5
0x1008
0x106d
0x201a
0x40c0
0x40d6
0x1065
0x30ac
0x109f
0x3007
0x403c
0x207e
0x1005
0x10ee
0x405a
0x5060
0x4061
0x20d6
0x403b
0x40d7
0x2000
0x309b
0x106b
0x20c9
0x5033
0x104a
0x20e2
0x3004
0x50a8
0x30c5
0x1026
0x106a
0x507c
0x10bc
seq 0x10000 200 8
```

```expected hidden
accesses 260
hits 179
misses 81 (compulsory 81)
evictions 25
hit rate 68.8%
```

```stdin
2 2 64
```

```expected hidden
accesses 0
hits 0
misses 0 (compulsory 0)
evictions 0
hit rate 0.0%
```
:::

:::exercise Branch predictor simulator {hard}
Simulate two classic branch predictors on a trace of branch outcomes.

Both use a table of `2^k` **2-bit saturating counters**, all starting at 1. A counter value of 0 or 1
predicts "not taken", 2 or 3 predicts "taken". After each branch, the counter moves one step toward the
actual outcome (`+1` if taken, `-1` if not), staying within `[0, 3]`.

- **bimodal** (`h = 0`): the counter is chosen by the branch address: `index = (pc >> 2) & (2^k - 1)`.
- **gshare** (`h > 0`): a global **history** register records the outcomes of the most recent branches
  (1 = taken; after each branch, `history = (history << 1) | taken`). The index mixes in the last `h`
  outcomes: `index = ((pc >> 2) ^ (history & (2^h - 1))) & (2^k - 1)`. History starts at 0.

The prediction for a branch is made **before** its counter and the history are updated.

**Input:** `k h` (`1 <= k <= 16`, `0 <= h <= 16`), then trace lines until end of input: either `pc O` with
`pc` in hexadecimal (no prefix) and `O` = `T` or `N`, or `rep n pc pattern`, meaning the branch at `pc`
repeats the outcome string `pattern` (like `TTTN`) `n` times.
**Output:** `branches B`, `mispredicted M`, `accuracy P%` with `P = 100 * (B - M) / B` to two decimals
(`100.00` if there are no branches).

```cpp starter
#include <iostream>
#include <string>

int main() {
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

class Predictor {
public:
    Predictor(unsigned k, unsigned h) : table_(std::size_t{1} << k, 1), mask_((1u << k) - 1), hbits_(h) {}

    // returns true if the prediction was correct
    bool predict_and_update(std::uint32_t pc, bool taken) {
        const std::uint32_t hist_mask = hbits_ ? (1u << hbits_) - 1 : 0;
        const std::uint32_t index = ((pc >> 2) ^ (history_ & hist_mask)) & mask_;
        std::uint8_t& c = table_[index];
        const bool predicted = c >= 2;          // 0,1: not taken; 2,3: taken
        if (taken && c < 3) ++c;                // saturating 2-bit counter
        if (!taken && c > 0) --c;
        history_ = (history_ << 1) | (taken ? 1u : 0u);
        return predicted == taken;
    }

private:
    std::vector<std::uint8_t> table_;
    std::uint32_t mask_;
    unsigned hbits_;
    std::uint32_t history_ = 0;
};

int main() {
    unsigned k, h;
    std::cin >> k >> h;
    Predictor p(k, h);
    std::string line;
    std::getline(std::cin, line);
    long long branches = 0, wrong = 0;
    auto run = [&](std::uint32_t pc, char outcome) {
        ++branches;
        if (!p.predict_and_update(pc, outcome == 'T')) ++wrong;
    };
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string first;
        if (!(in >> first)) continue;
        if (first == "rep") {
            long long n;
            std::string pc, pattern;
            in >> n >> pc >> pattern;
            const auto addr = static_cast<std::uint32_t>(std::stoul(pc, nullptr, 16));
            for (long long i = 0; i < n; ++i)
                for (char c : pattern) run(addr, c);
        } else {
            std::string outcome;
            in >> outcome;
            run(static_cast<std::uint32_t>(std::stoul(first, nullptr, 16)), outcome[0]);
        }
    }
    std::cout << "branches " << branches << "\nmispredicted " << wrong << "\naccuracy " << std::fixed
              << std::setprecision(2)
              << (branches ? 100.0 * static_cast<double>(branches - wrong) / static_cast<double>(branches) : 100.0)
              << "%\n";
}
```

```hint
Store the counters in a `std::vector<std::uint8_t>` of size `1 << k`. Compute the index, predict, then
update the counter, then update the history, in that order.
```

```hint
A bimodal predictor mispredicts a strictly alternating branch (`TNTN...`) **every** time when its counter
starts at 1. gshare learns it, because the history makes "after T" and "after N" use different counters.
That's a good test for your implementation.
```

```stdin
4 0
400 T
400 T
400 N
400 T
```

```expected
branches 4
mispredicted 2
accuracy 50.00%
```

```stdin
10 0
rep 100 400 TN
```

```expected
branches 200
mispredicted 200
accuracy 0.00%
```

```stdin
10 2
rep 100 400 TN
```

```expected
branches 200
mispredicted 2
accuracy 99.00%
```

```stdin
6 0
rep 50 1000 TTTTTTTN
rep 50 1004 N
2000 T
2004 T
2008 N
2000 T
2004 N
2008 N
2000 T
2004 T
2008 N
2000 N
2004 T
2008 T
2000 N
2004 N
2008 T
2000 N
2004 N
2008 N
2000 T
2004 T
2008 T
2000 N
2004 T
2008 N
2000 T
2004 N
2008 N
2000 T
2004 T
2008 N
2000 T
2004 T
2008 N
2000 N
2004 N
2008 T
2000 N
2004 T
2008 T
2000 T
```

```expected hidden
branches 490
mispredicted 75
accuracy 84.69%
```

```stdin
8 6
rep 200 40 TTN
rep 30 80 TNTTNN
```

```expected hidden
branches 780
mispredicted 11
accuracy 98.59%
```

```stdin
2 3
0 T
4 T
8 N
c N
10 T
0 N
4 N
8 T
```

```expected hidden
branches 8
mispredicted 2
accuracy 75.00%
```
:::

:::exercise Struct layout calculator {hard}
Compute struct layouts the way the compiler does on x86-64, then find out how much reordering the members
would save.

Types: `char` and `bool` (size 1), `short` (2), `int` and `float` (4), `long`, `double` and `ptr` (8). Each
is aligned to its own size. A type can be an array `T[N]` (size `N * sizeof(T)`, alignment of `T`).

Layout rules: each member is placed at the smallest offset `>=` the end of the previous member that is a
multiple of its alignment. The struct's alignment is the largest member alignment (1 for an empty struct),
and its size is the end of the last member rounded up to a multiple of that alignment. An empty struct has
size 1. **Padding** is the size minus the sum of the member sizes.

Print the layout in declaration order, then the layout with members **stably** sorted by decreasing
alignment (members with equal alignment keep their declaration order), and the bytes saved.

**Input:** member lines `type name` until end of input.
**Output:**

```
declared:
  OFFSET NAME (TYPE, size S)
  ...
  size S align A padding P
sorted:
  ...
saved D bytes
```

```cpp starter
#include <iostream>
#include <string>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <map>
#include <string>
#include <utility>
#include <vector>

struct Member {
    std::string name, type;
    std::size_t size = 0, align = 1;
};

struct Layout {
    std::vector<std::pair<const Member*, std::size_t>> offsets;
    std::size_t size = 0, align = 1, padding = 0;
};

Layout lay_out(const std::vector<const Member*>& order) {
    Layout l;
    std::size_t off = 0;
    for (const Member* m : order) {
        const std::size_t aligned = (off + m->align - 1) / m->align * m->align;   // round up
        l.padding += aligned - off;
        l.offsets.emplace_back(m, aligned);
        off = aligned + m->size;
        l.align = std::max(l.align, m->align);
    }
    l.size = (off + l.align - 1) / l.align * l.align;   // tail padding
    if (l.size == 0) l.size = 1;                         // an empty struct still has size 1
    l.padding += l.size - off;
    return l;
}

void print(const char* title, const Layout& l) {
    std::cout << title << ":\n";
    for (const auto& [m, off] : l.offsets)
        std::cout << "  " << off << ' ' << m->name << " (" << m->type << ", size " << m->size << ")\n";
    std::cout << "  size " << l.size << " align " << l.align << " padding " << l.padding << '\n';
}

int main() {
    const std::map<std::string, std::size_t> scalar{{"char", 1}, {"bool", 1}, {"short", 2}, {"int", 4},
                                                    {"float", 4}, {"long", 8}, {"double", 8}, {"ptr", 8}};
    std::vector<Member> members;
    std::string type, name;
    while (std::cin >> type >> name) {
        Member m;
        m.name = name;
        m.type = type;
        std::size_t count = 1;
        std::string base = type;
        if (auto b = type.find('['); b != std::string::npos) {
            base = type.substr(0, b);
            count = std::stoul(type.substr(b + 1));
        }
        const std::size_t s = scalar.at(base);
        m.size = s * count;
        m.align = s;   // every scalar here is naturally aligned
        members.push_back(m);
    }
    std::vector<const Member*> declared;
    for (const Member& m : members) declared.push_back(&m);
    auto sorted = declared;
    std::stable_sort(sorted.begin(), sorted.end(), [](const Member* a, const Member* b) { return a->align > b->align; });

    const Layout a = lay_out(declared), b = lay_out(sorted);
    print("declared", a);
    print("sorted", b);
    std::cout << "saved " << a.size - b.size << " bytes\n";
}
```

```hint
Round `x` up to a multiple of `a`: `(x + a - 1) / a * a`.
```

```hint
`std::stable_sort` with the comparator `a.align > b.align` keeps equal-alignment members in their original
order, which the expected output relies on.
```

```stdin
char tag
double value
char flag
int count
bool done
```

```expected
declared:
  0 tag (char, size 1)
  8 value (double, size 8)
  16 flag (char, size 1)
  20 count (int, size 4)
  24 done (bool, size 1)
  size 32 align 8 padding 17
sorted:
  0 value (double, size 8)
  8 count (int, size 4)
  12 tag (char, size 1)
  13 flag (char, size 1)
  14 done (bool, size 1)
  size 16 align 8 padding 1
saved 16 bytes
```

```stdin
char[3] code
short id
char[5] name
ptr next
```

```expected
declared:
  0 code (char[3], size 3)
  4 id (short, size 2)
  6 name (char[5], size 5)
  16 next (ptr, size 8)
  size 24 align 8 padding 6
sorted:
  0 next (ptr, size 8)
  8 id (short, size 2)
  10 code (char[3], size 3)
  13 name (char[5], size 5)
  size 24 align 8 padding 6
saved 0 bytes
```

```stdin
bool a
long b
bool c
int[3] d
short e
char[7] f
double g
float h
```

```expected hidden
declared:
  0 a (bool, size 1)
  8 b (long, size 8)
  16 c (bool, size 1)
  20 d (int[3], size 12)
  32 e (short, size 2)
  34 f (char[7], size 7)
  48 g (double, size 8)
  56 h (float, size 4)
  size 64 align 8 padding 21
sorted:
  0 b (long, size 8)
  8 g (double, size 8)
  16 d (int[3], size 12)
  28 h (float, size 4)
  32 e (short, size 2)
  34 a (bool, size 1)
  35 c (bool, size 1)
  36 f (char[7], size 7)
  size 48 align 8 padding 5
saved 16 bytes
```

```stdin
char[1] only
```

```expected hidden
declared:
  0 only (char[1], size 1)
  size 1 align 1 padding 0
sorted:
  0 only (char[1], size 1)
  size 1 align 1 padding 0
saved 0 bytes
```

```stdin
short s1
int i1
short s2
int i2
char c1
short[3] s3
```

```expected hidden
declared:
  0 s1 (short, size 2)
  4 i1 (int, size 4)
  8 s2 (short, size 2)
  12 i2 (int, size 4)
  16 c1 (char, size 1)
  18 s3 (short[3], size 6)
  size 24 align 4 padding 5
sorted:
  0 i1 (int, size 4)
  4 i2 (int, size 4)
  8 s1 (short, size 2)
  10 s2 (short, size 2)
  12 s3 (short[3], size 6)
  18 c1 (char, size 1)
  size 20 align 4 padding 1
saved 4 bytes
```

```stdin
```

```expected hidden
declared:
  size 1 align 1 padding 1
sorted:
  size 1 align 1 padding 1
saved 0 bytes
```
:::

:::exercise Eytzinger search {hard}
Binary search over a sorted array jumps around memory: the first probes are far apart, so each one is a
cache miss. The **Eytzinger layout** stores the array in the order of a breadth-first walk of the implicit
binary search tree: index 1 is the root (the median), `2k` and `2k + 1` are the children of `k`. The first
few levels of the tree sit together at the start of the array and stay in cache, and the search becomes a
branch-free loop:

```cpp
std::size_t k = 1;
while (k <= n) k = 2 * k + (tree[k] < key);   // left if tree[k] >= key, else right
```

When the loop ends, `k` encodes the path taken. The answer is the last node where the search went
**left**: strip the trailing 1-bits (right moves) and one more bit with `k >>= std::countr_one(k) + 1`.
If `k` is then 0, every element is smaller than the key.

Build the layout from the sorted array with an in-order traversal of the implicit tree (visit `2k`, assign
the next sorted value to `k`, visit `2k + 1`), remembering each node's position in the sorted array. Answer
lower-bound queries (the first sorted index whose value is `>= key`, or `n`), and check each answer against
`std::lower_bound`.

**Input:** `n` (`n >= 0`) and `n` integers in non-decreasing order, then `q` and `q` keys.
**Output:** `layout:` followed by the values in Eytzinger order (`tree[1..n]`), then the answers on one
line, then `agree` or `disagree`.

```cpp starter
#include <algorithm>
#include <bit>
#include <iostream>
#include <vector>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <bit>
#include <cstddef>
#include <iostream>
#include <vector>

class Eytzinger {
public:
    explicit Eytzinger(const std::vector<int>& sorted)
        : tree_(sorted.size() + 1), rank_(sorted.size() + 1), n_(sorted.size()) {
        std::size_t next = 0;
        build(sorted, next, 1);
    }

    // index (in the sorted array) of the first element >= key, or n if none
    std::size_t lower_bound(int key) const {
        std::size_t k = 1;
        while (k <= n_) k = 2 * k + (tree_[k] < key);   // left child 2k, right child 2k+1, no branch
        // k went right after the answer's node, then left all the way down: undo those steps
        k >>= std::countr_one(k) + 1;
        return k == 0 ? n_ : rank_[k];
    }

    const std::vector<int>& tree() const { return tree_; }

private:
    // in-order traversal of the implicit tree assigns the sorted values
    void build(const std::vector<int>& sorted, std::size_t& next, std::size_t k) {
        if (k > n_) return;
        build(sorted, next, 2 * k);
        rank_[k] = next;
        tree_[k] = sorted[next++];
        build(sorted, next, 2 * k + 1);
    }

    std::vector<int> tree_;          // 1-based: tree_[1] is the root
    std::vector<std::size_t> rank_;  // position of tree_[k] in the sorted array
    std::size_t n_;
};

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<int> v(n);
    for (int& x : v) std::cin >> x;
    Eytzinger e(v);
    std::cout << "layout:";
    for (std::size_t k = 1; k <= n; ++k) std::cout << ' ' << e.tree()[k];
    std::cout << '\n';
    int q;
    std::cin >> q;
    bool agree = true;
    for (int i = 0; i < q; ++i) {
        int key;
        std::cin >> key;
        const std::size_t got = e.lower_bound(key);
        agree = agree && got == static_cast<std::size_t>(std::lower_bound(v.begin(), v.end(), key) - v.begin());
        std::cout << (i ? " " : "") << got;
    }
    std::cout << '\n' << (agree ? "agree" : "disagree") << '\n';
}
```

```hint
Use 1-based storage (`tree.size() == n + 1`, element 0 unused). The recursive build is
`build(k): if (k > n) return; build(2k); tree[k] = sorted[next]; rank[k] = next++; build(2k + 1);`.
```

```hint
Why `k >>= countr_one(k) + 1`? After the last left turn at node `j`, the search only went right, so
`k == (2j) * 2^r + (2^r - 1)` for some `r`: the binary of `j`, a 0, and `r` ones.
```

```stdin
7 1 3 5 7 9 11 13 6 0 1 4 13 14 8
```

```expected
layout: 7 3 11 1 5 9 13
0 0 2 6 7 4
agree
```

```stdin
0 2 5 -5
```

```expected
layout:
0 0
agree
```

```stdin
10 2 2 2 2 2 2 2 2 2 2 4 1 2 3 -2147483648
```

```expected hidden
layout: 2 2 2 2 2 2 2 2 2 2
0 0 10 0
agree
```

```stdin
37 -49 -49 -42 -42 -34 -31 -31 -30 -26 -21 -21 -20 -17 -3 -1 0 10 10 10 10 16 19 19 20 20 24 25 27 27 30 31 31 35 41 44 47 49 40 15 -55 -22 39 -57 45 50 -26 0 16 32 57 52 -11 31 40 57 -6 -10 33 42 13 -4 59 -43 52 -14 -48 -56 -43 3 -33 -27 26 -5 39 20 49 -22 -7
```

```expected hidden
layout: 19 -3 30 -30 10 24 41 -42 -20 0 10 20 27 31 47 -49 -31 -21 -17 -1 10 10 16 19 20 25 27 31 35 44 49 -49 -42 -34 -31 -26 -21
20 0 9 33 0 35 37 8 15 20 32 37 37 13 30 33 37 13 13 32 34 20 13 37 2 37 13 2 0 2 16 5 8 27 13 33 23 36 9 13
agree
```

```stdin
1 100 3 99 100 101
```

```expected hidden
layout: 100
0 0 1
agree
```

```checks
must countr_one|__builtin_ffs|countr_zero :: Recover the answer from the path bits.
```
:::

:::exercise Allocation-free CSV aggregator {hard}
Aggregate a stream of `key,value` records into per-key statistics, fast: parse with `std::string_view`
and `std::from_chars` (no `std::stoll`, no `std::istringstream`, no `substr` on `std::string`), reuse one
line buffer, and allocate only when a new key appears.

A line is **valid** if it contains a comma, the part before the **first** comma (the key) is non-empty,
and the part after it is an integer in the range of `long long`, in the exact form `std::from_chars`
accepts (optional `-`, digits; no `+`, no spaces, nothing after the digits). Everything else, including
empty lines and lines with a second comma, is an error. Keys are taken verbatim (spaces are part of the
key).

**Input:** lines until end of input. The sums fit in a `long long`.
**Output:** per key, in increasing (byte-wise) key order, `key: count C sum S min A max B`, then
`lines L errors E`.

```cpp starter
#include <charconv>
#include <iostream>
#include <string>
#include <string_view>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <charconv>
#include <cstddef>
#include <iostream>
#include <limits>
#include <map>
#include <string>
#include <string_view>
#include <system_error>
#include <unordered_map>
#include <vector>

struct Stats {
    long long count = 0, sum = 0;
    long long min = std::numeric_limits<long long>::max();
    long long max = std::numeric_limits<long long>::min();
};

// Parses "key,value" without allocating. Returns false for malformed lines.
bool parse(std::string_view line, std::string_view& key, long long& value) {
    const std::size_t comma = line.find(',');
    if (comma == std::string_view::npos || comma == 0) return false;     // no comma, or empty key
    key = line.substr(0, comma);
    const std::string_view num = line.substr(comma + 1);
    if (num.empty()) return false;
    const char* first = num.data();
    const char* last = num.data() + num.size();
    auto [ptr, ec] = std::from_chars(first, last, value);
    return ec == std::errc() && ptr == last;                            // whole field, in range
}

int main() {
    std::unordered_map<std::string, Stats> stats;
    stats.reserve(1024);
    std::string line, key_buf;
    long long errors = 0, lines = 0;
    while (std::getline(std::cin, line)) {
        ++lines;
        std::string_view key;
        long long value;
        if (!parse(line, key, value)) {
            ++errors;
            continue;
        }
        key_buf.assign(key);   // reused buffer: allocates only when a longer key arrives
        Stats& s = stats[key_buf];
        ++s.count;
        s.sum += value;
        s.min = std::min(s.min, value);
        s.max = std::max(s.max, value);
    }
    std::vector<const std::pair<const std::string, Stats>*> sorted;
    for (const auto& kv : stats) sorted.push_back(&kv);
    std::sort(sorted.begin(), sorted.end(), [](auto* a, auto* b) { return a->first < b->first; });
    for (auto* kv : sorted)
        std::cout << kv->first << ": count " << kv->second.count << " sum " << kv->second.sum << " min "
                  << kv->second.min << " max " << kv->second.max << '\n';
    std::cout << "lines " << lines << " errors " << errors << '\n';
}
```

```hint
`auto [ptr, ec] = std::from_chars(first, last, value);` succeeded only if `ec == std::errc()`, and the
whole field was a number only if `ptr == last`. Out-of-range numbers give `std::errc::result_out_of_range`.
```

```hint
A `std::unordered_map<std::string, Stats>` lookup needs a `std::string` key. Assign the `string_view` into
a reused `std::string` buffer (`buf.assign(key)`), which only allocates when a longer key shows up.
```

```stdin
cpu,5
mem,100
cpu,-3
cpu,10
net,0
```

```expected
cpu: count 3 sum 12 min -3 max 10
mem: count 1 sum 100 min 100 max 100
net: count 1 sum 0 min 0 max 0
lines 5 errors 0
```

```stdin
a,1
nocomma
,5
b,

b,12x
b, 3
b,+4
c,9223372036854775807
c,9223372036854775808
d,1,2
e,-0
```

```expected
a: count 1 sum 1 min 1 max 1
c: count 1 sum 9223372036854775807 min 9223372036854775807 max 9223372036854775807
e: count 1 sum 0 min 0 max 0
lines 12 errors 9
```

```stdin
beta,498735258635
beta,-1815430296
alpha,539133622734
x,-175266421140
beta,-205035088088
gamma delta,-526102690406
gamma delta,-922850485951
alpha,949960655844
gamma delta,-702745774952
beta,131821733544
alpha,758483882865
beta,659613183696
alpha,-33472865354
beta,-8330962774
beta,-97682305204
beta,-472195889003
alpha,-842766113896
gamma delta,362554609143
beta,-706200027658
beta,585267982129
gamma delta,391626295058
alpha,964190321068
beta,582392720975
gamma delta,605592605112
x,-870081259256
beta,-528067838524
alpha,-505309537438
x,-570838868287
x,739222264700
alpha,-567233489218
x,-828627214533
x,-598121733126
alpha,916749946263
gamma delta,-305919852454
alpha,353407625804
x,-409853629132
alpha,38330037520
gamma delta,-702277572208
alpha,-859506389492
alpha,-796027534411
beta,7336112462
gamma delta,807800581408
gamma delta,-523136608561
beta,286361124894
x,-806810252956
x,-301960518451
x,-271022901380
gamma delta,165506271315
gamma delta,481449722013
beta,-229068544301
x,-464179211011
beta,-671561437124
x,-948004381481
beta,84363971762
gamma delta,613434237645
x,146615119432
gamma delta,-121564262189
alpha,824369878752
beta,-803605849317
beta,-841932989772
x,618920282853
beta,-248745784345
x,281528804533
gamma delta,710416647725
alpha,168973688492
x,342357469743
gamma delta,-393332057845
beta,381866091694
alpha,-139602828361
alpha,-74458027760
alpha,37022642983
alpha,-648076378653
gamma delta,-627102960914
alpha,319887408992
x,679665526530
gamma delta,97114746034
x,195811797915
gamma delta,636881932918
x,936797237340
beta,869618402426
alpha,109598388720
gamma delta,-600986038299
x,971616726405
alpha,-558287254371
alpha,-380767705153
gamma delta,392421979726
alpha,-989248949070
gamma delta,832601052560
gamma delta,187773453496
gamma delta,-280748852031
alpha,-700894244610
gamma delta,93382662541
beta,752649673802
beta,-973254124848
beta,-893498351731
 alpha,4
x,-785205334453
x,95667140312
gamma delta,590521232241
beta,-525278901067
alpha,-433092997920
beta,-551011920188
x,181235215445
alpha,-402002653038
beta,-109537484545
alpha,-864365882948
gamma delta,-423098297451
beta,-552829707629
gamma delta,733820673728
gamma delta,-969819860478
gamma delta,-527872576618
alpha,131249692650
gamma delta,546683909780
x,-305623414671
alpha,-336994697398
x,881922051884
gamma delta,742250418570
gamma delta,-538591314413
alpha,651495228913
x,-582758724126
alpha,195721403196
x,0x10
gamma delta,440889555431
alpha,-80054719789
beta,-45058342331
gamma delta,-563125821274
alpha,-783003823509
alpha,458678098456
beta,347237339798
gamma delta,-787880589221
beta,157233506159
x,-808061935446
gamma delta,-220160288552
gamma delta,474512513358
beta,710333906490
alpha,-477135857322
beta,178586629389
alpha,-761859178414
x,280843332156
alpha,404843637828
alpha,98925247380
gamma delta,-47516828893
beta,-652793923423
x,-581434681927
x,15504311560
alpha,398434362424
beta,-924452059396
alpha,-574645230081
gamma delta,-236446796385
gamma delta,408708810564
gamma delta,256411093611
gamma delta,503603311517
alpha,-851899925256
x,-835415366212
alpha,-129144959073
x,-608058283088
beta,-547285770235
alpha,312324747300
alpha,208504165728
x,376032566327
beta,125688601553
x,131407959359
gamma delta,678493927037
x,-11599563055
x,375235113847
alpha,-839715085287
alpha,--3
alpha,-561500774844
gamma delta,-74218502568
beta,-114374969743
alpha ,5
beta,-785734639953
gamma delta,-828379718282
x,968193803977
alpha,-466507953449
gamma delta,457211658859
gamma delta,-124907443807
beta,-907289660731
beta,712412509072
gamma delta,-117626257193
gamma delta,-185075764686
gamma delta,32087897186
beta,865705945699
alpha,854574206318
x,799419295658
beta,1e5
x,-529090056425
beta,-628406324585
alpha,124645427109
beta,198160327968
alpha,715827626066
x,772978450125
alpha,214453530521
x,859526640383
gamma delta,-902345304990
alpha,557691242950
beta,537415308162
x,167480257257
alpha,-424795342329
gamma delta,184894896913
alpha,-7539302920
alpha,-950689665942
alpha,-22302180550
x,316706766556
beta,809037396509
```

```expected hidden
 alpha: count 1 sum 4 min 4 max 4
alpha: count 57 sum -4755424830980 min -989248949070 max 964190321068
alpha : count 1 sum 5 min 5 max 5
beta: count 47 sum -3543210599993 min -973254124848 max 869618402426
gamma delta: count 53 sum 174814174868 min -969819860478 max 832601052560
x: count 43 sum -157325615859 min -948004381481 max 971616726405
lines 205 errors 3
```

```stdin
m,-9223372036854775808
m,9223372036854775807
```

```expected hidden
m: count 2 sum -1 min -9223372036854775808 max 9223372036854775807
lines 2 errors 0
```

```stdin
```

```expected hidden
lines 0 errors 0
```

```checks
must std::from_chars :: Parse the numbers with std::from_chars.
must string_view :: Slice the line with std::string_view.
mustnot stoll|stoi|stol|istringstream|stringstream :: Avoid the allocating, locale-aware parsers.
```
:::
