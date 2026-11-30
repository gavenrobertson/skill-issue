---
title: Convolution and Polynomial Multiplication
summary: Convolution is everywhere, from filters to polynomial and big-number products; the convolution theorem turns it into pointwise multiplication of FFTs, and careful rounding makes the floating-point result exact for integers.
---

## Convolution

The **(linear) convolution** of sequences `a` (length `n`) and `b` (length `m`) is the sequence of length
`n + m - 1`

```
c[k] = sum over i + j = k of a[i] * b[j]
```

It shows up under many names:

- **Polynomial multiplication.** If `a` and `b` are coefficient lists, `c` is the coefficient list of the
  product: `(1 + 2x + 3x^2)(4 + 5x) = 4 + 13x + 22x^2 + 15x^3`, and `[1, 2, 3] * [4, 5] = [4, 13, 22, 15]`.
- **Filtering.** A moving average of width 3 is a convolution with `[1/3, 1/3, 1/3]`.
- **Probability.** The distribution of a sum of two independent dice is the convolution of their distributions.
- **Big-number multiplication.** Digits are polynomial coefficients evaluated at `x = 10`.

The direct sum costs `O(nm)`. For two sequences of a million elements, that's `10^12`.

## The convolution theorem

The DFT turns **circular** convolution into pointwise multiplication. For sequences of the same length `N`,
with indices taken modulo `N`:

```
DFT(a ⊛ b) = DFT(a) · DFT(b)        (⊛ = circular convolution, · = element by element)
```

Circular convolution wraps around: terms with `i + j >= N` land at `i + j - N`. To compute the **linear**
convolution instead, **zero-pad** both sequences to a length `N >= n + m - 1`: then no term is long enough to
wrap. With `N` a power of two:

```
A = FFT(a padded to N)
B = FFT(b padded to N)
c = IFFT(A · B), keep the first n + m - 1 entries
```

Three FFTs of size `N < 2(n + m)`: **`O((n + m) log(n + m))`**.

```cpp run
#include <cmath>
#include <complex>
#include <cstddef>
#include <iostream>
#include <numbers>
#include <utility>
#include <vector>

using cd = std::complex<double>;

void fft(std::vector<cd>& a, bool inverse) {
    const std::size_t n = a.size();
    for (std::size_t i = 1, j = 0; i < n; ++i) {
        std::size_t bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) std::swap(a[i], a[j]);
    }
    std::vector<cd> roots;
    for (std::size_t len = 2; len <= n; len <<= 1) {
        const double angle = (inverse ? 2 : -2) * std::numbers::pi / static_cast<double>(len);
        roots.resize(len / 2);
        for (std::size_t k = 0; k < len / 2; ++k) roots[k] = std::polar(1.0, angle * static_cast<double>(k));
        for (std::size_t start = 0; start < n; start += len)
            for (std::size_t k = 0; k < len / 2; ++k) {
                const cd u = a[start + k], t = roots[k] * a[start + k + len / 2];
                a[start + k] = u + t;
                a[start + k + len / 2] = u - t;
            }
    }
    if (inverse)
        for (cd& v : a) v /= static_cast<double>(n);
}

std::vector<long long> multiply(const std::vector<long long>& a, const std::vector<long long>& b) {
    if (a.empty() || b.empty()) return {};
    const std::size_t result_size = a.size() + b.size() - 1;
    std::size_t n = 1;
    while (n < result_size) n <<= 1;
    std::vector<cd> fa(a.begin(), a.end()), fb(b.begin(), b.end());
    fa.resize(n);
    fb.resize(n);
    fft(fa, false);
    fft(fb, false);
    for (std::size_t i = 0; i < n; ++i) fa[i] *= fb[i];
    fft(fa, true);
    std::vector<long long> c(result_size);
    for (std::size_t i = 0; i < result_size; ++i) c[i] = std::llround(fa[i].real());   // exact for integers
    return c;
}

int main() {
    for (long long v : multiply({1, 2, 3}, {4, 5})) std::cout << v << ' ';
    std::cout << '\n';
    for (long long v : multiply({1, 1}, {1, 1, 1, 1, 1, 1})) std::cout << v << ' ';
    std::cout << '\n';
}
```

```output
4 13 22 15
1 2 2 2 2 2 1
```

## Exact integer results by rounding

For integer inputs the true result is an integer, and the FFT computes it with a small floating-point error.
If that error is below `0.5`, `std::llround` recovers the **exact** answer. How large can the inputs be? A
rough bound for the error is

```
error ≈ max|a| * max|b| * N * log2(N) * 1e-16       (with a safety factor in practice)
```

Results up to about `10^14` to `10^15` are safe with `double`. Some rules:

- Keep values small: for big numbers, use base `10` or `100` digits, not `10^9`.
- Beyond that, split each value into high and low halves (three or four products instead of one), or switch
  to a **number-theoretic transform** (NTT): the same algorithm over integers modulo a prime like
  `998244353`, which is exact by construction.
- Compute the roots of unity directly (`std::polar` per root, as here), not by repeated multiplication.

## Big-integer multiplication

To multiply two huge decimal numbers, write each as a coefficient list with the **least significant digit
first** (`"1234"` → `[4, 3, 2, 1]`), convolve, then propagate **carries**:

```
carry = 0
for each k: v = c[k] + carry;  digit[k] = v % 10;  carry = v / 10
then keep emitting carry % 10 while carry > 0, strip leading zeros, print most significant first
```

That's `O(n log n)` instead of the school method's `O(n^2)`. With `n = 10^6` digits it's the difference
between a fraction of a second and hours. (The challenge problems use it.)

:::quiz
You want the linear convolution of sequences of lengths 300 and 500 with a radix-2 FFT. What's the smallest
transform size that works?

- [ ] 512
- [x] 1024
- [ ] 800
- [ ] 2048

The result has `300 + 500 - 1 = 799` entries, so you need `N >= 799`; the next power of two is 1024. With
`N = 512` the terms would wrap around (circular convolution).
:::

:::quiz
What goes wrong if you multiply the FFTs of `a` and `b` **without** zero-padding them first (both have length 8)?

- [ ] Nothing, the result is the same.
- [x] You get the circular convolution: coefficients of `x^8` and above wrap around and are added to the low coefficients.
- [ ] The program crashes.
- [ ] The result is the convolution with every coefficient doubled.

The DFT of length `N` treats sequences as periodic with period `N`, so index `i + j` is taken modulo `N`.
:::

:::exercise Direct convolution {easy}
Compute the linear convolution of two integer sequences with the direct `O(nm)` formula.

**Input:** `n m` (`1 <= n, m <= 1000`), then the `n` values of `a`, then the `m` values of `b` (`|value| <= 10^6`).
**Output:** the `n + m - 1` values of `a * b`, separated by spaces.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    std::size_t n, m;
    std::cin >> n >> m;
}
```

```cpp solution
#include <cstddef>
#include <iostream>
#include <vector>

int main() {
    std::size_t n, m;
    std::cin >> n >> m;
    std::vector<long long> a(n), b(m), c(n + m - 1, 0);
    for (auto& v : a) std::cin >> v;
    for (auto& v : b) std::cin >> v;
    for (std::size_t i = 0; i < n; ++i)
        for (std::size_t j = 0; j < m; ++j) c[i + j] += a[i] * b[j];
    for (std::size_t k = 0; k < c.size(); ++k) std::cout << (k ? " " : "") << c[k];
    std::cout << '\n';
}
```

```hint
Every pair `(i, j)` contributes `a[i] * b[j]` to `c[i + j]`. Use `long long`: products reach `10^12`.
```

```stdin
3 2
1 2 3
4 5
```

```expected
4 13 22 15
```

```stdin
1 1
-7
6
```

```expected
-42
```

```stdin
4 3
1000000 0 -1000000 1
1000000 1000000 1000000
```

```expected hidden
1000000000000 1000000000000 0 -999999000000 -999999000000 1000000
```
:::

:::exercise Polynomial multiplication with the FFT {medium}
Multiply two integer polynomials with FFT-based convolution: zero-pad to a power of two, transform, multiply
pointwise, inverse transform, and **round** each coefficient to the nearest integer.

**Input:** `n m` (the numbers of coefficients, `1 <= n, m <= 10^5`), then the `n` coefficients of `p` and the
`m` coefficients of `q`, lowest degree first, each in `[-1000, 1000]`.
**Output:** the `n + m - 1` coefficients of `p * q`, lowest degree first, separated by spaces.

```cpp starter
#include <complex>
#include <iostream>
#include <numbers>
#include <vector>

using cd = std::complex<double>;

int main() {
    std::size_t n, m;
    std::cin >> n >> m;
}
```

```cpp solution
#include <cmath>
#include <complex>
#include <cstddef>
#include <iostream>
#include <numbers>
#include <utility>
#include <vector>

using cd = std::complex<double>;

void fft(std::vector<cd>& a, bool inverse) {
    const std::size_t n = a.size();
    for (std::size_t i = 1, j = 0; i < n; ++i) {
        std::size_t bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) std::swap(a[i], a[j]);
    }
    std::vector<cd> roots;
    for (std::size_t len = 2; len <= n; len <<= 1) {
        const double angle = (inverse ? 2 : -2) * std::numbers::pi / static_cast<double>(len);
        roots.resize(len / 2);
        for (std::size_t k = 0; k < len / 2; ++k) roots[k] = std::polar(1.0, angle * static_cast<double>(k));
        for (std::size_t start = 0; start < n; start += len)
            for (std::size_t k = 0; k < len / 2; ++k) {
                const cd u = a[start + k], t = roots[k] * a[start + k + len / 2];
                a[start + k] = u + t;
                a[start + k + len / 2] = u - t;
            }
    }
    if (inverse)
        for (cd& v : a) v /= static_cast<double>(n);
}

int main() {
    std::size_t n, m;
    std::cin >> n >> m;
    const std::size_t result_size = n + m - 1;
    std::size_t size = 1;
    while (size < result_size) size <<= 1;
    std::vector<cd> fa(size), fb(size);
    for (std::size_t i = 0; i < n; ++i) {
        double v;
        std::cin >> v;
        fa[i] = v;
    }
    for (std::size_t i = 0; i < m; ++i) {
        double v;
        std::cin >> v;
        fb[i] = v;
    }
    fft(fa, false);
    fft(fb, false);
    for (std::size_t i = 0; i < size; ++i) fa[i] *= fb[i];
    fft(fa, true);
    for (std::size_t i = 0; i < result_size; ++i) std::cout << (i ? " " : "") << std::llround(fa[i].real());
    std::cout << '\n';
}
```

```hint
The transform size is the smallest power of two that is at least `n + m - 1`. Both inputs are zero-padded
to that size.
```

```hint
`std::llround` rounds to the nearest integer and returns a `long long`. Truncating with a cast instead
turns `5.9999999999` into `5`.
```

```stdin
3 2
1 2 3
4 5
```

```expected
4 13 22 15
```

```stdin
1 1
-1000
1000
```

```expected
-1000000
```

```stdin
5 4
1 -1 1 -1 1
1 1 1 1
```

```expected hidden
1 0 1 0 0 1 0 1
```

```stdin
6 6
1000 1000 1000 1000 1000 1000
1000 -1000 1000 -1000 1000 -1000
```

```expected hidden
1000000 0 1000000 0 1000000 0 -1000000 0 -1000000 0 -1000000
```

```checks
must complex :: Multiply with an FFT over std::complex<double>.
must llround|lround|round :: Round the inverse transform to integers.
```
:::

:::exercise Counting pair sums {medium}
Two bags of numbers are generated with the course PRNG (seed `S`): first `A_i = bounded(V + 1)` for
`i = 0 .. n-1`, then `B_j = bounded(V + 1)` for `j = 0 .. m-1`, all from one generator. For each query `s`,
count the pairs `(i, j)` with `A_i + B_j = s`.

With `n, m` up to `2 * 10^5` the brute force needs `4 * 10^10` operations. Instead, build the histograms
`ha[v]` and `hb[v]` (how often each value occurs) and convolve them with the FFT: `(ha * hb)[s]` is exactly
the number of pairs with sum `s`.

**Input:** `S n m V q` (`1 <= n, m <= 2 * 10^5`, `0 <= V <= 50000`), then `q` sums `0 <= s <= 2V`.
**Output:** for each query, one line `s: count`.

```cpp starter
#include <bit>
#include <complex>
#include <cstdint>
#include <iostream>
#include <numbers>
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
    std::uint64_t bounded(std::uint64_t n) {
        return static_cast<std::uint64_t>((static_cast<unsigned __int128>(next()) * n) >> 64);
    }

private:
    std::uint64_t s_[4];
};

int main() {
}
```

```cpp solution
#include <bit>
#include <cmath>
#include <complex>
#include <cstddef>
#include <cstdint>
#include <iostream>
#include <numbers>
#include <utility>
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
    std::uint64_t bounded(std::uint64_t n) {
        return static_cast<std::uint64_t>((static_cast<unsigned __int128>(next()) * n) >> 64);
    }

private:
    std::uint64_t s_[4];
};

using cd = std::complex<double>;

void fft(std::vector<cd>& a, bool inverse) {
    const std::size_t n = a.size();
    for (std::size_t i = 1, j = 0; i < n; ++i) {
        std::size_t bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) std::swap(a[i], a[j]);
    }
    std::vector<cd> roots;
    for (std::size_t len = 2; len <= n; len <<= 1) {
        const double angle = (inverse ? 2 : -2) * std::numbers::pi / static_cast<double>(len);
        roots.resize(len / 2);
        for (std::size_t k = 0; k < len / 2; ++k) roots[k] = std::polar(1.0, angle * static_cast<double>(k));
        for (std::size_t start = 0; start < n; start += len)
            for (std::size_t k = 0; k < len / 2; ++k) {
                const cd u = a[start + k], t = roots[k] * a[start + k + len / 2];
                a[start + k] = u + t;
                a[start + k + len / 2] = u - t;
            }
    }
    if (inverse)
        for (cd& v : a) v /= static_cast<double>(n);
}

int main() {
    std::uint64_t seed, n, m, v;
    int q;
    std::cin >> seed >> n >> m >> v >> q;
    Rng rng(seed);
    std::size_t size = 1;
    while (size < 2 * v + 1) size <<= 1;
    std::vector<cd> ha(size), hb(size);
    for (std::uint64_t i = 0; i < n; ++i) ha[rng.bounded(v + 1)] += 1.0;
    for (std::uint64_t j = 0; j < m; ++j) hb[rng.bounded(v + 1)] += 1.0;
    fft(ha, false);
    fft(hb, false);
    for (std::size_t i = 0; i < size; ++i) ha[i] *= hb[i];
    fft(ha, true);
    for (int i = 0; i < q; ++i) {
        std::size_t s;
        std::cin >> s;
        std::cout << s << ": " << std::llround(ha[s].real()) << '\n';
    }
}
```

```hint
Sums range over `0 .. 2V`, so the transform needs at least `2V + 1` entries (rounded up to a power of two).
```

```hint
Draw all of `A` before any of `B`. The histograms can be built directly in the complex arrays.
```

```stdin
1 5 5 3 7
0 1 2 3 4 5 6
```

```expected
0: 0
1: 2
2: 9
3: 5
4: 5
5: 4
6: 0
```

```stdin
7 1 1 0 1
0
```

```expected
0: 1
```

```stdin
2024 200000 200000 50000 5
0 1 50000 77777 100000
```

```expected hidden
0: 24
1: 24
50000: 800654
77777: 354305
100000: 18
```
:::
