---
title: Sampling and Monte Carlo Integration
summary: Turn uniform random numbers into exponential and normal samples yourself (inverse transform, Box-Muller), then estimate integrals and pi by averaging random samples, with an error bar that shrinks like 1/sqrt(N).
---

All code in this lesson uses the course PRNG from the previous lesson (xoshiro256** seeded by splitmix64,
with `uniform01()` and `bounded(n)`). In the examples it's abbreviated as:

```cpp
class Rng {           // xoshiro256**, exactly as in "Deterministic Random Numbers"
public:
    explicit Rng(std::uint64_t seed);
    std::uint64_t next();
    double uniform01();                   // (next() >> 11) * 0x1.0p-53, in [0, 1)
    std::uint64_t bounded(std::uint64_t n);
};
```

## From uniform to anything

**Uniform on `[a, b)`:** `a + (b - a) * u` with `u = uniform01()`.

**Inverse transform sampling.** If `F` is a cumulative distribution function and `u` is uniform on
`(0, 1)`, then `F^-1(u)` has distribution `F`. For the **exponential** distribution with rate `lambda`
(waiting times between random events), `F(x) = 1 - e^(-lambda x)`, so

```cpp
double exponential(Rng& rng, double lambda) { return -std::log(1.0 - rng.uniform01()) / lambda; }
```

Using `1 - u` instead of `u` is deliberate: `u` can be exactly `0.0` (and `log(0) = -inf`), while `1 - u`
is in `(0, 1]`.

**Discrete distributions.** To pick outcome `i` with integer weight `w_i`, draw `r = bounded(W)` with
`W = sum w_i` and return the first `i` whose cumulative weight exceeds `r` (a binary search over the prefix
sums with `std::upper_bound`). Integer arithmetic keeps it exact.

## Normal samples: Box-Muller

The normal distribution has no closed-form `F^-1`, but **two** independent uniforms can be turned into
**two** independent standard normals (Box and Muller, 1958). Interpret them as a random point in polar
coordinates: the angle is uniform, and the squared radius of a 2-D standard normal is exponential with rate
`1/2`:

```
r     = sqrt(-2 ln(1 - u1))
theta = 2 pi u2
z0 = r cos(theta),   z1 = r sin(theta)
```

```cpp
class Normal {
public:
    double operator()(Rng& rng) {
        if (has_spare_) { has_spare_ = false; return spare_; }
        const double u1 = rng.uniform01(), u2 = rng.uniform01();      // u1 first, then u2
        const double r = std::sqrt(-2.0 * std::log(1.0 - u1));
        const double theta = 2.0 * std::numbers::pi * u2;
        spare_ = r * std::sin(theta);
        has_spare_ = true;
        return r * std::cos(theta);                                     // z0 first, then z1
    }
private:
    double spare_ = 0;
    bool has_spare_ = false;
};
```

A sample with mean `mu` and standard deviation `sigma` is `mu + sigma * z`. The **Marsaglia polar method**
avoids `sin`/`cos` by rejecting points outside the unit circle; it's faster on some machines but consumes a
variable number of uniforms, which makes "draw exactly these numbers in this order" specs more complicated.

> **Note:** `std::numbers::pi` (from `<numbers>`, C++20) is the `double` closest to pi. Transcendental
> functions like `std::log` and `std::cos` are not required to be correctly rounded, so results can differ
> in the last bit between math libraries. That's harmless when you print a few decimals of a statistic,
> but it's one more reason not to compare simulation outputs bit for bit across platforms.

## Monte Carlo integration

To estimate `I = integral of f over [a, b]`, note that `I = (b - a) * E[f(X)]` for `X` uniform on
`[a, b]`. Replace the expectation by an average of `N` samples:

```
I_N = (b - a) / N * sum f(x_i)
```

By the central limit theorem, `I_N` is approximately normal around `I` with standard deviation
`(b - a) * sigma_f / sqrt(N)`, where `sigma_f` is the standard deviation of `f(X)`. Estimate `sigma_f` from
the same samples and you get an **error bar** for free:

```
standard error = (b - a) * s / sqrt(N),     s^2 = (sum f^2 - N * mean^2) / (N - 1)
```

The famous consequence: **the error shrinks like `1 / sqrt(N)`**. One more correct digit costs 100 times
more samples. In one dimension that's terrible (Simpson's rule gains 4 digits per 10x points), but the rate
**doesn't depend on the dimension**. A tensor-product quadrature in 10 dimensions with just 10 points per
axis needs `10^10` evaluations; Monte Carlo gives two or three digits with a million. That's why
high-dimensional integrals (statistical physics, finance, rendering, Bayesian statistics) are done by Monte Carlo.

### Estimating pi

The classic: draw points uniformly in the unit square; the fraction inside the quarter disc `x^2 + y^2 < 1`
approaches its area, `pi / 4`.

```cpp run
#include <bit>
#include <cmath>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <numbers>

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
    Rng rng(2024);
    long long inside = 0, n = 0;
    std::cout << std::fixed << std::setprecision(6);
    for (long long target = 100; target <= 10'000'000; target *= 10) {
        for (; n < target; ++n) {
            const double x = rng.uniform01();
            const double y = rng.uniform01();
            if (x * x + y * y < 1.0) ++inside;
        }
        const double estimate = 4.0 * static_cast<double>(inside) / static_cast<double>(n);
        const double stderr_ = 4.0 * std::sqrt(0.25 * std::numbers::pi * (1 - 0.25 * std::numbers::pi) / static_cast<double>(n));
        std::cout << std::setw(9) << n << "  " << estimate << "  error " << std::fabs(estimate - std::numbers::pi)
                  << "  (expected about " << stderr_ << ")\n";
    }
}
```

```output
      100  3.360000  error 0.218407  (expected about 0.164218)
     1000  3.140000  error 0.001593  (expected about 0.051930)
    10000  3.165200  error 0.023607  (expected about 0.016422)
   100000  3.141560  error 0.000033  (expected about 0.005193)
  1000000  3.143364  error 0.001771  (expected about 0.001642)
 10000000  3.141824  error 0.000231  (expected about 0.000519)
```

Each line has 10 times more samples, and the error shrinks by about `sqrt(10) ≈ 3.2` (noisily, since the
error itself is random). The "expected" column is the theoretical standard error
`4 sqrt(p(1-p)/N)` with `p = pi/4`.

### Doing better than plain sampling

**Variance reduction** shrinks the constant in front of `1/sqrt(N)`:

- **Antithetic variates**: use `u` and `1 - u` in pairs, so errors partly cancel for monotone `f`.
- **Stratified sampling**: split `[a, b]` into `k` strata and sample each one equally.
- **Importance sampling**: sample more where `|f|` is large, weighting by `1/density`.
- **Quasi-Monte Carlo**: replace random points by low-discrepancy sequences (Sobol, Halton), approaching
  `1/N` for smooth integrands.

:::quiz
A Monte Carlo estimate with `N = 10^4` samples has a standard error of `0.02`. About how many samples do you
need for a standard error of `0.002`?

- [ ] `10^5`
- [x] `10^6`
- [ ] `2 * 10^4`
- [ ] `10^8`

The error scales like `1/sqrt(N)`: a 10x smaller error needs `10^2 = 100` times more samples.
:::

:::quiz
Why does the exponential sampler use `-log(1 - u) / lambda` rather than `-log(u) / lambda`?

- [ ] They have different distributions.
- [x] `u = uniform01()` can be exactly `0`, and `log(0)` is `-inf`; `1 - u` is never `0`.
- [ ] `log` is faster for arguments close to 1.

Both `u` and `1 - u` are uniform, so both formulas give exponential samples. But `uniform01` returns values
in `[0, 1)`: `0` is possible, `1` isn't, so `1 - u` is in `(0, 1]` and the logarithm is always finite.
:::

:::exercise Estimate pi {easy}
Estimate pi with `N` random points, using the course PRNG with the given seed. For each point draw
`x = uniform01()` and then `y = uniform01()`; the point is **inside** if `x*x + y*y < 1`.

**Input:** `seed N` (`1 <= N <= 10^6`).
**Output:** `inside I` and then `pi E` on the next line, where `E = 4 * I / N` with 6 digits after the decimal point.

```cpp starter
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>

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
    long long n;
    std::cin >> seed >> n;
    Rng rng(seed);
    // draw n points, count the ones inside the quarter circle
}
```

```cpp solution
#include <bit>
#include <cstdint>
#include <iomanip>
#include <iostream>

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
    long long n;
    std::cin >> seed >> n;
    Rng rng(seed);
    long long inside = 0;
    for (long long i = 0; i < n; ++i) {
        const double x = rng.uniform01();
        const double y = rng.uniform01();
        if (x * x + y * y < 1.0) ++inside;
    }
    std::cout << "inside " << inside << '\n';
    std::cout << "pi " << std::fixed << std::setprecision(6) << 4.0 * static_cast<double>(inside) / static_cast<double>(n) << '\n';
}
```

```hint
Draw `x` and `y` as two separate statements. In `f(rng.uniform01(), rng.uniform01())` the order in which
the two arguments are evaluated is unspecified, so `x` and `y` could be swapped between compilers.
```

```stdin
2024 1000
```

```expected
inside 785
pi 3.140000
```

```stdin
1 1
```

```expected
inside 1
pi 4.000000
```

```stdin
77 1000000
```

```expected hidden
inside 785356
pi 3.141424
```
:::

:::exercise Box-Muller statistics {medium}
Generate `N` standard normal samples with Box-Muller exactly as in the lesson (each pair draws `u1` then
`u2`; return `z0 = r cos(theta)` first and keep `z1 = r sin(theta)` for the next sample; if `N` is odd the
last `z1` is unused). Transform them to `x = mu + sigma * z` and print statistics of the `x` values.

**Input:** `seed N mu sigma` (`2 <= N <= 10^6`).
**Output:** three lines with 4 digits after the decimal point:
`mean M` (the sample mean), `sd S` (the sample standard deviation with `N - 1` in the denominator), and
`within1 F`, the fraction of samples with `|x - mu| < sigma` (about `0.6827` for a normal distribution).

```cpp starter
#include <bit>
#include <cmath>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <numbers>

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
    long long n;
    double mu, sigma;
    std::cin >> seed >> n >> mu >> sigma;
}
```

```cpp solution
#include <bit>
#include <cmath>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <numbers>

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

class Normal {
public:
    double operator()(Rng& rng) {
        if (has_spare_) {
            has_spare_ = false;
            return spare_;
        }
        const double u1 = rng.uniform01();
        const double u2 = rng.uniform01();
        const double r = std::sqrt(-2.0 * std::log(1.0 - u1));
        const double theta = 2.0 * std::numbers::pi * u2;
        spare_ = r * std::sin(theta);
        has_spare_ = true;
        return r * std::cos(theta);
    }

private:
    double spare_ = 0;
    bool has_spare_ = false;
};

int main() {
    std::uint64_t seed;
    long long n;
    double mu, sigma;
    std::cin >> seed >> n >> mu >> sigma;
    Rng rng(seed);
    Normal normal;
    double sum = 0, sum_sq = 0;
    long long within = 0;
    for (long long i = 0; i < n; ++i) {
        const double x = mu + sigma * normal(rng);
        sum += x;
        sum_sq += x * x;
        if (std::fabs(x - mu) < sigma) ++within;
    }
    const double dn = static_cast<double>(n);
    const double mean = sum / dn;
    const double var = (sum_sq - dn * mean * mean) / (dn - 1);
    std::cout << std::fixed << std::setprecision(4);
    std::cout << "mean " << mean << "\nsd " << std::sqrt(var) << "\nwithin1 " << static_cast<double>(within) / dn << '\n';
}
```

```hint
Keep the spare `z1` in a small object (or two variables) next to the generator, and hand it out on the
next call before drawing new uniforms.
```

```hint
Accumulate `sum x` and `sum x^2`; then `variance = (sum x^2 - N * mean^2) / (N - 1)`.
```

```stdin
1 100000 0 1
```

```expected
mean -0.0014
sd 0.9998
within1 0.6816
```

```stdin
5 3 10 2
```

```expected
mean 9.6498
sd 1.4033
within1 1.0000
```

```stdin
31337 1000000 -3.5 0.25
```

```expected hidden
mean -3.4999
sd 0.2499
within1 0.6831
```

```checks
must \blog\s*\( :: Implement Box-Muller yourself with log, sqrt, sin and cos.
mustnot normal_distribution :: Don't use std::normal_distribution: its output isn't portable.
```
:::

:::exercise Monte Carlo integral with an error bar {medium}
Estimate `I = integral of p(x) over [a, b]` for a polynomial `p` by Monte Carlo with `N` samples
`x = a + (b - a) * uniform01()`, and report the standard error
`(b - a) * s / sqrt(N)` with `s^2 = (sum f^2 - N mean^2) / (N - 1)`, where `f = p(x)` and
`mean = sum f / N`. Also compute the exact integral from the antiderivative, so you can see whether the
estimate is within 3 standard errors of the truth.

**Input:** `seed N a b d`, then the `d + 1` coefficients `c0 c1 ... cd` of `p(x) = c0 + c1 x + ... + cd x^d`
(`2 <= N <= 10^6`, `0 <= d <= 6`, `a < b`).
**Output:** four lines, numbers with 4 digits after the decimal point:

```
estimate E
stderr S
exact X
within3 yes|no
```

`within3` is `yes` if `|E - X| <= 3 * S`.

```cpp starter
#include <bit>
#include <cmath>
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
#include <cmath>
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

double horner(const std::vector<double>& c, double x) {
    double v = 0;
    for (std::size_t k = c.size(); k-- > 0;) v = v * x + c[k];
    return v;
}

int main() {
    std::uint64_t seed;
    long long n;
    double a, b;
    int d;
    std::cin >> seed >> n >> a >> b >> d;
    std::vector<double> c(static_cast<std::size_t>(d) + 1);
    for (auto& v : c) std::cin >> v;

    Rng rng(seed);
    double sum = 0, sum_sq = 0;
    for (long long i = 0; i < n; ++i) {
        const double f = horner(c, a + (b - a) * rng.uniform01());
        sum += f;
        sum_sq += f * f;
    }
    const double dn = static_cast<double>(n);
    const double mean = sum / dn;
    const double s = std::sqrt(std::max(0.0, (sum_sq - dn * mean * mean) / (dn - 1)));
    const double estimate = (b - a) * mean;
    const double stderr_ = (b - a) * s / std::sqrt(dn);

    std::vector<double> anti(c.size() + 1, 0.0);          // antiderivative coefficients
    for (std::size_t k = 0; k < c.size(); ++k) anti[k + 1] = c[k] / static_cast<double>(k + 1);
    const double exact = horner(anti, b) - horner(anti, a);

    std::cout << std::fixed << std::setprecision(4);
    std::cout << "estimate " << estimate << "\nstderr " << stderr_ << "\nexact " << exact << '\n';
    std::cout << "within3 " << (std::fabs(estimate - exact) <= 3 * stderr_ ? "yes" : "no") << '\n';
}
```

```hint
Evaluate the polynomial with Horner's rule: `v = cd; v = v*x + c(d-1); ...`.
```

```hint
The antiderivative of `c_k x^k` is `c_k x^(k+1) / (k+1)`; evaluate it at `b` and `a` and subtract.
```

```stdin
2024 100000 0 1 2
0 0 3
```

```expected
estimate 0.9967
stderr 0.0028
exact 1.0000
within3 yes
```

```stdin
9 1000 -1 2 3
1 -2 0 0.5
```

```expected
estimate 1.9048
stderr 0.0969
exact 1.8750
within3 yes
```

```stdin
4 10 0 2 0
5
```

```expected hidden
estimate 10.0000
stderr 0.0000
exact 10.0000
within3 yes
```

```stdin
123 1000000 -2 3 6
1 0 0 0 0 0 1
```

```expected hidden
estimate 335.0402
stderr 0.7108
exact 335.7143
within3 yes
```
:::
