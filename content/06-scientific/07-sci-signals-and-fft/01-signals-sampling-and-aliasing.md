---
title: Signals, Sampling and Aliasing
summary: A digital signal is a list of samples taken at a fixed rate; learn what the sampling rate can and can't capture, why frequencies above half of it masquerade as lower ones, and how to compute the frequency you'll actually see.
---

## Discrete signals

A microphone, a seismometer or a heart monitor measures a continuous quantity `x(t)`. A computer can only
store **samples** of it, taken at regular intervals `T` (the **sampling period**):

```
x[n] = x(n T),      n = 0, 1, 2, ...
```

The **sampling rate** (or sampling frequency) is `fs = 1 / T` samples per second (Hz). CD audio uses
`fs = 44100 Hz`, ECGs typically 250 to 1000 Hz, accelerometers in phones 100 to 400 Hz.

The building block of signal analysis is the sinusoid with amplitude `A`, frequency `f` (in Hz) and phase `phi`:

```
x(t) = A sin(2 pi f t + phi)      =>      x[n] = A sin(2 pi (f / fs) n + phi)
```

Notice that after sampling only the ratio `f / fs` matters, the frequency in **cycles per sample**. A
10 Hz tone sampled at 100 Hz and a 1 kHz tone sampled at 10 kHz produce exactly the same list of numbers.

In C++ a signal is just a `std::vector<double>` plus the sampling rate. Keep the rate next to the data
(in a struct or a variable with a clear name): a spectrum without it has no units.

## Sampling and the Nyquist frequency

How fast do you need to sample? The **Nyquist-Shannon sampling theorem** says: if a signal contains no
frequencies at or above `fs / 2`, the samples determine it **completely**; it can be reconstructed exactly
between the samples. The limit `fs / 2` is the **Nyquist frequency**. That's why CD audio samples at 44.1 kHz:
human hearing ends around 20 kHz, just below `44.1 / 2 = 22.05` kHz.

## Aliasing

What happens to frequencies **above** `fs / 2`? They don't disappear: they show up as lower frequencies,
indistinguishable from real ones. The proof is one line. Since `n` is an integer,

```
sin(2 pi (f + fs) n / fs) = sin(2 pi f n / fs + 2 pi n) = sin(2 pi f n / fs)
```

so `f` and `f + fs` (and `f + k fs` for every integer `k`) produce **identical samples**. Also
`cos(2 pi (fs - f) n / fs) = cos(2 pi f n / fs)`: frequencies mirror around `fs / 2`. Every frequency
therefore has an **apparent** (aliased) frequency in `[0, fs / 2]`:

```
r = f mod fs                         (fold into [0, fs))
apparent = r          if r <= fs / 2
apparent = fs - r     otherwise      (mirror the upper half)
```

```cpp run
#include <cmath>
#include <iomanip>
#include <iostream>
#include <numbers>

int main() {
    const double fs = 10.0;
    std::cout << " n   3 Hz      13 Hz     7 Hz (cos)  3 Hz (cos)\n" << std::fixed << std::setprecision(4);
    for (int n = 0; n < 6; ++n) {
        const double t = n / fs;
        auto clean = [](double v) { return std::fabs(v) < 5e-5 ? 0.0 : v; };
        std::cout << ' ' << n << "  " << std::setw(7) << clean(std::sin(2 * std::numbers::pi * 3 * t)) << "  "
                  << std::setw(7) << clean(std::sin(2 * std::numbers::pi * 13 * t)) << "   "
                  << std::setw(7) << clean(std::cos(2 * std::numbers::pi * 7 * t)) << "     "
                  << std::setw(7) << clean(std::cos(2 * std::numbers::pi * 3 * t)) << '\n';
    }
}
```

```output
 n   3 Hz      13 Hz     7 Hz (cos)  3 Hz (cos)
 0   0.0000   0.0000    1.0000      1.0000
 1   0.9511   0.9511   -0.3090     -0.3090
 2  -0.5878  -0.5878   -0.8090     -0.8090
 3  -0.5878  -0.5878    0.8090      0.8090
 4   0.9511   0.9511    0.3090      0.3090
 5   0.0000   0.0000   -1.0000     -1.0000
```

Sampled at 10 Hz, a 13 Hz sine is indistinguishable from a 3 Hz sine, and a 7 Hz cosine from a 3 Hz cosine.
You've seen aliasing in films: wagon wheels that seem to turn slowly backwards are spinning at a rate just
below a multiple of the frame rate.

Once a signal is sampled, aliasing **can't be undone**: the information about which frequency was real is
gone. That's why every analog-to-digital converter has an analog **anti-aliasing filter** in front of it that
removes everything above `fs / 2` before sampling. The same rule applies inside the computer: before you
**downsample** a signal (keep every `D`-th sample, giving rate `fs / D`), low-pass filter it below
`fs / (2D)`, or high frequencies fold into your data.

> **Pitfall:** A signal **at** exactly the Nyquist frequency is ambiguous: `sin(pi n)` is zero for every
> `n`, so a sine at `fs / 2` can vanish entirely depending on its phase. Sample comfortably faster than twice
> the highest frequency you care about.

## Quantization, briefly

Samples are also rounded to a finite number of levels. A `b`-bit converter has `2^b` levels; the rounding
error behaves like noise, and for a full-scale sine the **signal-to-quantization-noise ratio** is about
`6.02 b + 1.76` dB: 16-bit audio gives about 98 dB. Once samples are in `double`, rounding error (about
`10^-16` relative) is negligible by comparison.

:::quiz
A 900 Hz tone is sampled at 1000 Hz. Which frequency does the sampled signal appear to have?

- [ ] 900 Hz
- [ ] 1900 Hz
- [x] 100 Hz
- [ ] 500 Hz

`900 mod 1000 = 900`, which is above the Nyquist frequency of 500 Hz, so it mirrors to `1000 - 900 = 100` Hz.
:::

:::quiz
You sample at 48 kHz and then keep every 4th sample. What's the highest frequency the result can represent
without aliasing?

- [ ] 24 kHz
- [x] 6 kHz
- [ ] 12 kHz
- [ ] 48 kHz

The new rate is `48 / 4 = 12` kHz, and its Nyquist frequency is half of that, 6 kHz. Anything between 6 and
24 kHz in the original signal must be filtered out **before** dropping samples.
:::

:::exercise Apparent frequency {easy}
For each frequency `f` (an integer number of Hz), print the apparent frequency after sampling at `fs` Hz,
using the fold-and-mirror rule from the lesson. Use integer arithmetic only.

**Input:** `fs q` (`1 <= fs <= 10^9`), then `q` frequencies `0 <= f <= 10^18`.
**Output:** for each `f` one line `f -> a`, where `a` is the apparent frequency. When `fs` is odd, the
apparent frequency can be at most `(fs - 1) / 2`; when it's even, `fs / 2` maps to itself.

```cpp starter
#include <iostream>

int main() {
    long long fs;
    int q;
    std::cin >> fs >> q;
}
```

```cpp solution
#include <iostream>

int main() {
    long long fs;
    int q;
    std::cin >> fs >> q;
    for (int i = 0; i < q; ++i) {
        long long f;
        std::cin >> f;
        const long long r = f % fs;
        const long long apparent = 2 * r <= fs ? r : fs - r;   // r <= fs/2 without rounding issues
        std::cout << f << " -> " << apparent << '\n';
    }
}
```

```hint
Compare `2 * r <= fs` instead of `r <= fs / 2`. For integers both happen to work, but the version without
division states the rule exactly ("`r` is at most half of `fs`") and never depends on how `/` rounds.
```

```stdin
10 5
3 13 7 10 5
```

```expected
3 -> 3
13 -> 3
7 -> 3
10 -> 0
5 -> 5
```

```stdin
7 4
0 3 4 1000000000000000000
```

```expected
0 -> 0
3 -> 3
4 -> 3
1000000000000000000 -> 1
```

```stdin
44100 4
1000 22050 25000 88200
```

```expected hidden
1000 -> 1000
22050 -> 22050
25000 -> 19100
88200 -> 0
```

```stdin
1 2
0 999
```

```expected hidden
0 -> 0
999 -> 0
```
:::

:::exercise Sample a sum of sinusoids {medium}
Generate `N` samples at rate `fs` of the signal `x(t) = sum over components of A sin(2 pi f t + phi)`,
where `phi` is given in **degrees**. Sample `n` is taken at `t = n / fs`.

**Input:** `fs N K` (`1 <= N <= 1000`), then `K` lines `A f phi`.
**Output:** the `N` samples, one per line, with 4 digits after the decimal point; print `0.0000` for any
value whose absolute value is below `0.00005`.

```cpp starter
#include <cmath>
#include <iomanip>
#include <iostream>
#include <numbers>

int main() {
    double fs;
    int n, k;
    std::cin >> fs >> n >> k;
}
```

```cpp solution
#include <cmath>
#include <iomanip>
#include <iostream>
#include <numbers>
#include <vector>

struct Component { double amplitude, freq, phase_rad; };

int main() {
    double fs;
    int n, k;
    std::cin >> fs >> n >> k;
    std::vector<Component> parts(static_cast<std::size_t>(k));
    for (auto& c : parts) {
        double degrees;
        std::cin >> c.amplitude >> c.freq >> degrees;
        c.phase_rad = degrees * std::numbers::pi / 180.0;
    }
    std::cout << std::fixed << std::setprecision(4);
    for (int i = 0; i < n; ++i) {
        const double t = i / fs;
        double x = 0;
        for (const auto& c : parts) x += c.amplitude * std::sin(2 * std::numbers::pi * c.freq * t + c.phase_rad);
        std::cout << (std::fabs(x) < 0.00005 ? 0.0 : x) << '\n';
    }
}
```

```hint
Convert degrees to radians once: `phi * pi / 180` with `std::numbers::pi` from `<numbers>`.
```

```hint
`sin(pi)` is not exactly `0` in floating point (it's about `1.2e-16`); the cleanup rule turns such values into `0.0000`.
```

```stdin
8 8 1
1 1 0
```

```expected
0.0000
0.7071
1.0000
0.7071
0.0000
-0.7071
-1.0000
-0.7071
```

```stdin
100 5 2
2 5 90
0.5 20 0
```

```expected
2.0000
2.3776
1.9119
0.8817
0.1425
```

```stdin
10 6 2
1 3 0
-1 13 0
```

```expected hidden
0.0000
0.0000
0.0000
0.0000
0.0000
0.0000
```
:::

:::exercise Downsampling plan {medium}
A signal sampled at `fs` Hz contains components at the integer frequencies `f_1 .. f_K` (all below
`fs / 2`). You want to keep only every `D`-th sample. For each component, report its apparent frequency at the
new rate `fs / D` and whether it **aliases** (its apparent frequency differs from its true frequency). Then
report collisions: two different true frequencies that end up at the same apparent frequency can no longer
be told apart.

**Input:** `fs D K` (`D` divides `fs`), then `K` distinct frequencies.
**Output:** first `new rate R`, then one line per component in input order, `f -> a` followed by ` (aliased)`
if `a != f`. Then, for each apparent frequency shared by two or more components, in increasing order of the
apparent frequency, a line `collision at a: f f ...` listing the true frequencies in increasing order.
Finally `collisions C` with the number of such lines.

```cpp starter
#include <iostream>

int main() {
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <vector>

int main() {
    long long fs, d;
    int k;
    std::cin >> fs >> d >> k;
    const long long rate = fs / d;
    std::cout << "new rate " << rate << '\n';
    std::map<long long, std::vector<long long>> by_apparent;
    for (int i = 0; i < k; ++i) {
        long long f;
        std::cin >> f;
        const long long r = f % rate;
        const long long a = 2 * r <= rate ? r : rate - r;
        std::cout << f << " -> " << a << (a != f ? " (aliased)" : "") << '\n';
        by_apparent[a].push_back(f);
    }
    int collisions = 0;
    for (auto& [a, fs_list] : by_apparent) {
        if (fs_list.size() < 2) continue;
        std::sort(fs_list.begin(), fs_list.end());
        std::cout << "collision at " << a << ':';
        for (long long f : fs_list) std::cout << ' ' << f;
        std::cout << '\n';
        ++collisions;
    }
    std::cout << "collisions " << collisions << '\n';
}
```

```hint
Group the components in an `std::map<long long, std::vector<long long>>` from apparent frequency to true
frequencies: the map iterates in increasing order of its key.
```

```stdin
1000 4 4
50 100 150 200
```

```expected
new rate 250
50 -> 50
100 -> 100
150 -> 100 (aliased)
200 -> 50 (aliased)
collision at 50: 50 200
collision at 100: 100 150
collisions 2
```

```stdin
48000 1 3
440 1000 20000
```

```expected
new rate 48000
440 -> 440
1000 -> 1000
20000 -> 20000
collisions 0
```

```stdin
900 3 6
10 140 160 290 310 440
```

```expected hidden
new rate 300
10 -> 10
140 -> 140
160 -> 140 (aliased)
290 -> 10 (aliased)
310 -> 10 (aliased)
440 -> 140 (aliased)
collision at 10: 10 290 310
collision at 140: 140 160 440
collisions 2
```
:::
