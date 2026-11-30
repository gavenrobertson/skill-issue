---
title: The Fast Fourier Transform
summary: Split the DFT into even and odd halves to get the Cooley-Tukey FFT in O(N log N), first recursively, then iteratively in place with a bit-reversal permutation, plus the inverse FFT and what to do when N isn't a power of two.
---

## Divide and conquer

Take the DFT of length `N` (a power of two) and split the sum into even and odd indices:

```
X[k] = sum_m x[2m] w^(2mk) + w^k sum_m x[2m+1] w^(2mk),        w = e^(-2 pi i / N)
```

`w^2 = e^(-2 pi i / (N/2))`, so both sums are DFTs of length `N/2`: `E` of the even samples and `O` of the
odd samples. Since they're periodic with period `N/2`, and `w^(k + N/2) = -w^k`:

```
X[k]       = E[k] + w^k O[k]
X[k + N/2] = E[k] - w^k O[k]          for k = 0 .. N/2 - 1
```

This pair of formulas is the **butterfly**. One level of splitting costs `O(N)`; there are `log2 N` levels,
so the whole transform is **`O(N log N)`**. For `N = 2^20` that's about `2 * 10^7` operations instead of
`10^12`. This is the radix-2 **Cooley-Tukey** algorithm (1965, though Gauss used the idea around 1805), and it
ranks among the most important algorithms ever written.

## Recursive FFT

The formulas translate directly:

```cpp
using cd = std::complex<double>;

void fft_recursive(std::vector<cd>& a) {
    const std::size_t n = a.size();
    if (n == 1) return;
    std::vector<cd> even(n / 2), odd(n / 2);
    for (std::size_t i = 0; i < n / 2; ++i) {
        even[i] = a[2 * i];
        odd[i] = a[2 * i + 1];
    }
    fft_recursive(even);
    fft_recursive(odd);
    for (std::size_t k = 0; k < n / 2; ++k) {
        const cd t = std::polar(1.0, -2 * std::numbers::pi * static_cast<double>(k) / static_cast<double>(n)) * odd[k];
        a[k] = even[k] + t;
        a[k + n / 2] = even[k] - t;
    }
}
```

It's correct and easy to verify, but it allocates two vectors at every level of recursion and calls
`std::polar` (a sine and a cosine) inside the loop. Production FFTs work in place.

## Iterative, in-place FFT

Follow the recursion down to the leaves: the element that ends up at position `i` in the deepest level is
`x[rev(i)]`, where `rev(i)` **reverses the bits** of `i` (using `log2 N` bits). For `N = 8`:

```
index   0   1   2   3   4   5   6   7
binary 000 001 010 011 100 101 110 111
rev    000 100 010 110 001 101 011 111   ->  0 4 2 6 1 5 3 7
```

So the iterative algorithm is:

1. permute the array into bit-reversed order (swap `a[i]` and `a[rev(i)]` when `i < rev(i)`),
2. for `len = 2, 4, 8, ..., N`: combine adjacent blocks of `len / 2` into blocks of `len` with butterflies.

```cpp run
#include <cmath>
#include <complex>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <numbers>
#include <utility>
#include <vector>

using cd = std::complex<double>;

// In-place radix-2 FFT. a.size() must be a power of two. inverse = true computes the unscaled inverse.
void fft(std::vector<cd>& a, bool inverse) {
    const std::size_t n = a.size();
    for (std::size_t i = 1, j = 0; i < n; ++i) {        // bit-reversal permutation
        std::size_t bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;             // j = rev(i), maintained incrementally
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
                const cd u = a[start + k];
                const cd t = roots[k] * a[start + k + len / 2];
                a[start + k] = u + t;                      // the butterfly
                a[start + k + len / 2] = u - t;
            }
    }
}

int main() {
    std::vector<cd> a{1, 2, 3, 4, 0, 0, 0, 0};
    fft(a, false);
    std::cout << std::fixed << std::setprecision(3);
    for (const cd& v : a) std::cout << '(' << v.real() << ", " << (std::fabs(v.imag()) < 5e-4 ? 0.0 : v.imag()) << ") ";
    std::cout << '\n';
    fft(a, true);
    for (cd& v : a) v /= 8.0;                            // scale the inverse by 1/N
    for (const cd& v : a) std::cout << (std::fabs(v.real()) < 5e-4 ? 0.0 : v.real()) << ' ';
    std::cout << '\n';
}
```

```output
(10.000, 0.000) (-0.414, -7.243) (-2.000, 2.000) (2.414, -1.243) (-2.000, 0.000) (2.414, 1.243) (-2.000, -2.000) (-0.414, 7.243)
1.000 2.000 3.000 4.000 0.000 0.000 0.000 0.000
```

Details that matter:

- **The bit-reversal loop** keeps `j = rev(i)` up to date with a "reversed increment": adding 1 to a
  reversed number flips the trailing ones from the top. It's `O(N)` overall.
- **Twiddle factors.** The roots for each stage are computed directly with `std::polar` (`N` trigonometric
  calls in total). A popular shortcut multiplies `w` by `w_len` repeatedly inside the loop, which saves the
  trig calls but accumulates rounding error proportional to `len`. For exact-integer applications (next
  lesson) the direct roots are safer.
- **The inverse FFT** is the same algorithm with the opposite sign of the angle, followed by division by
  `N`. Equivalently, `ifft(X) = conj(fft(conj(X))) / N`, so one forward routine is enough.
- **Accuracy.** The FFT isn't just faster, it's also more accurate than the direct DFT: its rounding error
  grows like `O(log N)` instead of `O(N)`.

## When `N` isn't a power of two

Radix-2 needs `N = 2^m`. Options for other lengths:

- **Zero-padding** to the next power of two is right for convolution (next lesson) but **changes the
  spectrum**: you get `X` sampled at `N'` frequencies of the padded signal, a smooth interpolation, not the
  original `N` bins.
- **Mixed-radix** FFTs factor `N` into small primes (2, 3, 5, 7) and are almost as fast. That's what
  FFTW, pocketfft (used by NumPy) and cuFFT do.
- **Bluestein's algorithm** expresses a DFT of any length as a convolution, computed with power-of-two FFTs:
  `O(N log N)` even for prime `N`.

In real projects, use **FFTW** (C, the reference), **pocketfft** or **KFR**/**Intel MKL**: they're carefully
tuned with SIMD and cache-aware ordering, and typically several times faster than a textbook implementation.

:::quiz
How many complex multiplications does a radix-2 FFT of `N = 1024` points need, compared with about
`N^2 ≈ 10^6` for the direct DFT?

- [ ] about `1024`
- [x] about `5000` (`N/2` butterflies per stage, `log2 N = 10` stages)
- [ ] about `10^5`
- [ ] about `5 * 10^5`

Each of the `10` stages does `512` butterflies with one multiplication each: `5120` multiplications. That's
a factor of 200 fewer than the direct DFT, and the gap grows with `N`.
:::

:::quiz
After the bit-reversal permutation of an array of length 16, which original index is at position 3?

- [ ] 3
- [ ] 6
- [x] 12
- [ ] 9

`3` is `0011` in 4 bits; reversed it's `1100 = 12`.
:::

:::exercise Bit-reversal permutation {easy}
Print the bit-reversal permutation for `N = 2^m`: position `i` holds `rev(i)`, the number whose `m`-bit
binary representation is that of `i` reversed.

**Input:** `m` (`0 <= m <= 16`).
**Output:** the `2^m` values `rev(0) .. rev(2^m - 1)` on one line, separated by spaces.

```cpp starter
#include <iostream>

int main() {
    int m;
    std::cin >> m;
}
```

```cpp solution
#include <cstddef>
#include <iostream>

int main() {
    int m;
    std::cin >> m;
    const std::size_t n = std::size_t{1} << m;
    for (std::size_t i = 0; i < n; ++i) {
        std::size_t r = 0;
        for (int b = 0; b < m; ++b)
            if (i >> b & 1) r |= std::size_t{1} << (m - 1 - b);
        std::cout << (i ? " " : "") << r;
    }
    std::cout << '\n';
}
```

```hint
Bit `b` of `i` becomes bit `m - 1 - b` of `rev(i)`.
```

```stdin
3
```

```expected
0 4 2 6 1 5 3 7
```

```stdin
0
```

```expected
0
```

```stdin
4
```

```expected hidden
0 8 4 12 2 10 6 14 1 9 5 13 3 11 7 15
```
:::

:::exercise Recursive FFT {medium}
Implement the **recursive** radix-2 FFT (split into even and odd samples, transform both halves, combine with
butterflies) and print the magnitude spectrum of a real signal.

**Input:** `N` (a power of two, `1 <= N <= 65536`), then `N` samples.
**Output:** `|X[k]|` for `k = 0 .. N-1`, one per line, with 4 digits after the decimal point.

```cpp starter
#include <complex>
#include <iomanip>
#include <iostream>
#include <numbers>
#include <vector>

using cd = std::complex<double>;

void fft_recursive(std::vector<cd>& a) {
    // base case n == 1; otherwise split, recurse, combine
}

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<cd> a(n);
    for (auto& v : a) {
        double x;
        std::cin >> x;
        v = x;
    }
    fft_recursive(a);
    std::cout << std::fixed << std::setprecision(4);
    for (const auto& v : a) std::cout << std::abs(v) << '\n';
}
```

```cpp solution
#include <complex>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <numbers>
#include <vector>

using cd = std::complex<double>;

void fft_recursive(std::vector<cd>& a) {
    const std::size_t n = a.size();
    if (n == 1) return;
    std::vector<cd> even(n / 2), odd(n / 2);
    for (std::size_t i = 0; i < n / 2; ++i) {
        even[i] = a[2 * i];
        odd[i] = a[2 * i + 1];
    }
    fft_recursive(even);
    fft_recursive(odd);
    for (std::size_t k = 0; k < n / 2; ++k) {
        const cd t = std::polar(1.0, -2 * std::numbers::pi * static_cast<double>(k) / static_cast<double>(n)) * odd[k];
        a[k] = even[k] + t;
        a[k + n / 2] = even[k] - t;
    }
}

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<cd> a(n);
    for (auto& v : a) {
        double x;
        std::cin >> x;
        v = x;
    }
    fft_recursive(a);
    std::cout << std::fixed << std::setprecision(4);
    for (const auto& v : a) std::cout << std::abs(v) << '\n';
}
```

```hint
The butterfly for `k < N/2`: `t = w^k * O[k]`, `X[k] = E[k] + t`, `X[k + N/2] = E[k] - t`, with
`w^k = std::polar(1.0, -2 pi k / N)`.
```

```stdin
8
0 1 0 -1 0 1 0 -1
```

```expected
0.0000
0.0000
4.0000
0.0000
0.0000
0.0000
4.0000
0.0000
```

```stdin
1
7
```

```expected
7.0000
```

```stdin
16
1 2 3 4 5 6 7 8 8 7 6 5 4 3 2 1
```

```expected hidden
72.0000
25.7693
0.0000
2.6938
0.0000
0.8036
0.0000
0.2028
0.0000
0.2028
0.0000
0.8036
0.0000
2.6938
0.0000
25.7693
```

```checks
must fft_recursive\s*\([\s\S]*?fft_recursive\s*\([\s\S]*?fft_recursive\s*\( :: Make fft_recursive call itself on the two halves.
```
:::

:::exercise Low-pass filter with the FFT {medium}
Remove high frequencies from a real signal: compute its FFT with an **iterative** in-place radix-2 FFT, set
every bin with frequency index above `K` to zero (keep bins `k <= K` and their mirror images `k >= N - K`),
apply the inverse FFT (divide by `N`), and print the real parts.

**Input:** `N K` (`N` a power of two, `1 <= N <= 2^16`, `0 <= K < N/2`, or `K = 0` when `N = 1`), then `N` samples.
**Output:** the `N` filtered samples, one per line, 4 digits after the decimal point; print `0.0000` for any
value whose absolute value is below `0.00005`.

```cpp starter
#include <complex>
#include <iomanip>
#include <iostream>
#include <numbers>
#include <vector>

using cd = std::complex<double>;

int main() {
    std::size_t n, k;
    std::cin >> n >> k;
}
```

```cpp solution
#include <cmath>
#include <complex>
#include <cstddef>
#include <iomanip>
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
                const cd u = a[start + k];
                const cd t = roots[k] * a[start + k + len / 2];
                a[start + k] = u + t;
                a[start + k + len / 2] = u - t;
            }
    }
    if (inverse)
        for (cd& v : a) v /= static_cast<double>(n);
}

int main() {
    std::size_t n, k;
    std::cin >> n >> k;
    std::vector<cd> a(n);
    for (auto& v : a) {
        double x;
        std::cin >> x;
        v = x;
    }
    fft(a, false);
    for (std::size_t b = k + 1; b + k < n; ++b) a[b] = 0;   // zero bins k+1 .. n-k-1
    fft(a, true);
    std::cout << std::fixed << std::setprecision(4);
    for (const cd& v : a) std::cout << (std::fabs(v.real()) < 0.00005 ? 0.0 : v.real()) << '\n';
}
```

```hint
The bins to clear are `K+1 .. N-K-1`. Keeping each `k` together with its mirror `N - k` keeps the spectrum
conjugate-symmetric, so the filtered signal stays real (up to rounding).
```

```hint
`K = 0` keeps only the DC bin: every output equals the mean of the input.
```

```stdin
8 1
0 1 0 -1 0 1 0 -1
```

```expected
0.0000
0.0000
0.0000
0.0000
0.0000
0.0000
0.0000
0.0000
```

```stdin
8 2
3 1 4 1 5 9 2 6
```

```expected
3.3447
2.6250
1.5769
2.5821
5.4053
6.6250
5.1731
3.6679
```

```stdin
4 0
1 2 3 6
```

```expected hidden
3.0000
3.0000
3.0000
3.0000
```

```stdin
16 3
0 3 1 4 1 5 9 2 6 5 3 5 8 9 7 9
```

```expected hidden
3.1976
1.5390
1.4125
2.3177
3.5833
4.8011
5.6554
5.7528
4.9703
3.9344
3.7983
5.2163
7.4988
8.9755
8.3838
5.9632
```
:::
