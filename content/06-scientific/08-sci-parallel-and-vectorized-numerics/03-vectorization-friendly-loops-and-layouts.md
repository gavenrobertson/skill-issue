---
title: Vectorization-Friendly Loops and Data Layouts
summary: Write numeric loops the compiler can turn into SIMD code, with no possible aliasing, structure-of-arrays layouts, branch-free bodies and explicitly ordered reductions, and learn how to check what the vectorizer did.
---

Every core of a modern CPU has **SIMD** units that apply one instruction to a short vector: with SSE2 (part
of every x86-64 CPU) a 128-bit register holds 2 doubles or 4 floats; AVX2 doubles that, AVX-512 doubles it
again. A loop that uses them can do 2 to 16 times more arithmetic per instruction. The Performance
Engineering module introduced the idea and the auto-vectorizer's basic requirements. This lesson is about
**writing numeric code in the shape the vectorizer wants**, and about keeping the results well-defined
when it succeeds.

## When does GCC vectorize?

- `-O1` (what the in-browser IDE uses): **no auto-vectorization**.
- `-O2`: since GCC 12, "cheap" vectorization of loops where it needs no runtime checks.
- `-O3`: full vectorization, including versioned loops with runtime alias checks.
- `-march=native` (or `-mavx2`, ...) unlocks wider vectors; without it, x86-64 code targets SSE2 only.

Ask the compiler what it did with `-fopt-info-vec-optimized` (successes) and `-fopt-info-vec-missed`
(failures with reasons), or read the assembly on Compiler Explorer: packed instructions end in `pd`/`ps`
(`addpd`, `mulps`, `vfmadd231pd`), scalar ones in `sd`/`ss`.

## Rule 1: make aliasing impossible

```cpp
void axpy(double a, const double* x, double* y, std::size_t n) {
    for (std::size_t i = 0; i < n; ++i) y[i] += a * x[i];
}
```

If `x` and `y` could overlap (`x == y + 1`), vector loads of `x` would read values that should already have
been updated. GCC either adds a runtime overlap check plus a scalar fallback, or gives up. Ways to promise
there's no overlap:

- `__restrict` on the pointer parameters (a GCC/Clang/MSVC extension; breaking the promise is UB),
- work on **local copies** of values that are read repeatedly (a local whose address is never taken can't alias),
- use distinct types where possible (the strict aliasing rule says a `double*` and an `int*` don't alias).

```cpp
void axpy(double a, const double* __restrict x, double* __restrict y, std::size_t n);
```

> **Note:** A loop bound read through memory (`this->n`, or `v.size()` of a vector passed by reference) must
> be reloaded every iteration if a store inside the loop might change it. A store through `double*` can't
> modify a `std::size_t` (strict aliasing), but a store through `char*` or `std::byte*` can modify anything,
> which is one reason byte-oriented loops optimize worse. Copying bounds into local variables is a cheap
> habit that removes the question.

## Rule 2: structure of arrays

Particles stored as an **array of structures** (AoS):

```cpp
struct Particle { double x, y, z, vx, vy, vz, mass; };
std::vector<Particle> particles;                     // x y z vx vy vz m | x y z vx vy vz m | ...
```

To update all `x` values, the loop reads one `double` every 56 bytes: SIMD loads need **contiguous** data,
so the compiler must gather values one by one (or give up), and 6/7 of every cache line it loads is wasted.

A **structure of arrays** (SoA) stores each field contiguously:

```cpp
struct Particles {
    std::vector<double> x, y, z, vx, vy, vz, mass;   // x x x x ... | y y y y ... | ...
};

for (std::size_t i = 0; i < n; ++i) p.x[i] += dt * p.vx[i];   // two contiguous streams: ideal for SIMD
```

SoA is the standard layout for numeric kernels (it's also what GPUs want). AoS is nicer when code handles
one object at a time; **AoSoA** (small fixed-size blocks of SoA, e.g. 8 particles per block) is a compromise
used by high-performance particle codes.

## Rule 3: no unpredictable control flow in the body

Branches inside the loop body prevent straightforward vectorization. Write conditional updates as
**selects**, which map to compare-and-blend instructions:

```cpp
for (std::size_t i = 0; i < n; ++i) {
    double v = a[i] * g + o;
    v = v < lo ? lo : v;          // or std::max(v, lo)
    v = v > hi ? hi : v;
    out[i] = v;
}
```

Function calls must be inlinable. `std::sqrt` is fine (it's a single `sqrtpd` instruction); `std::exp`,
`std::sin` etc. need a vector math library (glibc's libmvec, used with `-ffast-math` or `-fno-math-errno`
plus `#pragma omp simd`) and otherwise stay scalar.

## Rule 4: decide the order of reductions yourself

A floating-point sum `s += x[i]` doesn't vectorize without `-ffast-math`, because vectorizing changes the
order of the additions. Instead of allowing the compiler to reorder (and losing control over the result),
write the vector order **explicitly**: keep `L` independent accumulators, lane `l` summing elements
`i ≡ l (mod L)`, and combine the lanes in a fixed way at the end.

```cpp
double sum4(const double* x, std::size_t n) {
    double s[4] = {0, 0, 0, 0};
    for (std::size_t i = 0; i < n; ++i) s[i % 4] += x[i];   // lane i % 4
    return (s[0] + s[1]) + (s[2] + s[3]);
}
```

In the vectorized form (`i` in steps of 4, the 4 lanes in one 256-bit register, or two 128-bit ones) this is
exactly the same sequence of additions, so scalar and SIMD versions give **identical bits**. The `i % 4`
form is the specification; a fast version unrolls it. This is the reduction order the next lesson implements
with intrinsics.

## Alignment

Vector loads are fastest on addresses that are multiples of the vector size, and some instructions
(`_mm_load_pd`) require it. Modern CPUs handle unaligned loads (`_mm_loadu_pd`) at nearly full speed as long
as they don't cross a cache line. Tools: `alignas(32)` on arrays, `std::aligned_alloc`, an allocator for
`std::vector`, and C++20's `std::assume_aligned<32>(ptr)` to tell the compiler a pointer is aligned.

:::quiz
Why is a structure-of-arrays layout usually faster for `for (i) x[i] += dt * vx[i];` than an array of
structures `{x, y, z, vx, vy, vz}`?

- [ ] It uses less memory.
- [x] Each field is contiguous, so the loop reads two dense streams that load directly into SIMD registers and use every byte of each cache line.
- [ ] Structures can't be used in vectorized loops.
- [ ] It avoids aliasing between `x` and `vx`.

In AoS, the values the loop needs are 48 bytes apart, interleaved with fields it doesn't touch. SoA gives
contiguous, fully used memory, which is what both SIMD loads and the cache want.
:::

:::quiz
`s[i % 4] += x[i]` with a final `(s[0] + s[1]) + (s[2] + s[3])` gives a different result from the plain loop
`s += x[i]`. Which statement is true?

- [ ] One of them has a bug.
- [x] Both are correct; they're different, fully specified orders of the same additions, and the 4-lane one maps directly onto SIMD.
- [ ] The 4-lane version is non-deterministic.
- [ ] They're identical whenever `n` is a multiple of 4.

Neither is "the" sum; each is one well-defined rounding of it. The 4-lane order is deterministic and is
exactly what a 4-wide SIMD loop computes, so it's a good order to standardize on.
:::

:::exercise Center of mass from SoA {easy}
Read `n` particles given as records `x y z m` (array of structures), store them as a structure of arrays
(one `std::vector<double>` per field), and compute the center of mass `(sum m x / M, sum m y / M, sum m z / M)`
with `M = sum m`, using one loop per coordinate over the SoA arrays.

**Input:** `n` (`1 <= n <= 10^5`), then `n` lines `x y z m` (`m > 0`).
**Output:** `M` and the three coordinates of the center of mass, on one line, each with 6 digits after the
decimal point (no `-0.000000`).

```cpp starter
#include <iomanip>
#include <iostream>
#include <vector>

struct Particles {
    std::vector<double> x, y, z, m;
};

int main() {
    std::size_t n;
    std::cin >> n;
    Particles p;
}
```

```cpp solution
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <vector>

struct Particles {
    std::vector<double> x, y, z, m;
};

double weighted(const std::vector<double>& coord, const std::vector<double>& m) {
    double s = 0;
    for (std::size_t i = 0; i < coord.size(); ++i) s += m[i] * coord[i];
    return s;
}

double clean(double v) { return std::fabs(v) < 5e-7 ? 0.0 : v; }

int main() {
    std::size_t n;
    std::cin >> n;
    Particles p;
    p.x.resize(n);
    p.y.resize(n);
    p.z.resize(n);
    p.m.resize(n);
    for (std::size_t i = 0; i < n; ++i) std::cin >> p.x[i] >> p.y[i] >> p.z[i] >> p.m[i];
    double total = 0;
    for (double v : p.m) total += v;
    std::cout << std::fixed << std::setprecision(6) << total << ' ' << clean(weighted(p.x, p.m) / total) << ' '
              << clean(weighted(p.y, p.m) / total) << ' ' << clean(weighted(p.z, p.m) / total) << '\n';
}
```

```hint
Resize the four vectors to `n` and read record `i` straight into `x[i]`, `y[i]`, `z[i]`, `m[i]`.
```

```stdin
2
0 0 0 1
4 2 -2 3
```

```expected
4.000000 3.000000 1.500000 -1.500000
```

```stdin
1
1.5 -2.5 3.25 7
```

```expected
7.000000 1.500000 -2.500000 3.250000
```

```stdin
4
1 0 0 1
-1 0 0 1
0 1 0 1
0 -1 0 1
```

```expected hidden
4.000000 0.000000 0.000000 0.000000
```

```checks
must std::vector<double>\s+x :: Store the coordinates in a structure of arrays.
```
:::

:::exercise Four-lane dot product {medium}
Compute the dot product of two generated vectors in the explicit 4-lane order from the lesson:
`s[i % 4] += a[i] * b[i]` for `i = 0 .. n-1` (all lanes start at `0.0`), then
`result = (s[0] + s[1]) + (s[2] + s[3])`. Also compute the plain sequential dot product (`s += a[i] * b[i]`)
for comparison. Generate the data with the course PRNG: first `a[i] = uniform01() - 0.5` for all `i`, then
`b[i] = uniform01() - 0.5` for all `i`.

**Input:** `seed n` (`1 <= n <= 2 * 10^6`).
**Output:** `lanes X` and `sequential Y`, printed with `std::setprecision(17)`. (Every addition's order is
specified, so both are determined to the last bit.)

```cpp starter
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Rng {
public:
    explicit Rng(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t next() {
        const std::uint64_t result = std::rotl(s_[1] * 5, 7) * 9;
        const std::uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = std::rotl(s_[3], 45);
        return result;
    }
    double uniform01() { return static_cast<double>(next() >> 11) * 0x1.0p-53; }

private:
    std::uint64_t s_[4];
};

int main() {
}
```

```cpp solution
#include <bit>
#include <cstddef>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <vector>

std::uint64_t splitmix64(std::uint64_t& state) {
    std::uint64_t z = (state += 0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
    z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
    return z ^ (z >> 31);
}

class Rng {
public:
    explicit Rng(std::uint64_t seed) {
        for (auto& word : s_) word = splitmix64(seed);
    }
    std::uint64_t next() {
        const std::uint64_t result = std::rotl(s_[1] * 5, 7) * 9;
        const std::uint64_t t = s_[1] << 17;
        s_[2] ^= s_[0];
        s_[3] ^= s_[1];
        s_[1] ^= s_[2];
        s_[0] ^= s_[3];
        s_[2] ^= t;
        s_[3] = std::rotl(s_[3], 45);
        return result;
    }
    double uniform01() { return static_cast<double>(next() >> 11) * 0x1.0p-53; }

private:
    std::uint64_t s_[4];
};

int main() {
    std::uint64_t seed;
    std::size_t n;
    std::cin >> seed >> n;
    Rng rng(seed);
    std::vector<double> a(n), b(n);
    for (auto& v : a) v = rng.uniform01() - 0.5;
    for (auto& v : b) v = rng.uniform01() - 0.5;
    double s[4] = {0.0, 0.0, 0.0, 0.0};
    std::size_t i = 0;
    for (; i + 4 <= n; i += 4) {                 // unrolled: the same order as s[i % 4] += ...
        s[0] += a[i] * b[i];
        s[1] += a[i + 1] * b[i + 1];
        s[2] += a[i + 2] * b[i + 2];
        s[3] += a[i + 3] * b[i + 3];
    }
    for (; i < n; ++i) s[i % 4] += a[i] * b[i];
    const double lanes = (s[0] + s[1]) + (s[2] + s[3]);
    double sequential = 0.0;
    for (std::size_t k = 0; k < n; ++k) sequential += a[k] * b[k];
    std::cout << std::setprecision(17) << "lanes " << lanes << "\nsequential " << sequential << '\n';
}
```

```hint
Unrolling by 4 (`i += 4` with four statements, then a short tail loop for the last `n % 4` elements) gives
exactly the same additions as `s[i % 4] += ...`, without the modulo in the hot loop.
```

```hint
The tail elements also go to lane `i % 4`: with `n = 6`, elements 4 and 5 are added to `s[0]` and `s[1]`.
```

```stdin
1 8
```

```expected
lanes -0.0062772206709414968
sequential -0.0062772206709414691
```

```stdin
1 6
```

```expected
lanes -0.14555516146162942
sequential -0.14555516146162939
```

```stdin
42 2000000
```

```expected hidden
lanes 135.93615724057111
sequential 135.93615724057543
```

```stdin
3 1
```

```expected hidden
lanes 0.026800123449990495
sequential 0.026800123449990495
```
:::

:::exercise Bouncing particles {medium}
Advance `n` particles, stored as a structure of arrays, through `K` time steps under gravity with a
bouncing floor. Each step, for every particle:

```
vy = vy - g * dt
x  = x + vx * dt
y  = y + vy * dt
if y < 0:  y = -y;  vy = -vy * e         (reflect off the floor y = 0, losing energy)
```

Write the floor reflection branch-free (with `std::abs`/`std::fabs` and a select such as `y < 0 ? a : b`),
and keep every field in its own `std::vector<double>`.

**Input:** `n K dt g e`, then `n` lines `x y vx vy` (`y >= 0`).
**Output:** `n` lines `x y` after `K` steps, 4 digits after the decimal point (no `-0.0000`), then
`max height H`: the largest `y` of any particle after the last step (4 digits).

```cpp starter
#include <cmath>
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    int steps;
    double dt, g, e;
    std::cin >> n >> steps >> dt >> g >> e;
}
```

```cpp solution
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <vector>

struct Particles {
    std::vector<double> x, y, vx, vy;
};

void step(Particles& p, double dt, double g, double e) {
    const std::size_t n = p.x.size();
    double* __restrict x = p.x.data();
    double* __restrict y = p.y.data();
    double* __restrict vx = p.vx.data();
    double* __restrict vy = p.vy.data();
    for (std::size_t i = 0; i < n; ++i) {
        const double v = vy[i] - g * dt;
        x[i] = x[i] + vx[i] * dt;
        const double ny = y[i] + v * dt;
        const bool below = ny < 0;
        y[i] = std::fabs(ny);                  // -ny when below the floor, ny otherwise
        vy[i] = below ? -v * e : v;            // a select, not a branch
    }
}

double clean(double v) { return std::fabs(v) < 0.00005 ? 0.0 : v; }

int main() {
    std::size_t n;
    int steps;
    double dt, g, e;
    std::cin >> n >> steps >> dt >> g >> e;
    Particles p;
    p.x.resize(n);
    p.y.resize(n);
    p.vx.resize(n);
    p.vy.resize(n);
    for (std::size_t i = 0; i < n; ++i) std::cin >> p.x[i] >> p.y[i] >> p.vx[i] >> p.vy[i];
    for (int s = 0; s < steps; ++s) step(p, dt, g, e);
    std::cout << std::fixed << std::setprecision(4);
    double top = p.y.empty() ? 0.0 : p.y[0];
    for (std::size_t i = 0; i < n; ++i) {
        std::cout << clean(p.x[i]) << ' ' << clean(p.y[i]) << '\n';
        top = std::max(top, p.y[i]);
    }
    std::cout << "max height " << clean(top) << '\n';
}
```

```hint
When `ny < 0`, `-ny` equals `std::fabs(ny)`; when `ny >= 0`, `ny` does. So the new height is always
`std::fabs(ny)`, and only the velocity needs a select.
```

```hint
The order inside a step matters: update `vy` first, then move with the **new** `vy` (semi-implicit Euler).
```

```stdin
1 10 0.1 9.81 0.8
0 1 1 0
```

```expected
1.0000 0.9620
max height 0.9620
```

```stdin
3 200 0.01 9.81 0.9
0 2 0.5 0
1 0 0 5
-2 10 -1 -3
```

```expected
1.0000 0.8423
1.0000 0.3517
-4.0000 7.5059
max height 7.5059
```

```stdin
2 0 0.1 9.81 0.5
3 4 5 6
-1 0 0 0
```

```expected hidden
3.0000 4.0000
-1.0000 0.0000
max height 4.0000
```

```stdin
1 1000 0.005 1 1
0 0.5 0 0
```

```expected hidden
0.0000 0.0025
max height 0.0025
```

```checks
must std::vector<double> :: Keep the particle fields in std::vector<double> arrays.
must fabs|abs :: Reflect the height without a branch.
```
:::
