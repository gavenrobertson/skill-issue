---
title: Allele Frequencies and Hardy-Weinberg Equilibrium
summary: Genes, alleles and genotypes in diploid populations, counting allele frequencies, why random mating gives p², 2pq and q², and testing genotype data against Hardy-Weinberg proportions with a chi-square test.
---

## Alleles and genotypes

Population genetics studies how the genetic makeup of a **population** changes over time. Its vocabulary, from
zero:

- A **locus** is a position in the genome: a single base, or a whole gene.
- The different versions of the sequence found at a locus are its **alleles**. The most common kind of
  variation is a **SNP** (single-nucleotide polymorphism): some people have `A` at a given position, others
  `G`. A human genome differs from the reference at about 4 to 5 million SNPs.
- Humans are **diploid**: we carry two copies of every autosome (one from each parent), so at each locus a
  person has **two** alleles. That pair is the **genotype**. With alleles `A` and `a`, there are three
  genotypes: `AA` and `aa` (**homozygous**) and `Aa` (**heterozygous**).

The **allele frequency** of `A` is the fraction of all allele copies in the population that are `A`. With `N`
individuals there are `2N` copies, and each `AA` person contributes two `A`s, each `Aa` one:

> `p = (2·N_AA + N_Aa) / (2N)`, `q = 1 - p = (2·N_aa + N_Aa) / (2N)`

```cpp run
#include <cstdio>

int main() {
    // genotype counts at one SNP in 1000 people
    long long AA = 360, Aa = 480, aa = 160;
    long long N = AA + Aa + aa;
    double p = static_cast<double>(2 * AA + Aa) / static_cast<double>(2 * N);
    std::printf("N = %lld, p(A) = %.3f, q(a) = %.3f\n", N, p, 1 - p);
    std::printf("observed genotype frequencies: %.3f %.3f %.3f\n", static_cast<double>(AA) / static_cast<double>(N),
                static_cast<double>(Aa) / static_cast<double>(N), static_cast<double>(aa) / static_cast<double>(N));
    std::printf("p^2, 2pq, q^2:                 %.3f %.3f %.3f\n", p * p, 2 * p * (1 - p), (1 - p) * (1 - p));
}
```

```output
N = 1000, p(A) = 0.600, q(a) = 0.400
observed genotype frequencies: 0.360 0.480 0.160
p^2, 2pq, q^2:                 0.360 0.480 0.160
```

The two lines match exactly. That's no coincidence.

## Hardy–Weinberg equilibrium

Imagine an idealized population: very large, **random mating**, no selection, no mutation, no migration.
Each child receives one allele from each parent, and under random mating those two alleles are like two
independent draws from the population's **gene pool**, each `A` with probability `p`. So the child is

> `AA` with probability `p²`, `Aa` with probability `2pq` (`A` from either parent), `aa` with probability `q²`.

These are the **Hardy–Weinberg proportions** (Hardy and Weinberg, independently, 1908). Two consequences:

1. Genotype frequencies are determined by allele frequencies after a **single** generation of random mating.
2. Allele frequencies **don't change** from one generation to the next: the next gene pool again has
   `p² + pq = p` copies of `A`. Without some force acting on it, variation is preserved; it doesn't blend away.

With `k` alleles the same reasoning gives `p_i²` for each homozygote `A_i A_i` and `2 p_i p_j` for each
heterozygote `A_i A_j`.

Real populations deviate from Hardy–Weinberg for interesting reasons (inbreeding and population structure
produce too few heterozygotes; selection on the genotype changes the proportions) and for boring ones
(genotyping errors). Human genetics uses the boring one constantly: in genome-wide association studies, SNPs
whose genotypes deviate strongly from Hardy–Weinberg in healthy controls are discarded as probable lab
artifacts.

## The chi-square test

Do observed genotype counts fit the Hardy–Weinberg proportions? Estimate `p` from the data, compute the
**expected counts** `E_AA = N·p²`, `E_Aa = N·2pq`, `E_aa = N·q²`, and measure the discrepancy with Pearson's
**chi-square statistic**:

> `χ² = Σ (O - E)² / E` over the genotype classes.

If the population is in equilibrium, `χ²` approximately follows a chi-square distribution with **1 degree of
freedom**: three classes, minus one because the counts must add up to `N`, minus one more because `p` was
estimated from the same data. At significance level 0.05 the critical value is **3.841**: a larger `χ²` would
happen less than 5% of the time by chance alone, so we say the data **deviate** from equilibrium. (For `k`
alleles there are `k(k+1)/2` genotype classes and `k - 1` estimated frequencies, so
`k(k+1)/2 - 1 - (k-1) = k(k-1)/2` degrees of freedom.)

```cpp run
#include <cstdio>

void hwe(long long AA, long long Aa, long long aa) {
    double N = static_cast<double>(AA + Aa + aa);
    double p = (2.0 * static_cast<double>(AA) + static_cast<double>(Aa)) / (2.0 * N), q = 1.0 - p;
    double O[3] = {static_cast<double>(AA), static_cast<double>(Aa), static_cast<double>(aa)};
    double E[3] = {N * p * p, N * 2 * p * q, N * q * q};
    double chi2 = 0;
    for (int i = 0; i < 3; ++i) chi2 += (O[i] - E[i]) * (O[i] - E[i]) / E[i];
    std::printf("O = %4.0f %4.0f %4.0f   E = %7.2f %7.2f %7.2f   chi2 = %7.3f  %s\n", O[0], O[1], O[2], E[0], E[1], E[2],
                chi2, chi2 > 3.841 ? "deviates" : "consistent");
}

int main() {
    hwe(360, 480, 160);     // perfect fit
    hwe(298, 489, 213);     // close
    hwe(400, 400, 200);     // too few heterozygotes
}
```

```output
O =  360  480  160   E =  360.00  480.00  160.00   chi2 =   0.000  consistent
O =  298  489  213   E =  294.31  496.39  209.31   chi2 =   0.221  consistent
O =  400  400  200   E =  360.00  480.00  160.00   chi2 =  27.778  deviates
```

> **Warning:** The chi-square approximation is poor when an expected count is small (a rule of thumb: below 5).
> For rare alleles, genetics software uses an **exact test** instead. And "consistent with equilibrium" never
> proves equilibrium: it only means the data can't rule it out.

:::quiz
In a sample, `N_AA = 50`, `N_Aa = 40`, `N_aa = 10`. What is the frequency of allele `A`?

- [ ] 0.50
- [x] 0.70
- [ ] 0.90
- [ ] 0.45

`p = (2·50 + 40) / (2·100) = 140 / 200 = 0.70`. Each homozygote counts twice, each heterozygote once.
:::

:::quiz
An allele has frequency `q = 0.01` (a rare recessive disease allele). Under Hardy–Weinberg, what fraction of
people are heterozygous carriers, compared with affected homozygotes?

- [ ] About the same as homozygotes.
- [x] About 2%, roughly 200 times more than the 0.01% homozygotes.
- [ ] About 1%, 100 times more.
- [ ] About 0.5%.

`2pq = 2 · 0.99 · 0.01 ≈ 0.0198`, while `q² = 0.0001`. Rare recessive alleles hide almost entirely in
carriers, which is why selection against them is so slow.
:::

## Exercises

:::exercise Allele frequencies {easy}
Compute the allele frequencies at a biallelic locus from genotype counts.

**Input:** three non-negative integers `N_AA N_Aa N_aa` (not all zero).
**Output:** `p = X` and `q = Y` on two lines, each with exactly 4 decimals.

```cpp starter
#include <iomanip>
#include <iostream>

int main() {
    long long AA, Aa, aa;
    std::cin >> AA >> Aa >> aa;
}
```

```cpp solution
#include <iomanip>
#include <iostream>

int main() {
    long long AA, Aa, aa;
    std::cin >> AA >> Aa >> aa;
    long long copies = 2 * (AA + Aa + aa);
    double p = static_cast<double>(2 * AA + Aa) / static_cast<double>(copies);
    double q = static_cast<double>(2 * aa + Aa) / static_cast<double>(copies);
    std::cout << std::fixed << std::setprecision(4) << "p = " << p << '\n' << "q = " << q << '\n';
}
```

```hint
There are `2N` allele copies. Compute `q` from its own counts rather than as `1 - p`; it's the same number, but
the habit keeps rounding symmetric.
```

```stdin
50 40 10
```

```expected
p = 0.7000
q = 0.3000
```

```stdin
0 0 7
```

```expected
p = 0.0000
q = 1.0000
```

```stdin
13 29 9
```

```expected hidden
p = 0.5392
q = 0.4608
```
:::

:::exercise Hardy-Weinberg chi-square {medium}
Test a biallelic locus for Hardy–Weinberg equilibrium.

**Input:** three non-negative integers `N_AA N_Aa N_aa`. Both alleles are present (`0 < p < 1`).
**Output:** four lines:
1. `p = X` with 4 decimals,
2. `expected: E_AA E_Aa E_aa` with 2 decimals each,
3. `chi2 = X` with 4 decimals,
4. `deviates from HWE` if `χ² > 3.841`, otherwise `consistent with HWE`.

```cpp starter
#include <iomanip>
#include <iostream>

int main() {
    long long AA, Aa, aa;
    std::cin >> AA >> Aa >> aa;
}
```

```cpp solution
#include <iomanip>
#include <iostream>

int main() {
    long long AA, Aa, aa;
    std::cin >> AA >> Aa >> aa;
    double N = static_cast<double>(AA + Aa + aa);
    double p = (2.0 * static_cast<double>(AA) + static_cast<double>(Aa)) / (2.0 * N), q = 1.0 - p;
    double O[3] = {static_cast<double>(AA), static_cast<double>(Aa), static_cast<double>(aa)};
    double E[3] = {N * p * p, 2.0 * N * p * q, N * q * q};
    double chi2 = 0;
    for (int i = 0; i < 3; ++i) chi2 += (O[i] - E[i]) * (O[i] - E[i]) / E[i];
    std::cout << std::fixed << std::setprecision(4) << "p = " << p << '\n';
    std::cout << std::setprecision(2) << "expected: " << E[0] << ' ' << E[1] << ' ' << E[2] << '\n';
    std::cout << std::setprecision(4) << "chi2 = " << chi2 << '\n';
    std::cout << (chi2 > 3.841 ? "deviates from HWE" : "consistent with HWE") << '\n';
}
```

```hint
Expected counts: `N·p²`, `2·N·p·q`, `N·q²`. They add up to `N`, just like the observed counts.
```

```stdin
298 489 213
```

```expected
p = 0.5425
expected: 294.31 496.39 209.31
chi2 = 0.2215
consistent with HWE
```

```stdin
400 400 201
```

```expected
p = 0.5994
expected: 359.64 480.72 160.64
chi2 = 28.2232
deviates from HWE
```

```stdin
1 1 1
```

```expected hidden
p = 0.5000
expected: 0.75 1.50 0.75
chi2 = 0.3333
consistent with HWE
```

```stdin
45 11 3
```

```expected hidden
p = 0.8559
expected: 43.22 14.55 1.22
chi2 = 3.5135
consistent with HWE
```
:::

:::exercise Many alleles {medium}
Some loci have more than two alleles (blood groups, HLA genes, microsatellites). Test such a locus for
Hardy–Weinberg equilibrium.

Genotypes are written `X/Y` with allele names `X` and `Y` (order doesn't matter: `B/A` is the same genotype as
`A/B`). With alleles sorted by name `a_1 < a_2 < ... < a_k`, the genotype classes are all `a_i/a_j` with `i <= j`;
the expected count of a homozygote is `N·p_i²` and of a heterozygote `2·N·p_i·p_j`. Every class contributes to
`χ²`, including classes that were never observed (their observed count is 0).

**Input:** `N`, then `N` genotypes. At least two different alleles occur.
**Output:** one line per allele in name order, `name frequency` (4 decimals); then `chi2 = X` (4 decimals); then
`df = D` with `D = k(k-1)/2`.

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    int n;
    std::cin >> n;
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <map>
#include <string>
#include <utility>
#include <vector>

int main() {
    int n;
    std::cin >> n;
    std::map<std::string, long long> alleleCount;
    std::map<std::pair<std::string, std::string>, long long> genoCount;
    for (int i = 0; i < n; ++i) {
        std::string g;
        std::cin >> g;
        std::size_t slash = g.find('/');
        std::string a = g.substr(0, slash), b = g.substr(slash + 1);
        if (b < a) std::swap(a, b);
        ++alleleCount[a];
        ++alleleCount[b];
        ++genoCount[{a, b}];
    }
    std::vector<std::string> alleles;
    std::vector<double> freq;
    std::cout << std::fixed << std::setprecision(4);
    for (const auto& [name, c] : alleleCount) {
        alleles.push_back(name);
        freq.push_back(static_cast<double>(c) / (2.0 * n));
        std::cout << name << ' ' << freq.back() << '\n';
    }
    double chi2 = 0;
    for (std::size_t i = 0; i < alleles.size(); ++i)
        for (std::size_t j = i; j < alleles.size(); ++j) {
            double expected = (i == j ? 1.0 : 2.0) * n * freq[i] * freq[j];
            auto it = genoCount.find({alleles[i], alleles[j]});
            double observed = it == genoCount.end() ? 0.0 : static_cast<double>(it->second);
            chi2 += (observed - expected) * (observed - expected) / expected;
        }
    std::size_t k = alleles.size();
    std::cout << "chi2 = " << chi2 << '\n' << "df = " << k * (k - 1) / 2 << '\n';
}
```

```hint
Normalize each genotype so the smaller name comes first, then count genotypes in a
`std::map<std::pair<std::string, std::string>, long long>`. Looping `i <= j` over the sorted alleles visits each
class once.
```

```hint
Use `find` for the observed count, so unobserved classes count as 0 without inserting anything into the map.
```

```stdin
10
A/A
A/B
B/A
A/O
O/O
B/O
A/A
O/A
B/B
O/O
```

```expected
A 0.4000
B 0.2500
O 0.3500
chi2 = 1.3653
df = 3
```

```stdin
5
x/y
x/y
x/y
x/y
x/y
```

```expected
x 0.5000
y 0.5000
chi2 = 5.0000
df = 1
```

```stdin
7
14/15
15/15
14/16
16/14
15/16
14/14
15/14
```

```expected hidden
14 0.4286
15 0.3571
16 0.2143
chi2 = 0.8089
df = 3
```
:::
