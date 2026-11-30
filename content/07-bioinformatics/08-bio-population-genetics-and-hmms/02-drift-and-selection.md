---
title: Genetic Drift and Selection
summary: Random change of allele frequencies in finite populations, the Wright-Fisher model simulated with a fully specified PRNG, fixation and loss, heterozygosity decay, and natural selection as a deterministic recursion and inside the simulation.
---

## Chance in finite populations

Hardy–Weinberg assumed an infinite population. Real populations are finite, and in a finite population allele
frequencies change **by chance**: which individuals happen to reproduce, and which of their two alleles each
child happens to inherit, is a lottery. This random change is **genetic drift**. It has no direction, but it
never stops, and in the long run every allele is either **lost** (frequency 0) or **fixed** (frequency 1).

## The Wright–Fisher model

The standard model of drift (Fisher 1930, Wright 1931) keeps the population size constant: `N` diploid
individuals, so `M = 2N` gene copies. Generations don't overlap. Each of the `M` gene copies of the next
generation picks a **random parent copy** from the current generation, with replacement. If `i` of the current
copies are allele `A`, each new copy is `A` with probability `i / M`, so the new count is binomially distributed:

> `i' ~ Binomial(M, i / M)`, so `E[i'] = i` (no direction) and `Var[p'] = p(1 - p) / M`.

Consequences, all provable from that one line:

- **Fixation probability.** A neutral allele at frequency `p` eventually fixes with probability exactly `p`. A
  new mutation (one copy) fixes with probability `1 / (2N)`.
- **Time.** Fixation or loss takes on the order of `4N` generations for an allele starting at intermediate
  frequency: drift is fast in small populations and slow in large ones.
- **Heterozygosity decays.** The expected heterozygosity `H = 2p(1-p)` shrinks by a factor `(1 - 1/(2N))` each
  generation: `E[H_t] = H_0 · (1 - 1/(2N))^t`.

## A reproducible simulation

A simulation needs random numbers, and an auto-graded exercise needs **everyone to get the same ones**. So this
module specifies its generator exactly. **splitmix64** (Steele, Lea and Flood, 2014) is a tiny 64-bit
generator with excellent statistical quality:

```cpp
struct SplitMix64 {
    std::uint64_t state;                         // the seed
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        return z ^ (z >> 31);
    }
};
```

Unsigned 64-bit arithmetic wraps around modulo 2^64 by definition, so the overflowing multiplications are
well-defined and identical on every platform. (With **signed** integers the same code would be undefined
behavior.)

To avoid floating point entirely, we draw the parent copy as an **integer**: `r = next() % M`, and the new copy
is `A` exactly when `r < i` (the current `A` copies are "numbered" `0..i-1`). One generation costs `M` calls to
`next()`, in order.

```cpp run
#include <cstdint>
#include <iostream>

struct SplitMix64 {
    std::uint64_t state;
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        return z ^ (z >> 31);
    }
};

// one Wright-Fisher generation: every one of the M new copies picks a random parent copy
std::uint64_t generation(std::uint64_t i, std::uint64_t M, SplitMix64& rng) {
    std::uint64_t next = 0;
    for (std::uint64_t k = 0; k < M; ++k)
        if (rng.next() % M < i) ++next;
    return next;
}

int main() {
    SplitMix64 rng{2024};
    std::cout << "first outputs: " << rng.next() << ' ' << rng.next() << '\n';

    const std::uint64_t N = 10, M = 2 * N;       // 10 diploid individuals
    for (int run = 1; run <= 3; ++run) {
        std::uint64_t i = 10;                    // start at p = 0.5
        std::cout << "run " << run << ":";
        int t = 0;
        while (i > 0 && i < M) {
            i = generation(i, M, rng);
            ++t;
            std::cout << ' ' << i;
        }
        std::cout << (i == M ? "  fixed" : "  lost") << " after " << t << " generations\n";
    }
}
```

```output
first outputs: 11487996472437173461 1793612131670815442
run 1: 10 8 4 6 5 7 8 12 12 9 6 5 6 5 4 3 2 2 3 7 5 3 4 3 4 4 3 3 2 0  lost after 30 generations
run 2: 6 8 7 8 10 8 5 7 3 3 5 4 1 1 0  lost after 15 generations
run 3: 11 12 13 15 12 13 16 20  fixed after 8 generations
```

Each run wanders until it hits 0 or 20. In a population of 10, that takes tens of generations; in a population
of a million it would take millions.

## Natural selection

Selection makes some genotypes leave more offspring than others. Give each genotype a **relative fitness**
`w_AA`, `w_Aa`, `w_aa` (the expected number of offspring, relative to some reference). In an infinite population
with random mating, the allele frequency after selection is

> `p' = (p²·w_AA + p·q·w_Aa) / w̄`, with mean fitness `w̄ = p²·w_AA + 2pq·w_Aa + q²·w_aa`.

(The `A` alleles after selection come from `AA` individuals, two each, and from `Aa`, one each; divide by
two copies per individual on both sides and the twos cancel.) Different fitness patterns give different
dynamics:

| Fitness pattern | Name | Outcome |
| --- | --- | --- |
| `w_AA > w_Aa > w_aa` | directional | `A` goes to fixation |
| `w_Aa > w_AA, w_aa` | overdominance (heterozygote advantage) | stable equilibrium `p* = (w_Aa - w_aa) / (2w_Aa - w_AA - w_aa)` |
| `w_Aa < w_AA, w_aa` | underdominance | unstable; whichever allele is common wins |

The classic example of overdominance is the sickle-cell allele in regions with malaria: heterozygotes are
protected against malaria, while homozygotes suffer from sickle-cell disease.

```cpp run
#include <cstdio>

int main() {
    // directional selection: A is beneficial (5% advantage per copy, additive)
    double p = 0.01;
    const double wAA = 1.10, wAa = 1.05, waa = 1.00;
    for (int t = 0; t <= 300; ++t) {
        if (t % 50 == 0) std::printf("generation %3d: p = %.4f\n", t, p);
        double q = 1.0 - p;
        double wbar = p * p * wAA + 2.0 * p * q * wAa + q * q * waa;
        p = (p * p * wAA + p * q * wAa) / wbar;
    }
}
```

```output
generation   0: p = 0.0100
generation  50: p = 0.1034
generation 100: p = 0.5609
generation 150: p = 0.9305
generation 200: p = 0.9928
generation 250: p = 0.9993
generation 300: p = 0.9999
```

The trajectory is the famous **S-curve**: slow while `A` is rare (most copies sit in heterozygotes), fast in the
middle, slow again near fixation (the few remaining `a` copies hide in heterozygotes, where selection against
them is weak).

## Drift and selection together

In a finite population both act. Selection biases the coin, drift flips it. In the Wright–Fisher model with
selection, each new copy is `A` with probability `p'` from the formula above instead of `p`. A beneficial
mutation with advantage `s` (in the heterozygote) fixes with probability of only about `2s` (Haldane, 1927): a
new mutation with a 1% advantage is **lost 98% of the time**, by drift, before selection gets a grip.

To keep the simulation exact, take **integer** fitnesses (for instance scaled by 100) and write `p'` as a
fraction of integers. With `i` copies of `A` out of `M`, multiply the numerator and denominator by `M²`:

> `num = i²·w_AA + i·(M - i)·w_Aa`, `den = i²·w_AA + 2·i·(M - i)·w_Aa + (M - i)²·w_aa`,

and a new copy is `A` when `next() % den < num`. This module's challenges use exactly this rule.

:::quiz
A neutral allele currently has frequency 0.3 in a Wright–Fisher population. What is the probability that it
eventually becomes fixed?

- [ ] 0
- [x] 0.3
- [ ] 0.5
- [ ] It depends on the population size.

Under neutrality the expected frequency never changes, and in the end the frequency is either 0 or 1, so the
probability of ending at 1 equals the starting frequency. The population size only changes **how long** it takes.
:::

:::quiz
Why does an advantageous allele spread **slowly** when it is rare (under random mating)?

- [ ] Because drift is stronger than selection at low frequency.
- [x] Because nearly all its copies are in heterozygotes, which only get part of the advantage (or none, if recessive).
- [ ] Because mean fitness is low.
- [ ] Because selection only acts on homozygotes.

When `p` is small, `p²` is tiny compared with `2pq`: almost every copy is in an `Aa` individual. For a recessive
advantage (`w_Aa = w_aa`), selection doesn't see those copies at all.
:::

## Exercises

:::exercise splitmix64 {easy}
Implement the splitmix64 generator exactly as specified in this lesson and print its first outputs.

**Input:** a seed (an unsigned 64-bit integer) and a count `n`.
**Output:** two lines. The first holds the first `n` outputs of `next()`, separated by single spaces. The second
holds the **next** `n` outputs reduced modulo 6 and plus 1 (die rolls `1..6`), separated by single spaces.

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t seed;
    int n;
    std::cin >> seed >> n;
}
```

```cpp solution
#include <cstdint>
#include <iostream>

struct SplitMix64 {
    std::uint64_t state;
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        return z ^ (z >> 31);
    }
};

int main() {
    std::uint64_t seed;
    int n;
    std::cin >> seed >> n;
    SplitMix64 rng{seed};
    for (int i = 0; i < n; ++i) std::cout << (i ? " " : "") << rng.next();
    std::cout << '\n';
    for (int i = 0; i < n; ++i) std::cout << (i ? " " : "") << rng.next() % 6 + 1;
    std::cout << '\n';
}
```

```hint
Use `std::uint64_t` everywhere: the multiplications are meant to wrap around modulo 2^64, which is only
well-defined for unsigned types.
```

```hint
`state += 0x9E3779B97F4A7C15ULL` happens **before** mixing, and the generator returns the mixed value; the state
itself only ever advances by that constant.
```

```stdin
0 3
```

```expected
16294208416658607535 7960286522194355700 487617019471545679
5 2 1
```

```stdin
42 5
```

```expected
13679457532755275413 2949826092126892291 5139283748462763858 6349198060258255764 701532786141963250
1 2 3 2 3
```

```stdin
18446744073709551615 2
```

```expected hidden
16490336266968443936 16834447057089888969
2 1
```

```checks
must 0x9E3779B97F4A7C15 :: Use the splitmix64 increment constant.
```
:::

:::exercise A Wright-Fisher trajectory {medium}
Simulate one neutral Wright–Fisher population with the integer rule from the lesson: each of the `M = 2N` new
copies calls `next()` once, in order, and is `A` exactly when `next() % M < i`.

**Input:** `N` (diploid individuals), `i0` (initial number of `A` copies, `0 <= i0 <= 2N`), `seed` and `T` (maximum
number of generations).
**Output:** first a line with the count of `A` at generation 0, 1, 2, ... separated by single spaces, stopping as
soon as the allele is fixed (`2N`) or lost (`0`), or after generation `T`. Then one line:
`fixed at generation g`, `lost at generation g`, or `segregating after T generations`. (If `i0` is already 0 or
`2N`, the first line is just `i0` and the generation is 0.)

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t N, i0, seed;
    int T;
    std::cin >> N >> i0 >> seed >> T;
}
```

```cpp solution
#include <cstdint>
#include <iostream>

struct SplitMix64 {
    std::uint64_t state;
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        return z ^ (z >> 31);
    }
};

int main() {
    std::uint64_t N, i0, seed;
    int T;
    std::cin >> N >> i0 >> seed >> T;
    const std::uint64_t M = 2 * N;
    SplitMix64 rng{seed};
    std::uint64_t i = i0;
    int t = 0;
    std::cout << i;
    while (i > 0 && i < M && t < T) {
        std::uint64_t next = 0;
        for (std::uint64_t k = 0; k < M; ++k)
            if (rng.next() % M < i) ++next;
        i = next;
        ++t;
        std::cout << ' ' << i;
    }
    std::cout << '\n';
    if (i == M) std::cout << "fixed at generation " << t << '\n';
    else if (i == 0) std::cout << "lost at generation " << t << '\n';
    else std::cout << "segregating after " << T << " generations\n";
}
```

```hint
Count the new generation into a separate variable: every one of the `M` draws must compare against the **old**
count `i`.
```

```hint
The loop condition has three parts: the allele is still segregating (`0 < i < M`) and `t < T`.
```

```stdin
10 10 2024 1000
```

```expected
10 11 7 5 4 4 5 4 7 8 6 5 4 4 5 5 2 2 2 3 5 4 1 2 1 0
lost at generation 25
```

```stdin
5 1 7 1000
```

```expected
1 0
lost at generation 1
```

```stdin
50 50 99 10
```

```expected hidden
50 54 55 59 69 55 56 58 54 65 75
segregating after 10 generations
```

```stdin
4 8 1 5
```

```expected hidden
8
fixed at generation 0
```
:::

:::exercise Selection to a threshold {medium}
Iterate the deterministic selection recursion until the allele frequency reaches a threshold.

Compute every generation **exactly in this order** (so that everyone's rounding is identical):
`q = 1 - p`, `wbar = p*p*wAA + 2*p*q*wAa + q*q*waa`, `p = (p*p*wAA + p*q*wAa) / wbar`.

**Input:** `p0`, `wAA`, `wAa`, `waa` and the threshold `target` (all decimals, `0 < p0 < target < 1`).
**Output:** `reached target after g generations, p = X` (with `X` to 6 decimals) for the first generation `g` with
`p >= target`, or `never within 100000 generations, p = X` if it hasn't happened after 100000 generations.

```cpp starter
#include <cstdio>
#include <iostream>

int main() {
    double p, wAA, wAa, waa, target;
    std::cin >> p >> wAA >> wAa >> waa >> target;
}
```

```cpp solution
#include <cstdio>
#include <iostream>

int main() {
    double p, wAA, wAa, waa, target;
    std::cin >> p >> wAA >> wAa >> waa >> target;
    for (int g = 1; g <= 100000; ++g) {
        double q = 1 - p;
        double wbar = p * p * wAA + 2 * p * q * wAa + q * q * waa;
        p = (p * p * wAA + p * q * wAa) / wbar;
        if (p >= target) {
            std::printf("reached target after %d generations, p = %.6f\n", g, p);
            return 0;
        }
    }
    std::printf("never within 100000 generations, p = %.6f\n", p);
}
```

```hint
Check the threshold **after** each update: generation `g` is the frequency after `g` rounds of selection.
```

```hint
With overdominance the frequency converges to the equilibrium `p*`. If the target is above `p*`, it's never
reached.
```

```stdin
0.01 1.10 1.05 1.00 0.99
```

```expected
reached target after 193 generations, p = 0.990030
```

```stdin
0.1 1.0 1.0 0.5 0.9
```

```expected
reached target after 24 generations, p = 0.904514
```

```stdin
0.05 0.8 1.0 0.7 0.9
```

```expected hidden
never within 100000 generations, p = 0.600000
```

```stdin
0.3 1.02 1.01 1.0 0.31
```

```expected hidden
reached target after 5 generations, p = 0.310519
```
:::
