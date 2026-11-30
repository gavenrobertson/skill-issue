---
title: The Discrete Fourier Transform
summary: Decompose N samples into N complex sinusoids with the DFT, read frequency, amplitude and phase off the result, and see why the direct O(N^2) algorithm is exact but too slow for big signals.
---

## The definition

The **discrete Fourier transform** turns `N` samples `x[0..N-1]` into `N` complex numbers `X[0..N-1]`:

```
X[k] = sum_{n=0}^{N-1} x[n] * e^(-2 pi i k n / N),        k = 0 .. N-1
```

and the **inverse** DFT brings them back exactly:

```
x[n] = (1/N) * sum_{k=0}^{N-1} X[k] * e^(+2 pi i k n / N)
```

`e^(i theta) = cos(theta) + i sin(theta)` is a point on the unit circle, so `X[k]` is the **correlation** of
the signal with a complex sinusoid that completes `k` cycles in `N` samples. If the signal contains that
frequency, the products line up and add; otherwise they average out.

- **Bin `k` means frequency `k * fs / N` Hz.** The bins are spaced `fs / N` apart: a longer recording
  gives a finer frequency resolution.
- `|X[k]|` is the **magnitude** (how much of that frequency), `arg X[k]` the **phase**.
- `X[0] = sum x[n]` is `N` times the mean: the **DC** component.
- For **real** signals, `X[N - k] = conj(X[k])`: the upper half mirrors the lower half (those bins are the
  negative frequencies, or equivalently the aliases above `fs / 2`). Only bins `0 .. N/2` carry information.
- A real sinusoid `A cos(2 pi k0 n / N + phi)` with an integer number of cycles `k0` (`0 < k0 < N/2`) gives
  `|X[k0]| = |X[N - k0]| = A N / 2` and zero elsewhere. So the **amplitude** read from bin `k` is
  `2 |X[k]| / N` (and `|X[0]| / N` for DC, `|X[N/2]| / N` for the Nyquist bin).
- **Parseval's theorem:** `sum |x[n]|^2 = (1/N) sum |X[k]|^2`. Energy is the same in both domains.

## In C++: `std::complex`

`<complex>` provides `std::complex<double>` with arithmetic, `std::abs` (magnitude), `std::arg` (phase),
`std::conj`, `std::exp`, and `std::polar(r, theta)` for `r e^(i theta)`.

```cpp run
#include <cmath>
#include <complex>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <numbers>
#include <vector>

using cd = std::complex<double>;

std::vector<cd> dft(const std::vector<cd>& x, bool inverse = false) {
    const std::size_t n = x.size();
    const double sign = inverse ? 1.0 : -1.0;
    std::vector<cd> out(n);
    for (std::size_t k = 0; k < n; ++k) {
        cd sum = 0;
        for (std::size_t j = 0; j < n; ++j) {
            const std::size_t phase = (k * j) % n;     // reduce first: keeps the angle small and accurate
            sum += x[j] * std::polar(1.0, sign * 2 * std::numbers::pi * static_cast<double>(phase) / static_cast<double>(n));
        }
        out[k] = inverse ? sum / static_cast<double>(n) : sum;
    }
    return out;
}

int main() {
    const std::size_t n = 8;
    std::vector<cd> x(n);
    for (std::size_t i = 0; i < n; ++i)              // DC 0.5 + 3 cos(2 pi * 2i / 8)
        x[i] = 0.5 + 3 * std::cos(2 * std::numbers::pi * 2 * static_cast<double>(i) / n);
    const auto spectrum = dft(x);
    std::cout << std::fixed << std::setprecision(3);
    for (std::size_t k = 0; k < n; ++k) std::cout << "k=" << k << "  |X| = " << std::abs(spectrum[k]) << '\n';
    const auto back = dft(spectrum, true);
    double err = 0;
    for (std::size_t i = 0; i < n; ++i) err = std::max(err, std::abs(back[i] - x[i]));
    std::cout << "round trip error below 1e-12: " << (err < 1e-12 ? "yes" : "no") << '\n';
}
```

```output
k=0  |X| = 4.000
k=1  |X| = 0.000
k=2  |X| = 12.000
k=3  |X| = 0.000
k=4  |X| = 0.000
k=5  |X| = 0.000
k=6  |X| = 12.000
k=7  |X| = 0.000
round trip error below 1e-12: yes
```

Bin 0 holds `N * 0.5 = 4`; bins 2 and `8 - 2 = 6` each hold `3 * 8 / 2 = 12`.

> **Tip:** Computing the angle as `2 pi * ((k * j) % N) / N` instead of `2 pi * k * j / N` matters for large
> `N`: `k * j` can be up to `N^2`, and the trigonometric functions lose accuracy for large arguments. Better
> still, precompute the `N` roots of unity `e^(-2 pi i m / N)` once and index them with `(k * j) % N`.

## Leakage: when the frequency isn't on a bin

The clean picture above needs an **integer number of cycles** in the window. A 2.5-cycle cosine doesn't
match any bin: its energy **leaks** into all bins, strongest near 2 and 3 and decaying slowly away from
them. Real signals are almost never periodic in the window, so leakage is the normal case. Windowing (the
last lesson of this module) reduces it.

## The cost

Each of the `N` outputs is a sum over `N` inputs: `O(N^2)` complex multiply-adds. That's fine for a few
thousand samples, but one second of CD audio (`N = 44100`) needs about `2 * 10^9` operations, and a
million-point transform `10^12`. The **FFT** in the next lesson computes exactly the same `X[k]` in
`O(N log N)`.

:::quiz
A signal is sampled at `fs = 1000` Hz and you take a DFT of `N = 250` samples. Which frequency does bin
`k = 30` correspond to, and how far apart are the bins?

- [ ] 30 Hz, 1 Hz apart
- [x] 120 Hz, 4 Hz apart
- [ ] 7.5 Hz, 0.25 Hz apart
- [ ] 120 Hz, 2 Hz apart

Bin `k` is `k * fs / N = 30 * 1000 / 250 = 120` Hz, and the spacing is `fs / N = 4` Hz. To resolve two tones
1 Hz apart you'd need at least `N = 1000` samples (one second of data).
:::

:::quiz
For a **real** input signal of length 16, `X[3] = 2 - 5i`. What is `X[13]`?

- [ ] `2 - 5i`
- [x] `2 + 5i`
- [ ] `-2 + 5i`
- [ ] It can't be determined.

For real signals `X[N - k] = conj(X[k])`, and `16 - 3 = 13`.
:::

:::exercise DFT magnitudes {easy}
Compute the DFT of a real signal directly from the definition and print the magnitude of every bin.

**Input:** `N` (`1 <= N <= 1000`), then `N` samples.
**Output:** `N` lines, `|X[k]|` for `k = 0 .. N-1`, with 4 digits after the decimal point.

```cpp starter
#include <complex>
#include <iomanip>
#include <iostream>
#include <numbers>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<double> x(n);
    for (auto& v : x) std::cin >> v;
}
```

```cpp solution
#include <complex>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <numbers>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<double> x(n);
    for (auto& v : x) std::cin >> v;
    std::vector<std::complex<double>> roots(n);
    for (std::size_t m = 0; m < n; ++m)
        roots[m] = std::polar(1.0, -2 * std::numbers::pi * static_cast<double>(m) / static_cast<double>(n));
    std::cout << std::fixed << std::setprecision(4);
    for (std::size_t k = 0; k < n; ++k) {
        std::complex<double> sum = 0;
        for (std::size_t j = 0; j < n; ++j) sum += x[j] * roots[(k * j) % n];
        std::cout << std::abs(sum) << '\n';
    }
}
```

```hint
`e^(-2 pi i k n / N)` only depends on `(k * n) % N`, so you can precompute the `N` values
`std::polar(1.0, -2 * pi * m / N)` and look them up.
```

```stdin
4
1 0 0 0
```

```expected
1.0000
1.0000
1.0000
1.0000
```

```stdin
8
1 1 1 1 -1 -1 -1 -1
```

```expected
0.0000
5.2263
0.0000
2.1648
0.0000
2.1648
0.0000
5.2263
```

```stdin
1
-3.5
```

```expected hidden
3.5000
```

```stdin
6
2 2 2 2 2 2
```

```expected hidden
12.0000
0.0000
0.0000
0.0000
0.0000
0.0000
```

```checks
must complex :: Use std::complex<double> for the transform.
```
:::

:::exercise Dominant frequency {medium}
Find the strongest frequency in a real signal. Compute the DFT, and among bins `k = 1 .. floor(N/2)` (DC is
excluded) pick the one with the largest magnitude; on equal magnitudes the smaller `k` wins (the tests have
a clear winner).

**Input:** `fs N` (`2 <= N <= 2000`), then `N` samples.
**Output:** `bin k`, `frequency F` (`k * fs / N`, 3 digits after the decimal point) and `amplitude A`
(3 digits after the decimal point), where `A = 2|X[k]|/N`, except `A = |X[k]|/N` when `k = N/2` exactly.

```cpp starter
#include <complex>
#include <iomanip>
#include <iostream>
#include <numbers>
#include <vector>

int main() {
    double fs;
    std::size_t n;
    std::cin >> fs >> n;
}
```

```cpp solution
#include <complex>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <numbers>
#include <vector>

int main() {
    double fs;
    std::size_t n;
    std::cin >> fs >> n;
    std::vector<double> x(n);
    for (auto& v : x) std::cin >> v;
    std::vector<std::complex<double>> roots(n);
    for (std::size_t m = 0; m < n; ++m)
        roots[m] = std::polar(1.0, -2 * std::numbers::pi * static_cast<double>(m) / static_cast<double>(n));
    std::size_t best = 1;
    double best_mag = -1;
    for (std::size_t k = 1; k <= n / 2; ++k) {
        std::complex<double> sum = 0;
        for (std::size_t j = 0; j < n; ++j) sum += x[j] * roots[(k * j) % n];
        if (std::abs(sum) > best_mag) {
            best_mag = std::abs(sum);
            best = k;
        }
    }
    const double scale = (2 * best == n) ? 1.0 : 2.0;
    std::cout << "bin " << best << '\n' << std::fixed << std::setprecision(3);
    std::cout << "frequency " << static_cast<double>(best) * fs / static_cast<double>(n) << '\n';
    std::cout << "amplitude " << scale * best_mag / static_cast<double>(n) << '\n';
}
```

```hint
You only need bins `1 .. N/2`: for a real signal the others mirror them.
```

```hint
Use a strict `>` when comparing magnitudes, so the first (smallest) bin keeps a tie.
```

```stdin
8 8
0 1 0 -1 0 1 0 -1
```

```expected
bin 2
frequency 2.000
amplitude 1.000
```

```stdin
100 10
3 4 3 4 3 4 3 4 3 4
```

```expected
bin 5
frequency 50.000
amplitude 0.500
```

```stdin
1000 20
0.0 1.2 0.5 -0.9 -0.2 1.1 0.3 -1.2 -0.4 0.8 0.1 -1.0 -0.1 1.0 0.4 -0.8 -0.3 1.2 0.2 -1.1
```

```expected hidden
bin 5
frequency 250.000
amplitude 1.060
```
:::

:::exercise Inverse DFT {medium}
Given a spectrum `X[0..N-1]`, reconstruct the signal with the inverse DFT
`x[n] = (1/N) sum X[k] e^(+2 pi i k n / N)`.

**Input:** `N` (`1 <= N <= 1000`), then `N` lines `re im` (the real and imaginary part of `X[k]`).
**Output:** `N` lines `re im` of `x[n]`, with 4 digits after the decimal point; print `0.0000` for any part
whose absolute value is below `0.00005`.

```cpp starter
#include <complex>
#include <iomanip>
#include <iostream>
#include <numbers>
#include <vector>

int main() {
    std::size_t n;
    std::cin >> n;
}
```

```cpp solution
#include <cmath>
#include <complex>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <numbers>
#include <vector>

double clean(double v) { return std::fabs(v) < 0.00005 ? 0.0 : v; }

int main() {
    std::size_t n;
    std::cin >> n;
    std::vector<std::complex<double>> spec(n);
    for (auto& c : spec) {
        double re, im;
        std::cin >> re >> im;
        c = {re, im};
    }
    std::vector<std::complex<double>> roots(n);
    for (std::size_t m = 0; m < n; ++m)
        roots[m] = std::polar(1.0, 2 * std::numbers::pi * static_cast<double>(m) / static_cast<double>(n));
    std::cout << std::fixed << std::setprecision(4);
    for (std::size_t j = 0; j < n; ++j) {
        std::complex<double> sum = 0;
        for (std::size_t k = 0; k < n; ++k) sum += spec[k] * roots[(k * j) % n];
        sum /= static_cast<double>(n);
        std::cout << clean(sum.real()) << ' ' << clean(sum.imag()) << '\n';
    }
}
```

```hint
The inverse differs from the forward transform in two places: the sign in the exponent is `+`, and the
result is divided by `N`.
```

```stdin
4
4 0
0 0
0 0
0 0
```

```expected
1.0000 0.0000
1.0000 0.0000
1.0000 0.0000
1.0000 0.0000
```

```stdin
8
0 0
0 -4
0 0
0 0
0 0
0 0
0 0
0 4
```

```expected
0.0000 0.0000
0.7071 0.0000
1.0000 0.0000
0.7071 0.0000
0.0000 0.0000
-0.7071 0.0000
-1.0000 0.0000
-0.7071 0.0000
```

```stdin
3
3 3
-1.5 0.8660254037844386
1.5 -2.598076211353316
```

```expected hidden
1.0000 0.4226
0.0000 0.4226
2.0000 2.1547
```
:::
