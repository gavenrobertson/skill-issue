---
title: The Optimizer and SIMD
summary: What the compiler does at -O2 (inlining, constant folding, dead code elimination, loop optimizations), how undefined behavior feeds the optimizer, how to read Compiler Explorer output at a glance, and an introduction to SIMD - auto-vectorization, why aliasing and floating-point rules block it, and multiple accumulators.
---

## The as-if rule

The C++ standard describes an abstract machine. A compiler may transform your program in any way at all,
**as if** it ran on that machine: only the observable behavior (I/O, `volatile` accesses, atomics and
synchronization) has to match. Everything else (which variables live in memory, in which order
independent statements run, whether a loop exists at all) is fair game.

| Flag | Meaning |
| --- | --- |
| `-O0` | no optimization (default); every variable lives in memory; good for debugging |
| `-O1` | cheap optimizations |
| `-O2` | the standard release level: almost everything that doesn't trade size for speed |
| `-O3` | more aggressive inlining, loop transformations and vectorization |
| `-Os` | optimize for size |
| `-march=native` | use every instruction your CPU has (AVX2, AVX-512...), so the binary may not run elsewhere |
| `-flto` | link-time optimization: inline and optimize **across** translation units |

## What `-O2` does

A tour of the main transformations, each shown as source and its effective result:

**Inlining** replaces a call with the function's body. It saves the call itself, but more importantly
it lets every other optimization see through the function boundary. Small functions, lambdas passed to
templates (`std::sort`'s comparator) and member functions defined in headers inline well; calls through
function pointers, `std::function` and virtual functions usually don't (unless the compiler can prove the
target).

**Constant propagation and folding** computes what it can at compile time:

```cpp
int area() { int w = 6, h = 7; return w * h; }   // becomes: return 42;
```

**Dead code elimination** removes computations whose results are never used, and branches that can't be
taken.

**Common subexpression elimination** computes `a * b` once if it appears twice with the same inputs.

**Loop-invariant code motion** hoists work that doesn't change between iterations out of the loop:

```cpp
for (int i = 0; i < n; ++i) out[i] = in[i] * std::sqrt(scale);   // sqrt computed once, before the loop
```

**Strength reduction** replaces expensive operations with cheaper ones: `x * 8` becomes `x << 3`, `x / 4`
on an unsigned becomes `x >> 2`, `x % 16` becomes `x & 15`, and `a[i * stride]` in a loop becomes a pointer
that is advanced by `stride` each iteration.

**Loop unrolling** does several iterations' worth of work per loop trip, reducing loop overhead and
exposing independent operations to the CPU.

**Vectorization** (GCC enables a cautious version at `-O2` since GCC 12, the full one at `-O3`) turns a loop
into SIMD instructions that process 4, 8 or 16 elements at once (below).

The famous example is a loop that disappears entirely: GCC and Clang turn
`int sum = 0; for (int i = 0; i < n; ++i) sum += i;` into the closed form `n * (n - 1) / 2` (computed
carefully to avoid overflow).

### Undefined behavior fuels the optimizer

The compiler assumes your program has no undefined behavior, and uses that as information:

```cpp
bool will_overflow(int x) { return x + 1 < x; }   // signed overflow is UB, so: return false;

int first(int* p) {
    int v = *p;              // p was dereferenced, so p can't be null...
    if (!p) return -1;       // ...and this check is deleted
    return v;
}

for (int i = 0; i <= n; ++i) ...   // with int i, the compiler may assume the loop terminates
                                   // (i can't wrap around), which helps it vectorize
```

This is why "it worked at `-O0`" means nothing for code with UB. Sanitizers (`-fsanitize=undefined`,
`-fsanitize=address`) catch most of it at run time.

## Reading Compiler Explorer output

On godbolt.org you paste a function, pick `x86-64 gcc` and `-O2`, and see the assembly. You don't need to
read every instruction to learn a lot. Look for:

- **`call`**: a call that was *not* inlined. In a hot loop, that's worth investigating.
- **Loops**: a label and a conditional jump back to it (`jne .L3`). No backward jump means the loop was
  removed or fully unrolled.
- **SIMD**: instructions on `xmm` (128-bit), `ymm` (256-bit) or `zmm` (512-bit) registers with **packed**
  forms: `paddd` (add packed 32-bit ints), `addps` (add packed single floats), `vfmadd...ps`. The scalar
  forms end in `ss`/`sd` (`addss`: add *scalar* single).
- **`cmov`** / `setcc`: branchless selects (previous lesson).
- **Memory operands** in the loop body (`[rdi+rax*4]`): values that couldn't stay in registers, often a
  sign of possible aliasing.

For example, `int sum(const int* a, int n) { int s = 0; for (int i = 0; i < n; ++i) s += a[i]; return s; }`
at `-O2` with a recent GCC shows a loop with `paddd xmm0, XMMWORD PTR [...]`: four ints added per
instruction, plus a scalar loop for the leftovers.

:::quiz
In a hot loop compiled with `-O2`, Compiler Explorer shows a `call std::function<int (int)>::operator()`
in every iteration. What does it tell you?

- [x] The callable wasn't inlined, so the compiler can't optimize across the call (and can't vectorize the loop).
- [ ] The loop was vectorized.
- [ ] The program has undefined behavior.
- [ ] Nothing: calls are free at `-O2`.

`std::function` erases the callable's type, so each call goes through an indirect call the optimizer
usually can't see through. A template parameter (`template <typename F> void run(F f)`) or a lambda passed
directly lets the compiler inline it.
:::

## SIMD

**SIMD** (single instruction, multiple data) instructions operate on short vectors: SSE registers hold
4 floats or 4 ints, AVX2 holds 8, AVX-512 holds 16. A loop that adds two arrays can run 4 to 16 times
fewer instructions. You rarely write SIMD by hand; the compiler's **auto-vectorizer** does it when it
can prove it's safe. It needs:

- a loop whose trip count is known when the loop starts (a `for` over an index, not a `while` that
  depends on data computed in the loop),
- contiguous (or simply strided) memory access,
- no dependency from one iteration to the next, other than recognized **reductions** (sum, min, max),
- no calls that can't be inlined, and no branches that can't be turned into selects,
- **no possible aliasing** that would change the result, and floating-point rules that allow it.

### Aliasing blocks vectorization

```cpp
void add_into(float* dst, const float* src, int n) {
    for (int i = 0; i < n; ++i) dst[i] += src[i];
}
```

What if `src == dst + 1`? Then iteration `i` writes the value that iteration `i + 1` reads, and doing four
iterations at once would read stale values. Because the pointers *might* overlap, the compiler either
gives up or emits a **run-time overlap check** with a vectorized and a scalar version of the loop. You can
promise there's no overlap with the (non-standard, but supported by GCC, Clang and MSVC) `__restrict`
qualifier:

```cpp
void add_into(float* __restrict dst, const float* __restrict src, int n);   // "these never overlap"
```

Breaking that promise is undefined behavior. Copying values into **local variables** also helps: the
compiler knows nobody else can modify a local whose address was never taken.

The **strict aliasing rule** works in your favor: the compiler assumes pointers to different types
(`int*` and `float*`) don't point to the same object, except for `char`, `unsigned char` and `std::byte`,
which may alias anything. That's also why reading a `float`'s bits through an `int*` is UB; use
`std::memcpy` or `std::bit_cast` (binary data module).

### Floating point blocks reductions

Integer addition is associative, so the compiler can sum an `int` array in 4 lanes and combine the lanes
at the end. Floating-point addition is **not** associative: `(a + b) + c` and `a + (b + c)` can round
differently. Vectorizing a float sum changes the order of additions and therefore the result, so GCC
won't do it unless you allow it with `-ffast-math` (or more narrowly `-fassociative-math`). The
difference is real:

```cpp run
#include <iomanip>
#include <iostream>

int main() {
    const float big = 1e8f, one = 1.0f;
    const float left = (big + one) - big;    // big + 1 rounds back to big: 0
    const float right = (big - big) + one;   // 1
    std::cout << left << ' ' << right << '\n';

    float forward = 0, backward = 0;
    for (int i = 1; i <= 1000000; ++i) forward += 1.0f / static_cast<float>(i);
    for (int i = 1000000; i >= 1; --i) backward += 1.0f / static_cast<float>(i);
    std::cout << std::setprecision(9) << forward << ' ' << backward << '\n';
}
```

```output
0 1
14.357358 14.3926516
```

Summing small numbers first (backward) is more accurate here; the true value is about 14.392727. Neither
order is "the" right answer to the compiler, which is why it keeps exactly the order you wrote.

> **Warning:** `-ffast-math` also lets the compiler assume there are no NaNs or infinities, and can break
> code that relies on exact IEEE behavior (for example, compensated summation, or `std::isnan` checks).
> Enable it per file, knowingly, or not at all.

### Multiple accumulators

Even without SIMD, a single accumulator creates a **dependency chain**: each addition must wait for the
previous one (a floating-point add has 3-4 cycles of latency, but the CPU can start 2 per cycle).
Splitting the sum into several independent accumulators lets the additions overlap, and it's exactly the
shape that maps onto SIMD lanes:

```cpp
float s0 = 0, s1 = 0, s2 = 0, s3 = 0;
std::size_t i = 0;
for (; i + 4 <= n; i += 4) {
    s0 += a[i]; s1 += a[i + 1]; s2 += a[i + 2]; s3 += a[i + 3];   // four independent chains
}
for (; i < n; ++i) s0 += a[i];   // leftovers
float sum = (s0 + s1) + (s2 + s3);
```

Because you changed the order explicitly, the compiler is allowed to vectorize it, and the result is
deterministic (just different in the last bits from the one-accumulator version).

### Writing SIMD explicitly

When the auto-vectorizer can't do it, there are intrinsics (`#include <immintrin.h>`: `_mm256_add_ps` and
hundreds more, tied to one instruction set), and portable SIMD types: GCC ships `std::experimental::simd`
in `<experimental/simd>`, and C++26 standardizes it as `std::simd`.

:::quiz
Why doesn't GCC at `-O3` (without `-ffast-math`) vectorize `float s = 0; for (int i = 0; i < n; ++i) s += a[i];`?

- [ ] Because `float` can't be stored in SIMD registers.
- [x] Because a vectorized sum adds the elements in a different order, which can change the rounded result.
- [ ] Because the loop might alias.
- [ ] It does vectorize it.

The language requires the additions to happen in the written order, and float addition isn't
associative. With an `int` sum (associative) GCC vectorizes the same loop. Rewriting it with explicit
multiple accumulators also makes it vectorizable.
:::

:::exercise Compile-time prime table {easy}
Build a table at **compile time**: a `constexpr` function that returns a `std::array<bool, 10001>` marking
the primes up to 10000 (a sieve of Eratosthenes runs fine in a `constexpr` function), stored in a
`constexpr` variable. Check it with `static_assert`s (for example that `2` and `9973` are prime and `1` and
`10000` aren't). Then build a second `constexpr` table with the number of primes `<= i` for every `i`.

At run time, the program only looks things up: no sieve runs when it starts.

**Input:** numbers `0 <= x <= 10000` until end of input.
**Output:** per number, `x prime` or `x composite` (0 and 1 count as `composite` here), followed by
`(k primes <= x)`.

```cpp starter
#include <array>
#include <iostream>

int main() {
    int x;
    while (std::cin >> x) {
    }
}
```

```cpp solution
#include <array>
#include <cstddef>
#include <iostream>

constexpr std::size_t N = 10001;

constexpr std::array<bool, N> make_sieve() {
    std::array<bool, N> prime{};
    for (std::size_t i = 2; i < N; ++i) prime[i] = true;
    for (std::size_t i = 2; i * i < N; ++i)
        if (prime[i])
            for (std::size_t j = i * i; j < N; j += i) prime[j] = false;
    return prime;
}

constexpr auto is_prime = make_sieve();
static_assert(is_prime[2] && is_prime[9973]);
static_assert(!is_prime[1] && !is_prime[10000]);

constexpr std::array<int, N> make_counts() {
    std::array<int, N> c{};
    int running = 0;
    for (std::size_t i = 0; i < N; ++i) c[i] = running += is_prime[i];
    return c;
}

constexpr auto prime_count = make_counts();
static_assert(prime_count[10000] == 1229);

int main() {
    int x;
    while (std::cin >> x) {
        const auto i = static_cast<std::size_t>(x);
        std::cout << x << (is_prime[i] ? " prime" : " composite") << " (" << prime_count[i] << " primes <= " << x
                  << ")\n";
    }
}
```

```hint
A `constexpr` function can use loops and local variables, and `std::array`'s `operator[]` is `constexpr`.
Initialize with `std::array<bool, N> prime{};` (all `false`) and fill it in.
```

```hint
If a `static_assert` on the table compiles, the table was definitely computed by the compiler.
```

```stdin
2
4
97
```

```expected
2 prime (1 primes <= 2)
4 composite (2 primes <= 4)
97 prime (25 primes <= 97)
```

```stdin
0
1
10000
```

```expected
0 composite (0 primes <= 0)
1 composite (0 primes <= 1)
10000 composite (1229 primes <= 10000)
```

```stdin
9973
9974
3
```

```expected hidden
9973 prime (1229 primes <= 9973)
9974 composite (1229 primes <= 9974)
3 prime (2 primes <= 3)
```

```checks
must constexpr :: Build the tables with constexpr.
must static_assert :: Verify the tables with static_assert.
```
:::

:::exercise Float sums in different orders {medium}
Sum the same `float` values in three orders and print all three, to see that float addition isn't
associative:

1. **sequential**: one accumulator, left to right;
2. **4 lanes**: element `i` goes into accumulator `i % 4` (processed left to right), and the result is
   `(s0 + s1) + (s2 + s3)`; this is what a 4-wide SIMD sum computes;
3. **pairwise**: `pairwise(range)` is the sequential sum if the range has at most 8 elements, otherwise
   `pairwise(first half) + pairwise(second half)` where the first half has `size / 2` elements.

All accumulation must be done in `float`. Also print the sum computed in `double` (sequential) as a
reference.

**Input:** `n` (`n >= 0`), then `n` decimal numbers.
**Output:** `sequential A`, `lanes B`, `pairwise C` with `std::setprecision(9)`, then `double D` with
`std::setprecision(12)`. (Default, not fixed, formatting.)

```cpp starter
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
}
```

```cpp solution
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <vector>

float sequential(const std::vector<float>& v, std::size_t lo, std::size_t hi) {
    float s = 0;
    for (std::size_t i = lo; i < hi; ++i) s += v[i];
    return s;
}

float lanes(const std::vector<float>& v) {
    float s[4] = {0, 0, 0, 0};
    for (std::size_t i = 0; i < v.size(); ++i) s[i % 4] += v[i];
    return (s[0] + s[1]) + (s[2] + s[3]);
}

float pairwise(const std::vector<float>& v, std::size_t lo, std::size_t hi) {
    if (hi - lo <= 8) return sequential(v, lo, hi);
    const std::size_t mid = lo + (hi - lo) / 2;
    return pairwise(v, lo, mid) + pairwise(v, mid, hi);
}

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<float> v(n);
    for (auto& x : v) std::cin >> x;
    double d = 0;
    for (float x : v) d += x;
    std::cout << std::setprecision(9) << "sequential " << sequential(v, 0, n) << "\nlanes " << lanes(v)
              << "\npairwise " << pairwise(v, 0, n) << '\n'
              << std::setprecision(12) << "double " << d << '\n';
}
```

```hint
Read the values into a `std::vector<float>` (so they're rounded to `float` once, on input), and keep every
accumulator a `float`.
```

```hint
For the double reference, add the **float** values (already rounded) into a `double`, so all four
results sum exactly the same numbers.
```

```stdin
4
1 2 3 4
```

```expected
sequential 10
lanes 10
pairwise 10
double 10
```

```stdin
5
100000000 1 1 1 -100000000
```

```expected
sequential 0
lanes 3
pairwise 0
double 3
```

```stdin
12
0.1 0.2 0.3 0.4 0.5 0.6 0.7 0.8 0.9 1.0 1.1 1000000
```

```expected hidden
sequential 1000006.62
lanes 1000006.62
pairwise 1000006.62
double 1000006.6
```

```stdin
16
100000000 1 1 1 1 1 1 1 -100000000 1 1 1 1 1 1 1
```

```expected hidden
sequential 7
lanes 13
pairwise 0
double 14
```

```stdin
0
```

```expected hidden
sequential 0
lanes 0
pairwise 0
double 0
```
:::

:::exercise Kahan summation {medium}
**Compensated (Kahan) summation** keeps a running correction term with the low-order bits that each
addition lost:

```cpp
float sum = 0, c = 0;         // c: the compensation
for (float x : values) {
    float y = x - c;          // subtract the error from last time
    float t = sum + y;        // big + small: low bits of y are lost...
    c = (t - sum) - y;        // ...recover them (algebraically 0!)
    sum = t;
}
```

Under `-ffast-math` the compiler may simplify `(t - sum) - y` to 0 and silently turn this into a naive
sum, which is a good reason to avoid that flag.

Implement it and compare with a naive `float` sum and a `double` reference, for a stream generated as
`n` copies of the value `x`, added to a starting value `start` (`start` comes first).

**Input:** `start x n` (`n >= 0`).
**Output:** `naive A`, `kahan B` (both `float`, `std::setprecision(9)`), then `double D`
(`std::setprecision(12)`).

```cpp starter
#include <iomanip>
#include <iostream>

int main() {
    float start, x;
    long long n;
    std::cin >> start >> x >> n;
}
```

```cpp solution
#include <iomanip>
#include <iostream>

int main() {
    float start, x;
    long long n;
    std::cin >> start >> x >> n;

    float naive = start;
    for (long long i = 0; i < n; ++i) naive += x;

    float sum = start, c = 0;
    for (long long i = 0; i < n; ++i) {
        const float y = x - c;
        const float t = sum + y;
        c = (t - sum) - y;
        sum = t;
    }

    double d = start;
    for (long long i = 0; i < n; ++i) d += x;

    std::cout << std::setprecision(9) << "naive " << naive << "\nkahan " << sum << '\n'
              << std::setprecision(12) << "double " << d << '\n';
}
```

```hint
Copy the four lines of the algorithm exactly; the order of operations **is** the algorithm.
```

```stdin
0 0.1 10
```

```expected
naive 1.00000012
kahan 1
double 1.0000000149
```

```stdin
16777216 1 4
```

```expected
naive 16777216
kahan 16777220
double 16777220
```

```stdin
1 0.0001 100000
```

```expected hidden
naive 11.0076151
kahan 11
double 10.9999997474
```

```stdin
5 3 0
```

```expected hidden
naive 5
kahan 5
double 5
```
:::
