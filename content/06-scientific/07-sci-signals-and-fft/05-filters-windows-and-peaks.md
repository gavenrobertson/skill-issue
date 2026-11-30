---
title: Filters, Windows and Peak Detection
summary: Smooth noisy signals with moving averages and exponential filters, reduce spectral leakage with a Hann window, and find peaks robustly with plateaus, thresholds and a minimum distance.
---

## Moving averages: the simplest FIR filter

A **filter** turns an input signal `x` into an output signal `y`. A **finite impulse response** (FIR) filter
is a weighted sum of recent inputs, i.e. a convolution with a short kernel `h`:

```
y[n] = sum_{k=0}^{L-1} h[k] * x[n - k]
```

The **moving average** of width `L` has `h[k] = 1/L`: each output is the mean of the last `L` inputs. It
smooths out noise (averaging `L` independent noise samples divides their standard deviation by `sqrt(L)`),
at the price of blurring sharp features and delaying the signal by `(L - 1) / 2` samples.

Computed naively it costs `O(L)` per sample. A **running sum** makes it `O(1)`: add the new sample and
subtract the one that left the window. With integer inputs, keep the sum in an integer type so it never
drifts; with floating-point inputs a running sum slowly accumulates rounding error, so long-running filters
recompute it from scratch now and then, or use prefix sums of a compensated type.

```cpp
std::vector<double> moving_average(const std::vector<long long>& x, std::size_t L) {
    std::vector<double> y;
    long long sum = 0;
    for (std::size_t n = 0; n < x.size(); ++n) {
        sum += x[n];
        if (n >= L) sum -= x[n - L];
        if (n + 1 >= L) y.push_back(static_cast<double>(sum) / static_cast<double>(L));
    }
    return y;      // y[i] is the mean of x[i .. i+L-1]: x.size() - L + 1 values
}
```

In the frequency domain, a moving average is a poor low-pass filter: its frequency response is a
`sin(x)/x`-like shape with sizeable side lobes, so some high-frequency noise leaks through. Better FIR
filters (windowed-sinc, Parks-McClellan) use carefully designed kernels, applied with FFT convolution when
they're long.

## The exponential moving average: an IIR filter

An **infinite impulse response** (IIR) filter feeds back previous **outputs**. The simplest is the
exponential moving average (EMA):

```
y[0] = x[0]
y[n] = alpha * x[n] + (1 - alpha) * y[n - 1],      0 < alpha <= 1
```

Every past input still contributes, with weight decaying like `(1 - alpha)^age`. It needs one multiply-add
and one stored value per sample, which is why it's everywhere: load averages in operating systems, sensor
smoothing, momentum in optimizers. Small `alpha` smooths more and lags more. The effective window length is
about `2/alpha - 1` samples.

## Windowing and spectral leakage

The DFT assumes the `N` samples are one period of an infinitely repeating signal. If the signal doesn't
complete a whole number of cycles in the window, the repetition has a **jump** at the seam, and a jump
contains all frequencies: the peak smears into its neighbors (**leakage**).

A **window function** tapers the signal smoothly to zero at both ends before the DFT, removing the jump.
The most common is the **Hann window**:

```
w[n] = 0.5 * (1 - cos(2 pi n / N)),      n = 0 .. N-1      ("periodic" Hann, for spectral analysis)
```

```cpp run
#include <cmath>
#include <complex>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <numbers>
#include <vector>

std::vector<double> magnitudes(const std::vector<double>& x) {
    const std::size_t n = x.size();
    std::vector<double> mag(n / 2 + 1);
    for (std::size_t k = 0; k <= n / 2; ++k) {
        std::complex<double> sum = 0;
        for (std::size_t j = 0; j < n; ++j)
            sum += x[j] * std::polar(1.0, -2 * std::numbers::pi * static_cast<double>((k * j) % n) / static_cast<double>(n));
        mag[k] = std::abs(sum);
    }
    return mag;
}

int main() {
    const std::size_t n = 64;
    std::vector<double> plain(n), hann(n);
    for (std::size_t i = 0; i < n; ++i) {
        plain[i] = std::sin(2 * std::numbers::pi * 10.5 * static_cast<double>(i) / n);   // 10.5 cycles: between bins
        hann[i] = plain[i] * 0.5 * (1 - std::cos(2 * std::numbers::pi * static_cast<double>(i) / n));
    }
    const auto a = magnitudes(plain), b = magnitudes(hann);
    std::cout << " bin  no window   Hann\n" << std::fixed << std::setprecision(2);
    for (std::size_t k : {2, 6, 8, 9, 10, 11, 12, 13, 15, 20, 30})
        std::cout << std::setw(4) << k << std::setw(10) << a[k] << std::setw(9) << b[k] << '\n';
}
```

```output
 bin  no window   Hann
   2      1.84     0.01
   6      2.70     0.06
   8      4.44     0.39
   9      7.13     2.72
  10     20.68    13.58
  11     20.08    13.58
  12      6.53     2.72
  13      3.83     0.39
  15      2.06     0.06
  20      0.96     0.01
  30      0.57     0.00
```

Without a window, bins far from 10.5 (like 2, 20 and 30) still carry noticeable energy: a weak tone at one
of those frequencies would be buried. With the Hann window the energy stays in a few bins around the peak
and falls off quickly. The price: the main peak is wider (worse resolution of two close tones) and its
height is halved (the window's average is 0.5, its **coherent gain**), so amplitudes measured from a windowed
spectrum must be divided by 0.5.

## Peak detection

Finding peaks (heartbeats, spectral lines, events in sensor data) sounds trivial ("a sample bigger than its
neighbors"), but real data needs rules for three complications:

1. **Plateaus.** In `1 5 5 1` the peak is two samples wide. A common convention (SciPy's `find_peaks`)
   treats a maximal run of equal values `x[l..r]` as one peak if `x[l-1] < x[l]` and `x[r+1] < x[r]`, located
   at the middle `(l + r) / 2` (rounded down). The first and last samples are never peaks: they have only one
   neighbor.
2. **Noise.** Tiny wiggles create many local maxima. Smooth first and/or require a minimum **height**
   (threshold) or **prominence** (how far a peak rises above the higher of the two valleys around it).
3. **Double detections.** A broad peak may still have two local maxima. Enforce a minimum **distance**:
   take candidate peaks from highest to lowest and discard any that is closer than `D` samples to a peak
   already kept.

> **Tip:** Detect peaks on integer data or on the smoothed integer **sums** instead of averages when you
> can: comparisons are then exact and the result doesn't depend on rounding.

:::quiz
An exponential moving average with `alpha = 0.1` has settled at `y = 0`. Then the input jumps to `1` and
stays there. After how many samples is the output above `0.5`?

- [ ] 1
- [x] 7
- [ ] 10
- [ ] 50

After the jump, `1 - y[n] = 0.9^n`. `0.9^6 ≈ 0.53` and `0.9^7 ≈ 0.48`, so the output first exceeds `0.5`
after 7 samples. Small `alpha` means a slow response.
:::

:::quiz
With the plateau rule from the lesson, where are the peaks of `0 3 3 3 1 4 4 2 2 5`?

- [ ] 1 and 5
- [x] 2 and 5
- [ ] 2, 5 and 9
- [ ] 3 and 6

The run `3 3 3` at indices 1..3 rises from 0 and falls to 1: one peak at `(1 + 3) / 2 = 2`. The run `4 4` at
5..6 rises from 1 and falls to 2: peak at `(5 + 6) / 2 = 5`. The final `5` is the last sample, which is never a peak.
:::

:::exercise Moving average {easy}
Compute the moving average of width `L` of an integer signal with a running sum: output `i` is the mean of
`x[i .. i+L-1]`.

**Input:** `N L` (`1 <= L <= N <= 10^6`, `L <= 10`), then `N` integers (`|x| <= 10^9`).
**Output:** the `N - L + 1` averages, separated by spaces, with 3 digits after the decimal point.

```cpp starter
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::size_t n, len;
    std::cin >> n >> len;
}
```

```cpp solution
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::size_t n, len;
    std::cin >> n >> len;
    std::vector<long long> x(n);
    for (auto& v : x) std::cin >> v;
    std::cout << std::fixed << std::setprecision(3);
    long long sum = 0;
    for (std::size_t i = 0; i < n; ++i) {
        sum += x[i];
        if (i >= len) sum -= x[i - len];
        if (i + 1 >= len) std::cout << (i + 1 > len ? " " : "") << static_cast<double>(sum) / static_cast<double>(len);
    }
    std::cout << '\n';
}
```

```hint
Keep the running sum in a `long long`: add `x[i]`, subtract `x[i - L]` once the window is full, and output
from `i = L - 1` on.
```

```stdin
6 3
1 2 3 4 5 6
```

```expected
2.000 3.000 4.000 5.000
```

```stdin
5 5
-1 -2 -3 -4 -7
```

```expected
-3.400
```

```stdin
4 1
1000000000 -1000000000 7 0
```

```expected hidden
1000000000.000 -1000000000.000 7.000 0.000
```

```stdin
10 8
3 1 4 1 5 9 2 6 5 3
```

```expected hidden
3.875 4.125 4.375
```
:::

:::exercise Exponential smoothing {medium}
Apply an exponential moving average with smoothing factor `alpha` to a signal: `y[0] = x[0]`,
`y[n] = alpha * x[n] + (1 - alpha) * y[n-1]`. Also report the first index at which `y` comes within `tol`
of the **last** input value (`|y[n] - x[N-1]| <= tol`), or `-1` if it never does.

**Input:** `N alpha tol` (`1 <= N <= 10^5`, `0 < alpha <= 1`), then `N` samples.
**Output:** the `N` outputs with 4 digits after the decimal point, separated by spaces (no `-0.0000`), then
`settled at i`.

```cpp starter
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    double alpha, tol;
    std::cin >> n >> alpha >> tol;
}
```

```cpp solution
#include <cmath>
#include <cstddef>
#include <iomanip>
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    double alpha, tol;
    std::cin >> n >> alpha >> tol;
    std::vector<double> x(n), y(n);
    for (auto& v : x) std::cin >> v;
    y[0] = x[0];
    for (std::size_t i = 1; i < n; ++i) y[i] = alpha * x[i] + (1 - alpha) * y[i - 1];
    long long settled = -1;
    for (std::size_t i = 0; i < n && settled < 0; ++i)
        if (std::fabs(y[i] - x[n - 1]) <= tol) settled = static_cast<long long>(i);
    std::cout << std::fixed << std::setprecision(4);
    for (std::size_t i = 0; i < n; ++i) std::cout << (i ? " " : "") << (std::fabs(y[i]) < 0.00005 ? 0.0 : y[i]);
    std::cout << "\nsettled at " << settled << '\n';
}
```

```hint
Compute `alpha * x[n] + (1 - alpha) * y[n-1]` in exactly this form; algebraically equal rewrites such as
`y[n-1] + alpha * (x[n] - y[n-1])` round differently in the last bits (harmless at 4 decimals, but good to know).
```

```stdin
6 0.5 0.3
0 8 8 8 8 8
```

```expected
0.0000 4.0000 6.0000 7.0000 7.5000 7.7500
settled at 5
```

```stdin
5 1 0.001
3 1 4 1 5
```

```expected
3.0000 1.0000 4.0000 1.0000 5.0000
settled at 4
```

```stdin
8 0.3 1
10 0 0 0 0 0 0 0
```

```expected hidden
10.0000 7.0000 4.9000 3.4300 2.4010 1.6807 1.1765 0.8235
settled at 7
```

```stdin
1 0.2 0
-2.5
```

```expected hidden
-2.5000
settled at 0
```
:::

:::exercise Find the peaks {medium}
Detect peaks in an integer signal using the rules from the lesson:

1. **Candidates:** every maximal run of equal values `x[l..r]` with `l >= 1`, `r <= N - 2`, `x[l-1] < x[l]`
   and `x[r+1] < x[r]`; its position is `(l + r) / 2` (integer division), its height `x[l]`.
2. **Threshold:** drop candidates with height `< H`.
3. **Distance:** go through the remaining candidates by decreasing height (equal heights: smaller position
   first) and keep a candidate only if every already kept peak is at least `D` positions away
   (`|p - q| >= D`).

**Input:** `N H D` (`1 <= N <= 10^5`, `D >= 1`), then `N` integers.
**Output:** `peaks K`, then the kept peaks in increasing position, one per line as `position height`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    std::size_t n;
    long long h, d;
    std::cin >> n >> h >> d;
}
```

```cpp solution
#include <algorithm>
#include <cstddef>
#include <iostream>
#include <set>
#include <vector>

int main() {
    std::size_t n;
    long long h, d;
    std::cin >> n >> h >> d;
    std::vector<long long> x(n);
    for (auto& v : x) std::cin >> v;

    struct Peak { long long pos, height; };
    std::vector<Peak> candidates;
    for (std::size_t l = 1; l + 1 < n;) {
        std::size_t r = l;
        while (r + 1 < n && x[r + 1] == x[l]) ++r;
        if (r + 1 < n && x[l - 1] < x[l] && x[r + 1] < x[r] && x[l] >= h)
            candidates.push_back({static_cast<long long>((l + r) / 2), x[l]});
        l = r + 1;
    }
    std::sort(candidates.begin(), candidates.end(), [](const Peak& a, const Peak& b) {
        return a.height != b.height ? a.height > b.height : a.pos < b.pos;
    });
    std::set<long long> kept;
    for (const Peak& p : candidates) {
        const auto it = kept.lower_bound(p.pos - d + 1);    // first kept position > p.pos - d
        if (it != kept.end() && *it <= p.pos + d - 1) continue;
        kept.insert(p.pos);
    }
    std::cout << "peaks " << kept.size() << '\n';
    for (long long pos : kept) std::cout << pos << ' ' << x[static_cast<std::size_t>(pos)] << '\n';
}
```

```hint
Scan runs of equal values: from `l`, extend `r` while `x[r+1] == x[l]`. The run is a candidate only if it
has neighbors on both sides and both are lower. Then continue at `r + 1`.
```

```hint
For the distance rule, an `std::set` of kept positions answers "is there a kept peak in
`(p - D, p + D)`?" with one `lower_bound`.
```

```stdin
10 0 1
0 3 3 3 1 4 4 2 2 5
```

```expected
peaks 2
2 3
5 4
```

```stdin
12 2 3
0 5 1 4 0 6 2 6 0 1 3 0
```

```expected
peaks 3
1 5
5 6
10 3
```

```stdin
3 0 1
1 1 1
```

```expected hidden
peaks 0
```

```stdin
9 1 2
0 9 0 9 0 9 0 9 0
```

```expected hidden
peaks 4
1 9
3 9
5 9
7 9
```

```stdin
15 1 4
0 5 4 5 0 2 0 7 7 6 7 7 0 3 0
```

```expected hidden
peaks 3
1 5
7 7
13 3
```
:::
