---
title: Caches, Locality and Data-Oriented Design
summary: The memory hierarchy and its latencies, cache lines and the prefetcher, row versus column traversal, loop order in matrix code, tiling, and laying out data for the way it is used - struct padding, hot/cold splitting, and arrays of structs versus structs of arrays.
---

## The memory wall

A modern core can execute several instructions per nanosecond, but a load that misses every cache waits
for DRAM for about 80-100 ns: a few hundred instructions' worth of time. CPUs hide this with a hierarchy of
caches:

| Level | Typical size | Latency |
| --- | --- | --- |
| registers | ~1 KB | 0 cycles |
| L1 data cache | 32-48 KB per core | ~4-5 cycles (~1 ns) |
| L2 | 0.5-2 MB per core | ~12-15 cycles (~4 ns) |
| L3 (shared) | 8-64 MB | ~40-60 cycles (~10-20 ns) |
| DRAM | GBs | ~200-400 cycles (~80-100 ns) |

For most programs that process data, **how data is laid out and traversed** matters more than how many
instructions run. Two properties make code cache-friendly:

- **Spatial locality**: using data that is next to data you just used. Memory moves between levels in
  **cache lines** of 64 bytes, so reading one `int` brings in its 15 neighbours for free.
- **Temporal locality**: reusing data soon, while it's still in cache.

The hardware **prefetcher** detects sequential and constant-stride access patterns and fetches lines
before you ask for them. A linear scan through an array runs at memory bandwidth; a random walk through
the same memory pays full latency on every access.

## Row versus column traversal

C++ stores a 2-D array (or a flat `vector` indexed `r * cols + c`) in **row-major** order: each row is
contiguous. Traversing row by row walks memory sequentially. Traversing column by column jumps `cols *
sizeof(T)` bytes at every step, using one element from each cache line it loads:

```cpp run
#include <chrono>
#include <cstddef>
#include <iostream>
#include <vector>

int main() {
    const std::size_t n = 2048;
    std::vector<int> m(n * n, 1);
    auto time = [](auto f) {
        const auto t0 = std::chrono::steady_clock::now();
        const long long r = f();
        const auto t1 = std::chrono::steady_clock::now();
        std::cout << "  result " << r << ", "
                  << std::chrono::duration_cast<std::chrono::milliseconds>(t1 - t0).count() << " ms\n";
    };
    std::cout << "row by row:\n";
    time([&] {
        long long s = 0;
        for (std::size_t r = 0; r < n; ++r)
            for (std::size_t c = 0; c < n; ++c) s += m[r * n + c];   // stride 4 bytes
        return s;
    });
    std::cout << "column by column:\n";
    time([&] {
        long long s = 0;
        for (std::size_t c = 0; c < n; ++c)
            for (std::size_t r = 0; r < n; ++r) s += m[r * n + c];   // stride 8 KB
        return s;
    });
}
```

Your numbers will differ, but the column-by-column loop is typically 3 to 10 times slower: same
instructions, same result, different memory access pattern.

### Loop order in matrix multiplication

The textbook `C = A * B` loop `i, j, k` reads `B[k][j]` down a **column** in its inner loop. Reordering the
loops to `i, k, j` makes every inner-loop access sequential (and lets the compiler vectorize it), with
the same result:

```cpp
// i-j-k: inner loop walks B by column (bad)
for (i) for (j) { double s = 0; for (k) s += A[i][k] * B[k][j]; C[i][j] = s; }

// i-k-j: inner loop walks B and C by row (good), A[i][k] is a constant in the inner loop
for (i) for (k) { const double a = A[i][k]; for (j) C[i][j] += a * B[k][j]; }
```

### Tiling

Some algorithms can't make every access sequential. A transpose reads rows and writes columns, so one of
them is always strided. **Tiling** (blocking) processes the matrix in small square blocks (say 32 × 32)
that fit in cache, so the lines loaded for the strided side are fully used before they are evicted:

```cpp
for (std::size_t rb = 0; rb < n; rb += B)          // for each tile...
    for (std::size_t cb = 0; cb < n; cb += B)
        for (std::size_t r = rb; r < std::min(rb + B, n); ++r)      // ...transpose it
            for (std::size_t c = cb; c < std::min(cb + B, n); ++c)
                out[c * n + r] = in[r * n + c];
```

### Pointer chasing

A linked list, a tree of individually allocated nodes, or a `std::vector<std::unique_ptr<T>>` puts every
element somewhere else on the heap. Each step needs the previous load to finish before the address of the
next one is known, so the prefetcher can't help and the CPU can't overlap the misses. That's why a
`std::vector<T>` usually beats a `std::list<T>` even at operations where the list has better Big-O.

:::quiz
`int grid[1000][1000]` is summed with `for (c) for (r) sum += grid[r][c];`. About how many bytes of each
64-byte cache line that's loaded does the loop actually use before the line is likely evicted?

- [ ] 64
- [ ] 32
- [x] 4
- [ ] 0

Consecutive accesses are 4000 bytes apart, so every access touches a new line and uses one `int` of it.
By the time the loop comes back for the next column, 1000 other lines have been loaded and the first one
is probably gone (an L1 cache holds about 750 lines). Swapping the loops uses all 64 bytes.
:::

## Data-oriented design

Object-oriented design groups data by **what it is**. Data-oriented design groups data by **how it's
used**: which fields are read together, in which loops, how often.

### Padding and field order

Each member must be placed at an offset that's a multiple of its alignment, and the struct's size is
rounded up to a multiple of its largest alignment (so that arrays of it stay aligned). Badly ordered
members waste space, and wasted space is wasted cache:

```cpp run
#include <cstddef>
#include <iostream>

struct Bad {        // offsets:
    char tag;       // 0, then 7 bytes of padding
    double value;   // 8
    char flag;      // 16, then 3 bytes of padding
    int count;      // 20
    bool done;      // 24, then 7 bytes of padding (size rounded up to a multiple of 8)
};

struct Good {       // largest alignment first
    double value;   // 0
    int count;      // 8
    char tag;       // 12
    char flag;      // 13
    bool done;      // 14, then 1 byte of padding
};

int main() {
    std::cout << "Bad:  size " << sizeof(Bad) << ", value at " << offsetof(Bad, value) << ", count at "
              << offsetof(Bad, count) << '\n';
    std::cout << "Good: size " << sizeof(Good) << ", value at " << offsetof(Good, value) << ", count at "
              << offsetof(Good, count) << '\n';
}
```

```output
Bad:  size 32, value at 8, count at 20
Good: size 16, value at 0, count at 8
```

Sorting members by decreasing alignment is a simple rule that's never worse. Half the size means twice as
many elements per cache line.

### Hot/cold splitting

If a loop touches only a few fields of a big struct, the rest still ride along in every cache line.
Move rarely used ("cold") fields out into a separate array or behind a pointer, so the frequently used
("hot") part is dense:

```cpp
struct Customer {                  // 200+ bytes, but the hot loop only reads balance
    std::string name, address, notes;
    double balance;
};

struct CustomerHot { double balance; std::uint32_t cold_index; };   // 16 bytes
struct CustomerCold { std::string name, address, notes; };          // looked up rarely
```

### Arrays of structs versus structs of arrays

An **array of structs** (AoS) stores each object's fields together. A **struct of arrays** (SoA) stores
each field in its own array:

```cpp
// AoS: x y z vx vy vz mass | x y z vx vy vz mass | ...
struct Particle { float x, y, z, vx, vy, vz, mass; };
std::vector<Particle> particles;

// SoA: x x x x ... | y y y y ... | ... | mass mass mass ...
struct Particles { std::vector<float> x, y, z, vx, vy, vz, mass; };
```

A loop that updates positions from velocities uses 6 of the 7 fields: AoS is fine. A loop that sums the
masses uses 1 of 7: in AoS, 6/7 of every cache line is wasted, while in SoA it reads a dense array that
the compiler can also vectorize trivially (four or eight floats per instruction). SoA is the layout of
choice for numeric kernels, game engines (entity-component systems) and columnar databases; AoS is
simpler when you mostly work with whole objects. Real systems often mix them.

:::quiz
Which change most likely speeds up a loop that only reads the `score` field of a
`std::vector<Player>`, where `Player` is a 128-byte struct?

- [ ] Making `score` the first member of `Player`.
- [x] Storing all scores in a separate `std::vector<int>` (structure of arrays for the hot field).
- [ ] Marking the loop variable `const`.
- [ ] Storing `std::unique_ptr<Player>` in the vector instead.

Reordering members doesn't change the fact that each 128-byte player spans two cache lines for 4 useful
bytes. A dense array of scores packs 16 per cache line. Pointers to players would add a cache miss per
element.
:::

:::exercise Reorder for size {easy}
This struct wastes space:

```cpp
struct Order {
    bool express;
    double price;
    short quantity;
    long long id;
    char currency;
    int customer;
};
```

Write `struct PackedOrder` with **the same members** (same names and types) in an order that makes it as
small as possible, and check it with `static_assert(sizeof(PackedOrder) == 24)`.

Then read `n` and print the memory needed for `n` orders in both layouts.

**Input:** `n` (`n >= 0`).
**Output:** `Order: S1 bytes each, T1 total`, then `PackedOrder: S2 bytes each, T2 total`.

```cpp starter
#include <iostream>

struct Order {
    bool express;
    double price;
    short quantity;
    long long id;
    char currency;
    int customer;
};

int main() {
}
```

```cpp solution
#include <iostream>

struct Order {
    bool express;
    double price;
    short quantity;
    long long id;
    char currency;
    int customer;
};

struct PackedOrder {   // decreasing alignment: 8, 8, 4, 2, 1, 1 -> 22 bytes, rounded up to 24
    double price;
    long long id;
    int customer;
    short quantity;
    bool express;
    char currency;
};
static_assert(sizeof(PackedOrder) == 24);

int main() {
    unsigned long long n;
    std::cin >> n;
    std::cout << "Order: " << sizeof(Order) << " bytes each, " << n * sizeof(Order) << " total\n";
    std::cout << "PackedOrder: " << sizeof(PackedOrder) << " bytes each, " << n * sizeof(PackedOrder) << " total\n";
}
```

```hint
Work out `Order`'s layout: `bool` at 0, `double` at 8, `short` at 16, `long long` at 24, `char` at 32, `int`
at 36, size 40. Then put the 8-byte members first, then the `int`, the `short`, and the 1-byte ones.
```

```stdin
1
```

```expected
Order: 40 bytes each, 40 total
PackedOrder: 24 bytes each, 24 total
```

```stdin
1000000
```

```expected
Order: 40 bytes each, 40000000 total
PackedOrder: 24 bytes each, 24000000 total
```

```stdin
0
```

```expected hidden
Order: 40 bytes each, 0 total
PackedOrder: 24 bytes each, 0 total
```

```checks
must struct\s+PackedOrder :: Define struct PackedOrder.
must static_assert :: Check the size with static_assert.
```
:::

:::exercise Cache lines touched {medium}
Compute how much memory traffic an access pattern causes. A loop reads `N` elements of `E` bytes each,
starting at byte address `A`, stepping `S` **elements** at a time: access `i` reads the bytes
`[A + i*S*E, A + i*S*E + E)`. Memory moves in 64-byte cache lines (line `k` holds bytes
`[64k, 64k + 64)`); an element that straddles a line boundary touches both lines.

Print the number of **distinct** cache lines touched, the bytes fetched (`lines * 64`), the bytes the
program actually asked for (`N * E`, counting repeated reads again), and the efficiency
`useful / fetched` as a percentage with one decimal.

**Input:** `A E N S` (`0 <= A < 2^40`, `1 <= E <= 64`, `1 <= N <= 10^6`, `0 <= S <= 10^6`).
**Output:**

```
lines L
fetched F bytes
useful U bytes
efficiency P%
```

```cpp starter
#include <iomanip>
#include <iostream>

int main() {
    unsigned long long A, E, N, S;
    std::cin >> A >> E >> N >> S;
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <unordered_set>

int main() {
    unsigned long long A, E, N, S;
    std::cin >> A >> E >> N >> S;
    std::unordered_set<unsigned long long> lines;
    for (unsigned long long i = 0; i < N; ++i) {
        const unsigned long long first = A + i * S * E;
        const unsigned long long last = first + E - 1;
        for (unsigned long long line = first / 64; line <= last / 64; ++line) lines.insert(line);
    }
    const unsigned long long fetched = lines.size() * 64ULL, useful = N * E;
    std::cout << "lines " << lines.size() << "\nfetched " << fetched << " bytes\nuseful " << useful
              << " bytes\nefficiency " << std::fixed << std::setprecision(1)
              << 100.0 * static_cast<double>(useful) / static_cast<double>(fetched) << "%\n";
}
```

```hint
The first byte of access `i` is `A + i*S*E` and the last is that plus `E - 1`. It touches every line from
`first / 64` to `last / 64` (usually one, sometimes two).
```

```hint
With `S = 0` the loop reads the same element `N` times: one or two lines, but `N * E` useful bytes, so the
efficiency can exceed 100%. That's temporal locality.
```

```stdin
0 4 16 1
```

```expected
lines 1
fetched 64 bytes
useful 64 bytes
efficiency 100.0%
```

```stdin
0 4 16 16
```

```expected
lines 16
fetched 1024 bytes
useful 64 bytes
efficiency 6.2%
```

```stdin
60 8 1 1
```

```expected hidden
lines 2
fetched 128 bytes
useful 8 bytes
efficiency 6.2%
```

```stdin
100 8 10 0
```

```expected hidden
lines 1
fetched 64 bytes
useful 80 bytes
efficiency 125.0%
```

```stdin
1099511627775 12 1000 3
```

```expected hidden
lines 564
fetched 36096 bytes
useful 12000 bytes
efficiency 33.2%
```
:::

:::exercise From AoS to SoA {medium}
A particle system stores `std::vector<Particle>` with `struct Particle { double x, y, vx, vy, mass; }`.
Rewrite it as a **structure of arrays**: one `struct Particles` holding a separate `std::vector<double>`
for each field, and implement two kernels on it:

- `step(dt)`: for every particle, `vy -= 9.81 * dt`, then `x += vx * dt`, `y += vy * dt`; and if `y < 0`,
  set `y = 0` and `vy = -vy * 0.5` (a lossy bounce).
- `total_mass()` and `center_x()` (the mass-weighted mean of `x`).

**Input:** `n` (`n >= 1`), `steps`, `dt`, then `n` lines `x y vx vy mass` (positive total mass).
**Output:** after all steps, the particles' `x y` with 4 decimals, one per line, then `mass M` and
`center_x C` with 4 decimals.

```cpp starter
#include <iomanip>
#include <iostream>
#include <vector>

struct Particle {
    double x, y, vx, vy, mass;
};

int main() {
}
```

```cpp solution
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <vector>

struct Particles {
    std::vector<double> x, y, vx, vy, mass;

    void add(double px, double py, double pvx, double pvy, double m) {
        x.push_back(px);
        y.push_back(py);
        vx.push_back(pvx);
        vy.push_back(pvy);
        mass.push_back(m);
    }
    std::size_t size() const { return x.size(); }

    void step(double dt) {
        for (std::size_t i = 0; i < size(); ++i) {
            vy[i] -= 9.81 * dt;
            x[i] += vx[i] * dt;
            y[i] += vy[i] * dt;
            if (y[i] < 0) {
                y[i] = 0;
                vy[i] = -vy[i] * 0.5;
            }
        }
    }
    double total_mass() const {   // touches one dense array only
        double m = 0;
        for (double v : mass) m += v;
        return m;
    }
    double center_x() const {
        double s = 0;
        for (std::size_t i = 0; i < size(); ++i) s += x[i] * mass[i];
        return s / total_mass();
    }
};

int main() {
    std::size_t n;
    int steps;
    double dt;
    std::cin >> n >> steps >> dt;
    Particles p;
    for (std::size_t i = 0; i < n; ++i) {
        double x, y, vx, vy, m;
        std::cin >> x >> y >> vx >> vy >> m;
        p.add(x, y, vx, vy, m);
    }
    for (int s = 0; s < steps; ++s) p.step(dt);
    std::cout << std::fixed << std::setprecision(4);
    for (std::size_t i = 0; i < p.size(); ++i) std::cout << p.x[i] << ' ' << p.y[i] << '\n';
    std::cout << "mass " << p.total_mass() << "\ncenter_x " << p.center_x() << '\n';
}
```

```hint
`struct Particles { std::vector<double> x, y, vx, vy, mass; };` with an `add` function that pushes one
value onto each vector. Element `i` of every vector belongs to particle `i`.
```

```hint
Keep the order of operations exactly as specified (velocity first, then position, then the bounce), or
the floating-point results will differ in the last digits.
```

```stdin
2 1 0.5
0 10 2 0 1
5 0.1 0 0 3
```

```expected
1.0000 7.5475
5.0000 0.0000
mass 4.0000
center_x 4.0000
```

```stdin
1 3 0.1
0 0 1 5 2
```

```expected
0.3000 0.9114
mass 2.0000
center_x 0.3000
```

```stdin
3 4 0.25
-1 2 1 1 1
0 0 0 0 1
3 1 -2 3 2
```

```expected hidden
0.0000 0.1816
0.0000 0.0000
1.0000 0.0000
mass 4.0000
center_x 0.5000
```

```checks
mustnot std::vector<\s*Particle\s*> :: Store each field in its own vector instead of a vector of Particle.
must std::vector<double> :: Use std::vector<double> columns.
```
:::
