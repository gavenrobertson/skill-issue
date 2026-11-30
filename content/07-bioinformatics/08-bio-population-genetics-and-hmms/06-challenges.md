---
title: "Population Genetics & Hidden Markov Models: Challenges"
summary: Hard problems that combine the module, from annotating CpG islands with an eight-state Viterbi decoder to Wright-Fisher fixation statistics with selection, a Hardy-Weinberg QC scan, posterior segmentation and a reproducible Gibbs motif sampler.
---

These problems are **hard**: each is a small, complete tool of the kind population geneticists and genome
annotators actually run. Every output is deterministic: random numbers come from the splitmix64 generator of the
drift lesson, used exactly as specified, and floating-point outputs are printed at a precision where the test data
has no rounding ties. Hidden tests cover the edge cases.

The splitmix64 generator, for reference:

```cpp
struct SplitMix64 {
    std::uint64_t state;
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        return z ^ (z >> 31);
    }
};
```

## Warm-up: predict the output

:::quiz
This loop simulates 100 000 Wright–Fisher replicates of a **neutral** allele starting at 5 copies in a population
of `N = 50` diploids, and counts how many fix. Roughly what fraction fixes?

```cpp
int fixed = 0;
for (int r = 0; r < 100000; ++r) fixed += simulate(/*N=*/50, /*i0=*/5) == 100;
std::cout << fixed / 100000.0;
```

- [ ] About 0.5
- [x] About 0.05
- [ ] About 0.01
- [ ] Exactly 0

A neutral allele fixes with probability equal to its initial frequency: `5 / (2·50) = 0.05`. The simulation
fluctuates around that value.
:::

:::quiz
What does this print?

```cpp
double a = std::log(0.0), b = std::log(0.0);
double m = std::max(a, b);
std::cout << m + std::log(std::exp(a - m) + std::exp(b - m));
```

- [ ] `-inf`
- [x] `nan` (or `-nan`)
- [ ] `0`
- [ ] It doesn't compile.

Both values are `-inf`, so `a - m` is `-inf - (-inf)`, which is NaN, and NaN poisons everything after it. That's
why a log-sum-exp needs an explicit check for `-inf` arguments.
:::

## Problems

:::exercise CpG island annotation {hard}
Annotate CpG islands with an HMM. Decode the sequence with the **Viterbi algorithm** (log space; zero
probabilities allowed; ties: the smaller state index wins, for predecessors and for the final state), and report
the maximal runs of positions whose state is an **island state**: a state whose name ends with `+`.

The classic model (Durbin et al.) has **eight** states `A+ C+ G+ T+ A- C- G- T-`. Each state emits its own base
with probability 1, so the hidden path is fully determined by the sequence except for the `+`/`-` label, and the
transitions inside the `+` group follow the dinucleotide frequencies of real CpG islands. A two-state model with
`+` and `-` states and GC-rich emissions works with the same code.

**Input:** an HMM in the module's format (`S` and the alphabet; state names; initial probabilities; transitions;
emissions) followed by the DNA sequence.
**Output:** one line `start end` (1-based, inclusive) per island in order, then `islands: N total: T` with the
number of islands and the number of positions inside them.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int S;
    std::string alphabet;
    std::cin >> S >> alphabet;
}
```

```cpp solution
#include <cmath>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

int main() {
    int S;
    std::string alphabet;
    std::cin >> S >> alphabet;
    std::size_t n = static_cast<std::size_t>(S), K = alphabet.size();
    std::vector<std::string> names(n);
    for (auto& nm : names) std::cin >> nm;
    std::vector<double> init(n);
    std::vector<std::vector<double>> a(n, std::vector<double>(n)), e(n, std::vector<double>(K));
    for (auto& x : init) std::cin >> x, x = std::log(x);
    for (auto& row : a)
        for (auto& x : row) std::cin >> x, x = std::log(x);
    for (auto& row : e)
        for (auto& x : row) std::cin >> x, x = std::log(x);
    std::string x;
    std::cin >> x;
    std::size_t L = x.size();
    std::vector<std::vector<double>> v(L, std::vector<double>(n));
    std::vector<std::vector<std::size_t>> ptr(L, std::vector<std::size_t>(n, 0));
    for (std::size_t k = 0; k < n; ++k) v[0][k] = init[k] + e[k][alphabet.find(x[0])];
    for (std::size_t i = 1; i < L; ++i) {
        std::size_t sym = alphabet.find(x[i]);
        for (std::size_t k = 0; k < n; ++k) {
            std::size_t best = 0;
            double score = v[i - 1][0] + a[0][k];
            for (std::size_t l = 1; l < n; ++l)
                if (v[i - 1][l] + a[l][k] > score) {
                    score = v[i - 1][l] + a[l][k];
                    best = l;
                }
            v[i][k] = score + e[k][sym];
            ptr[i][k] = best;
        }
    }
    std::vector<bool> island(L);
    std::size_t k = 0;
    for (std::size_t l = 1; l < n; ++l)
        if (v[L - 1][l] > v[L - 1][k]) k = l;
    for (std::size_t i = L; i-- > 0;) {
        island[i] = names[k].back() == '+';
        if (i > 0) k = ptr[i][k];
    }
    std::size_t count = 0, total = 0;
    for (std::size_t i = 0; i < L;) {
        if (!island[i]) {
            ++i;
            continue;
        }
        std::size_t j = i;
        while (j < L && island[j]) ++j;
        std::printf("%zu %zu\n", i + 1, j);
        ++count;
        total += j - i;
        i = j;
    }
    std::printf("islands: %zu total: %zu\n", count, total);
}
```

```hint
This is your Viterbi decoder from the lesson plus a pass over the decoded path. Store the decoded path as a vector
of booleans "is island", then scan it for maximal runs.
```

```hint
Emission probabilities of 0 become `-inf` in log space. In the eight-state model most of them are: for each base
only two states can emit it. `-inf` plus anything is `-inf`, and comparisons with `-inf` work, so no special case
is needed in Viterbi (only log-sum-exp needs one).
```

```hint
The sequence is several hundred bases long. In plain probabilities the path probability underflows to 0 within a
few hundred steps, so log space is not optional.
```

```stdin
8 ACGT
A+ C+ G+ T+ A- C- G- T-
0.125 0.125 0.125 0.125 0.125 0.125 0.125 0.125
0.17964 0.273452 0.425148 0.11976 0.0006 0.00041 0.00057 0.00042
0.170658 0.366266 0.273452 0.187624 0.000644 0.000596 0.000156 0.000604
0.160678 0.338322 0.37425 0.12475 0.000496 0.000492 0.000596 0.000416
0.078842 0.35429 0.383232 0.181636 0.000354 0.000478 0.000584 0.000584
0.00009 0.000137 0.000213 0.00006 0.29985 0.2048975 0.2848575 0.209895
0.0000855 0.0001835 0.000137 0.000094 0.321839 0.297851 0.077961 0.301849
0.0000805 0.0001695 0.0001875 0.0000625 0.247876 0.245877 0.297851 0.207896
0.0000395 0.0001775 0.000192 0.000091 0.1769115 0.2388805 0.291854 0.291854
1 0 0 0
0 1 0 0
0 0 1 0
0 0 0 1
1 0 0 0
0 1 0 0
0 0 1 0
0 0 0 1
GGTTTTACTGTACAGGAAATTATAGAATCATTCTGGATGTTCCAAACCAGCATGCCTATAGTAGCCAAATCTTTCCCTAGTTATACCTCTGCAAAAGTAATGCAGTGCATACTAGTGGACATCCTTTGCTGCCACTTGGCAAGTCTTGGGCTCCTGCTGGAGCGCTGTCGGTCTTGTTGGATTGGGGAGGGCGGGGAACGAGGACAAACAAACCCCATACGGGGGTGCCCTCCACGGCACCCAAGGCCTGCTGCTGCGCTCGGCCATCTCAGTCAACCGCCAGGGCCTGGTTAACGGGACGGAAGGAGCCGGGTGGGCGGTGGCAGGGCCAGTTGCGAGCAATCCACCAAGGATTGCCCGACGGGCGACGAAGCCGTCCGGTGGCCAGGAACTCTGAGAAGATGCTAGAATGAATGTAGCACCCCATGTGTGGGGCAAAATGGACTGCCAAACCTAAAAAACATCTGGCTAGCGGAAAAACTCACAGGAAGTGCTAAGCAGTGCAATGTAAACAACAAATCCCCACAGTGTCAGCCCGGTCCTCACAGTCAAAACCAAGACGTTAGCGACTCAAGGAACAGGCCAGCAGGAATTGCTAGACCAGCTCGGAGCCCCCGCAGAGCAAGGCATCGCCCTCCGGCGGGTAGCACTAAAGTCTCGTGTCAGGACAACCCTCTTTGGGTCCGGCAACCTTCTCTAGGTTGTTGAGTCTGCACAGTTGCAGGGCTCAAGTAGGAAGTTTGCCTCAGT
```

```expected
148 386
islands: 1 total: 239
```

```stdin
2 ACGT
island+ background-
0.5 0.5
0.98 0.02
0.01 0.99
0.1 0.4 0.4 0.1
0.3 0.2 0.2 0.3
ATTATAACGCGGCGCCGCGGGCGCTATAATATTAACGCCGCGGCATTA
```

```expected
8 24
islands: 1 total: 17
```

```stdin
8 ACGT
A+ C+ G+ T+ A- C- G- T-
0.125 0.125 0.125 0.125 0.125 0.125 0.125 0.125
0.17964 0.273452 0.425148 0.11976 0.0006 0.00041 0.00057 0.00042
0.170658 0.366266 0.273452 0.187624 0.000644 0.000596 0.000156 0.000604
0.160678 0.338322 0.37425 0.12475 0.000496 0.000492 0.000596 0.000416
0.078842 0.35429 0.383232 0.181636 0.000354 0.000478 0.000584 0.000584
0.00009 0.000137 0.000213 0.00006 0.29985 0.2048975 0.2848575 0.209895
0.0000855 0.0001835 0.000137 0.000094 0.321839 0.297851 0.077961 0.301849
0.0000805 0.0001695 0.0001875 0.0000625 0.247876 0.245877 0.297851 0.207896
0.0000395 0.0001775 0.000192 0.000091 0.1769115 0.2388805 0.291854 0.291854
1 0 0 0
0 1 0 0
0 0 1 0
0 0 0 1
1 0 0 0
0 1 0 0
0 0 1 0
0 0 0 1
CCCAAATGCACCCTCCTGGCTTGATCTAAAATGATGGAGATGGCCTGAGGCCGGGCCAGTTTGCTCAAAAGCGATTATAATCTGTAGCAAGAGGGATGAGATCGAACCGGAGTTTTACCAAATTCAGGGGATGTGAAAAAGTGTGTTGTGCCCCAAAACTCGACTTTCATCTGACCCTCCCTGGCGGGATGAACTTTGTTCTCTGAAACCATGACAAAAGCATAAAACGCCACTATTAATTAAATCTTATTGCATAGAGATCATAGAAGCACAGAAGAAAACGCGCTGGGCCTTTTCATT
```

```expected hidden
islands: 0 total: 0
```

```stdin
2 ACGT
island+ background-
0.5 0.5
0.9 0.1
0.1 0.9
0.05 0.45 0.45 0.05
0.25 0.25 0.25 0.25
GCGCGC
```

```expected hidden
1 6
islands: 1 total: 6
```
:::

:::exercise Fixation under selection and drift {hard}
Estimate how often a beneficial allele fixes when drift and selection act together, with a Wright–Fisher
simulation that uses **integer** fitnesses.

For each replicate, start with `i = i0` copies of `A` among `M = 2N`. Each generation:

- `num = i²·wAA + i·(M - i)·wAa` and `den = i²·wAA + 2·i·(M - i)·wAa + (M - i)²·waa` (use `std::uint64_t`),
- each of the `M` new copies calls `next()` once, in order, and is `A` when `next() % den < num`,
- the replicate stops when `i` is `0` (lost), `M` (fixed), or after `T` generations (still segregating).

Run the `R` replicates one after another with a **single** generator seeded once with `seed`.

**Input:** `N i0 wAA wAa waa R seed T` (fitnesses are positive integers, `1 <= i0 < 2N`).
**Output:** five lines:
1. `fixed: F lost: L segregating: S`
2. `P(fix) = X` with `X = F / R`, 4 decimals,
3. `mean time to fixation: X` (2 decimals, over fixed replicates) or `mean time to fixation: NA` if `F = 0`,
4. `mean time to loss: X` likewise,
5. `neutral expectation: X`, the neutral fixation probability `i0 / (2N)` with 4 decimals, for comparison.

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t N, i0, wAA, wAa, waa, R, seed, T;
    std::cin >> N >> i0 >> wAA >> wAa >> waa >> R >> seed >> T;
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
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
    std::uint64_t N, i0, wAA, wAa, waa, R, seed, T;
    std::cin >> N >> i0 >> wAA >> wAa >> waa >> R >> seed >> T;
    const std::uint64_t M = 2 * N;
    SplitMix64 rng{seed};
    std::uint64_t fixed = 0, lost = 0, seg = 0, fixTime = 0, lossTime = 0;
    for (std::uint64_t r = 0; r < R; ++r) {
        std::uint64_t i = i0, t = 0;
        while (i > 0 && i < M && t < T) {
            std::uint64_t j = M - i;
            std::uint64_t num = i * i * wAA + i * j * wAa;
            std::uint64_t den = i * i * wAA + 2 * i * j * wAa + j * j * waa;
            std::uint64_t next = 0;
            for (std::uint64_t k = 0; k < M; ++k)
                if (rng.next() % den < num) ++next;
            i = next;
            ++t;
        }
        if (i == M) ++fixed, fixTime += t;
        else if (i == 0) ++lost, lossTime += t;
        else ++seg;
    }
    std::printf("fixed: %llu lost: %llu segregating: %llu\n", static_cast<unsigned long long>(fixed),
                static_cast<unsigned long long>(lost), static_cast<unsigned long long>(seg));
    std::printf("P(fix) = %.4f\n", static_cast<double>(fixed) / static_cast<double>(R));
    if (fixed) std::printf("mean time to fixation: %.2f\n", static_cast<double>(fixTime) / static_cast<double>(fixed));
    else std::printf("mean time to fixation: NA\n");
    if (lost) std::printf("mean time to loss: %.2f\n", static_cast<double>(lossTime) / static_cast<double>(lost));
    else std::printf("mean time to loss: NA\n");
    std::printf("neutral expectation: %.4f\n", static_cast<double>(i0) / static_cast<double>(M));
}
```

```hint
Compute `num` and `den` from the **old** count `i` once per generation, then draw all `M` new copies against them.
With `N <= 200` and fitnesses up to a few hundred, `den` stays far below 2^64.
```

```hint
Don't reseed between replicates: replicate 2 continues the same stream of `next()` values.
```

```hint
With equal fitnesses, `num / den` simplifies to `i / M`, and the simulation is neutral (but it still consumes the
same random numbers in the same way as the selection version, so the numbers differ from the drift lesson's rule).
```

```stdin
20 2 110 105 100 200 1 100000
```

```expected
fixed: 39 lost: 161 segregating: 0
P(fix) = 0.1950
mean time to fixation: 64.31
mean time to loss: 7.94
neutral expectation: 0.0500
```

```stdin
10 10 1 1 1 100 2024 100000
```

```expected
fixed: 52 lost: 48 segregating: 0
P(fix) = 0.5200
mean time to fixation: 32.98
mean time to loss: 26.94
neutral expectation: 0.5000
```

```stdin
50 1 102 101 100 300 7 100000
```

```expected hidden
fixed: 4 lost: 296 segregating: 0
P(fix) = 0.0133
mean time to fixation: 113.00
mean time to loss: 9.84
neutral expectation: 0.0100
```

```stdin
5 5 100 150 100 20 99 30
```

```expected hidden
fixed: 9 lost: 9 segregating: 2
P(fix) = 0.4500
mean time to fixation: 12.67
mean time to loss: 16.67
neutral expectation: 0.5000
```
:::

:::exercise Hardy-Weinberg QC scan {hard}
Genotyping pipelines check every SNP for Hardy–Weinberg equilibrium and flag outliers, which are usually technical
artifacts. Write that QC step.

Each genotype is two letters (`AG`, `GA` and so on; order doesn't matter), or `NN` for a missing call, which is
ignored. For each locus:

- If the called genotypes contain one allele only, print `<name> monomorphic`. If they contain more than two,
  print `<name> multiallelic`. If there are no calls at all, print `<name> no calls`.
- Otherwise let the **major** allele be the more frequent one (ties: alphabetically first) and the **minor** the
  other; `n` the number of called individuals; `maf` the minor allele frequency; `Hobs` the fraction of called
  individuals that are heterozygous; `Hexp = 2pq`; `chi2` the Hardy–Weinberg chi-square statistic of the lesson
  (expected counts `n·p²`, `2·n·p·q`, `n·q²`); and the p-value of a chi-square with 1 degree of freedom, which is
  `p = erfc(sqrt(chi2 / 2))` (`std::erfc` in `<cmath>`).
- The locus **fails** if `p < 0.05 / m`, where `m` is the number of loci in the file (Bonferroni correction for
  testing many loci); otherwise it passes.

**Input:** `m` and `N` (loci and individuals), then `m` lines: a locus name followed by `N` genotypes.
**Output:** one line per locus, in input order:
`<name> <major>/<minor> n=<n> maf=<X> Hobs=<X> Hexp=<X> chi2=<X> p=<P> <PASS|FAIL>`, with `maf`, `Hobs`,
`Hexp` and `chi2` printed with 4 decimals and `p` with `printf("%.3e")`, or one of the special lines above. Then a
final line `failed: F of m`.

```cpp starter
#include <cmath>
#include <iostream>
#include <string>

int main() {
    int m, N;
    std::cin >> m >> N;
}
```

```cpp solution
#include <cmath>
#include <cstdio>
#include <iostream>
#include <iterator>
#include <map>
#include <string>
#include <vector>

int main() {
    int m, N;
    std::cin >> m >> N;
    int failed = 0;
    for (int l = 0; l < m; ++l) {
        std::string name;
        std::cin >> name;
        std::map<char, long long> alleles;
        long long n = 0, het = 0;
        std::vector<std::string> calls;
        for (int i = 0; i < N; ++i) {
            std::string g;
            std::cin >> g;
            if (g == "NN") continue;
            ++n;
            ++alleles[g[0]];
            ++alleles[g[1]];
            if (g[0] != g[1]) ++het;
            calls.push_back(g);
        }
        if (n == 0) { std::printf("%s no calls\n", name.c_str()); continue; }
        if (alleles.size() == 1) { std::printf("%s monomorphic\n", name.c_str()); continue; }
        if (alleles.size() > 2) { std::printf("%s multiallelic\n", name.c_str()); continue; }
        auto it = alleles.begin();
        char a = it->first, b = std::next(it)->first;          // a < b alphabetically
        char major = alleles[a] >= alleles[b] ? a : b, minor = major == a ? b : a;
        double p = static_cast<double>(alleles[major]) / (2.0 * static_cast<double>(n)), q = 1.0 - p;
        long long homMajor = 0, homMinor = 0;
        for (const auto& g : calls) {
            if (g[0] == g[1] && g[0] == major) ++homMajor;
            if (g[0] == g[1] && g[0] == minor) ++homMinor;
        }
        double dn = static_cast<double>(n);
        double O[3] = {static_cast<double>(homMajor), static_cast<double>(het), static_cast<double>(homMinor)};
        double E[3] = {dn * p * p, 2.0 * dn * p * q, dn * q * q};
        double chi2 = 0;
        for (int k = 0; k < 3; ++k) chi2 += (O[k] - E[k]) * (O[k] - E[k]) / E[k];
        double pval = std::erfc(std::sqrt(chi2 / 2.0));
        bool fail = pval < 0.05 / m;
        failed += fail;
        std::printf("%s %c/%c n=%lld maf=%.4f Hobs=%.4f Hexp=%.4f chi2=%.4f p=%.3e %s\n", name.c_str(), major, minor, n, q,
                    static_cast<double>(het) / dn, 2.0 * p * q, chi2, pval, fail ? "FAIL" : "PASS");
    }
    std::printf("failed: %d of %d\n", failed, m);
}
```

```hint
Count alleles in a `std::map<char, long long>` while reading: its size tells you right away whether the locus is
monomorphic, biallelic or multiallelic.
```

```hint
The chi-square distribution with 1 degree of freedom is the square of a standard normal, so its upper tail is
`P(|Z| > sqrt(chi2)) = erfc(sqrt(chi2 / 2))`. For `chi2 = 3.841` that gives `0.05`.
```

```hint
Bonferroni uses the number of **loci in the file**, including the monomorphic and multiallelic ones.
```

```stdin
4 12
rs101 AA AG GA GG AA AG AA AA AG GG AG AG
rs102 CC CC CC CC CC CC NN CC CC CC CC CC
rs103 AT AT TA AT AT AT AT AT AT AT AT AT
rs104 AC AG CC AA AC GG AA AC CC AA AG AC
```

```expected
rs101 A/G n=12 maf=0.4167 Hobs=0.5000 Hexp=0.4861 chi2=0.0098 p=9.212e-01 PASS
rs102 monomorphic
rs103 A/T n=12 maf=0.5000 Hobs=1.0000 Hexp=0.5000 chi2=12.0000 p=5.320e-04 FAIL
rs104 multiallelic
failed: 1 of 4
```

```stdin
2 10
snpA CT CT CC TT CT CC CC CT CT TT
snpB GG GG GG GG AG GG GG GG GG GG
```

```expected
snpA C/T n=10 maf=0.4500 Hobs=0.5000 Hexp=0.4950 chi2=0.0010 p=9.745e-01 PASS
snpB G/A n=10 maf=0.0500 Hobs=0.1000 Hexp=0.0950 chi2=0.0277 p=8.678e-01 PASS
failed: 0 of 2
```

```stdin
3 8
x1 NN NN NN NN NN NN NN NN
x2 AG AG AG AG AA GG NN NN
x3 AA AA AA AA GG GG GG GG
```

```expected hidden
x1 no calls
x2 A/G n=6 maf=0.5000 Hobs=0.6667 Hexp=0.5000 chi2=0.6667 p=4.142e-01 PASS
x3 A/G n=8 maf=0.5000 Hobs=0.0000 Hexp=0.5000 chi2=8.0000 p=4.678e-03 FAIL
failed: 1 of 3
```
:::

:::exercise Posterior segmentation {hard}
Compare the two decodings of an HMM on the same sequence and report the segments each one assigns to a target
state.

- **Viterbi path:** log space, ties to the smaller state index (as in the lesson).
- **Posterior path:** at each position the state with the largest posterior probability `P(π_i = k | x)` from the
  scaled forward–backward algorithm (ties to the smaller index). All parameters are strictly positive.
- A **segment** is a maximal run of positions decoded as the target state.

**Input:** an HMM in the module's format, then the observed sequence, then the name of the target state.
**Output:**
1. `log P(x) = X` (the forward log-likelihood, 6 decimals),
2. `viterbi:` followed by the target segments as ` start-end` (1-based, inclusive), or ` none`,
3. `posterior:` likewise for the posterior path,
4. `disagree: D`, the number of positions where the two paths differ.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int S;
    std::string alphabet;
    std::cin >> S >> alphabet;
}
```

```cpp solution
#include <cmath>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

std::string segments(const std::vector<std::size_t>& path, std::size_t target) {
    std::string out;
    for (std::size_t i = 0; i < path.size();) {
        if (path[i] != target) { ++i; continue; }
        std::size_t j = i;
        while (j < path.size() && path[j] == target) ++j;
        out += " " + std::to_string(i + 1) + "-" + std::to_string(j);
        i = j;
    }
    return out.empty() ? " none" : out;
}

int main() {
    int S;
    std::string alphabet;
    std::cin >> S >> alphabet;
    std::size_t n = static_cast<std::size_t>(S), K = alphabet.size();
    std::vector<std::string> names(n);
    for (auto& nm : names) std::cin >> nm;
    std::vector<double> init(n);
    std::vector<std::vector<double>> a(n, std::vector<double>(n)), e(n, std::vector<double>(K));
    for (auto& x : init) std::cin >> x;
    for (auto& row : a)
        for (auto& x : row) std::cin >> x;
    for (auto& row : e)
        for (auto& x : row) std::cin >> x;
    std::string x, targetName;
    std::cin >> x >> targetName;
    std::size_t target = 0;
    for (std::size_t k = 0; k < n; ++k)
        if (names[k] == targetName) target = k;
    std::size_t L = x.size();
    auto em = [&](std::size_t k, std::size_t i) { return e[k][alphabet.find(x[i])]; };

    // Viterbi in log space
    std::vector<std::vector<double>> v(L, std::vector<double>(n));
    std::vector<std::vector<std::size_t>> ptr(L, std::vector<std::size_t>(n, 0));
    for (std::size_t k = 0; k < n; ++k) v[0][k] = std::log(init[k]) + std::log(em(k, 0));
    for (std::size_t i = 1; i < L; ++i)
        for (std::size_t k = 0; k < n; ++k) {
            std::size_t best = 0;
            double score = v[i - 1][0] + std::log(a[0][k]);
            for (std::size_t l = 1; l < n; ++l)
                if (v[i - 1][l] + std::log(a[l][k]) > score) {
                    score = v[i - 1][l] + std::log(a[l][k]);
                    best = l;
                }
            v[i][k] = score + std::log(em(k, i));
            ptr[i][k] = best;
        }
    std::vector<std::size_t> vit(L);
    std::size_t k = 0;
    for (std::size_t l = 1; l < n; ++l)
        if (v[L - 1][l] > v[L - 1][k]) k = l;
    for (std::size_t i = L; i-- > 0;) {
        vit[i] = k;
        if (i > 0) k = ptr[i][k];
    }

    // scaled forward-backward
    std::vector<std::vector<double>> f(L, std::vector<double>(n)), b(L, std::vector<double>(n, 1.0));
    std::vector<double> c(L);
    double loglik = 0;
    for (std::size_t i = 0; i < L; ++i) {
        for (std::size_t s = 0; s < n; ++s) {
            if (i == 0) f[i][s] = init[s] * em(s, 0);
            else {
                double sum = 0;
                for (std::size_t l = 0; l < n; ++l) sum += f[i - 1][l] * a[l][s];
                f[i][s] = em(s, i) * sum;
            }
        }
        c[i] = 0;
        for (double val : f[i]) c[i] += val;
        for (double& val : f[i]) val /= c[i];
        loglik += std::log(c[i]);
    }
    for (std::size_t i = L - 1; i-- > 0;)
        for (std::size_t s = 0; s < n; ++s) {
            double sum = 0;
            for (std::size_t l = 0; l < n; ++l) sum += a[s][l] * em(l, i + 1) * b[i + 1][l];
            b[i][s] = sum / c[i + 1];
        }
    std::vector<std::size_t> post(L);
    std::size_t disagree = 0;
    for (std::size_t i = 0; i < L; ++i) {
        std::size_t best = 0;
        for (std::size_t s = 1; s < n; ++s)
            if (f[i][s] * b[i][s] > f[i][best] * b[i][best]) best = s;
        post[i] = best;
        disagree += post[i] != vit[i];
    }
    std::printf("log P(x) = %.6f\nviterbi:%s\nposterior:%s\ndisagree: %zu\n", loglik, segments(vit, target).c_str(),
                segments(post, target).c_str(), disagree);
}
```

```hint
Write the run-length scan once, as a function from a path (vector of state indices) and a target state to the
output text, and call it for both paths.
```

```hint
With scaling, `log P(x)` is the sum of the logarithms of the scale factors `c_i`, so the forward pass gives you the
likelihood for free.
```

```stdin
2 123456
F L
0.5 0.5
0.95 0.05
0.10 0.90
0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667
0.1 0.1 0.1 0.1 0.1 0.5
616544356513342246666466556466636666664665654216231211162461
L
```

```expected
log P(x) = -95.888466
viterbi: 18-43
posterior: 1-2 18-43
disagree: 2
```

```stdin
2 123456
F L
0.5 0.5
0.95 0.05
0.10 0.90
0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667
0.1 0.1 0.1 0.1 0.1 0.5
1534165326162132226461565264152534431634
L
```

```expected
log P(x) = -72.843654
viterbi: none
posterior: none
disagree: 0
```

```stdin
3 ACGT
low mid high
0.4 0.3 0.3
0.8 0.1 0.1
0.1 0.8 0.1
0.1 0.1 0.8
0.4 0.1 0.1 0.4
0.25 0.25 0.25 0.25
0.05 0.45 0.45 0.05
ATATTGCGCGGCATACGTAGCGGCCGCATATTA
high
```

```expected hidden
log P(x) = -42.299630
viterbi: 6-12 20-27
posterior: 6-12 20-27
disagree: 4
```

```stdin
2 123456
F L
0.5 0.5
0.95 0.05
0.10 0.90
0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667 0.16666666666666667
0.1 0.1 0.1 0.1 0.1 0.5
2341266444552655336164434566666636153645664424126566653663144551536444642525266362452551533616566633456661243423342654123511612342151355333341366214551151611565555142253316555361632225356332215565665366226346124132642166524264354424624421552645243115235434255644666166216666134256655651115325253415323121353133415562535612166562621365663525535352466316412142356625121366456666315426326666666632541235131564464363614156623112314625442464532564664566435136664464331246521562226252663332416645435335466226615664123366236435665161446564466361344565632513524436151362421141346421456232266213532232455234353255456626656352665153241222412246326636426515342346666422464461666626153662246555252144134544251436
L
```

```expected hidden
log P(x) = -1232.954638
viterbi: 27-57 263-274 369-392 652-675
posterior: 26-42 49-57 92-105 195-204 261-275 324-336 369-392 441-449 453-457 498-508 513-526 528-537 607-614 617-617 637-640 652-675
disagree: 109
```
:::

:::exercise A reproducible Gibbs sampler {hard}
Implement a Gibbs sampler for motif finding with exact integer arithmetic and a specified random stream, so that
every correct program finds the same motifs.

Notation: `t` sequences, motif length `k`, sequence `i` has `n_i - k + 1` possible motif positions. The **score** of
a motif set is the lesson's `Σ_j (t - max count)`. One splitmix64 generator, seeded once, is used for everything,
in exactly this order:

1. `best` starts empty with score "infinity".
2. For each restart `r = 1..R`:
   - For each sequence `i = 0..t-1` in order: its motif position is `next() % (n_i - k + 1)`. If the score of this
     motif set is strictly lower than the best, it becomes the best.
   - Repeat `N` times:
     - `i = next() % t`.
     - Build the count profile of the **other** `t - 1` motifs, with a pseudocount of 1 in every cell.
     - The weight of position `p` of sequence `i` is the product over `j` of the count of its letter
       `seq_i[p + j]` in column `j`.
     - Let `W` be the sum of the weights and `x = next() % W`. The new position is the smallest `p` such that the
       sum of the weights of positions `0..p` is **greater than** `x`.
     - Update motif `i`. If the score is strictly lower than the best, the current motif set becomes the best.

**Input:** `k t N R seed`, then `t` sequences (letters `ACGT`, each at least `k` long). With `t <= 10` and
`k <= 10`, all weights fit easily in `std::uint64_t`.
**Output:** the best motifs, one per line in sequence order, then `score: S`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::size_t k, t;
    int N, R;
    std::uint64_t seed;
    std::cin >> k >> t >> N >> R >> seed;
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <cstdint>
#include <iostream>
#include <limits>
#include <string>
#include <vector>

struct SplitMix64 {
    std::uint64_t state;
    std::uint64_t next() {
        std::uint64_t z = (state += 0x9E3779B97F4A7C15ULL);
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        return z ^ (z >> 31);
    }
};

const std::string BASES = "ACGT";

std::size_t score(const std::vector<std::string>& dna, const std::vector<std::size_t>& pos, std::size_t k) {
    std::size_t s = 0;
    for (std::size_t j = 0; j < k; ++j) {
        std::array<std::size_t, 4> c{};
        for (std::size_t i = 0; i < dna.size(); ++i) ++c[BASES.find(dna[i][pos[i] + j])];
        std::size_t mx = 0;
        for (auto v : c) mx = std::max(mx, v);
        s += dna.size() - mx;
    }
    return s;
}

int main() {
    std::size_t k, t;
    int N, R;
    std::uint64_t seed;
    std::cin >> k >> t >> N >> R >> seed;
    std::vector<std::string> dna(t);
    for (auto& s : dna) std::cin >> s;
    SplitMix64 rng{seed};
    std::vector<std::size_t> pos(t), bestPos;
    std::size_t bestScore = std::numeric_limits<std::size_t>::max();
    auto consider = [&] {
        std::size_t sc = score(dna, pos, k);
        if (sc < bestScore) {
            bestScore = sc;
            bestPos = pos;
        }
    };
    for (int r = 0; r < R; ++r) {
        for (std::size_t i = 0; i < t; ++i) pos[i] = static_cast<std::size_t>(rng.next() % (dna[i].size() - k + 1));
        consider();
        for (int step = 0; step < N; ++step) {
            std::size_t i = static_cast<std::size_t>(rng.next() % t);
            std::vector<std::array<std::uint64_t, 4>> cnt(k, {1, 1, 1, 1});
            for (std::size_t o = 0; o < t; ++o)
                if (o != i)
                    for (std::size_t j = 0; j < k; ++j) ++cnt[j][BASES.find(dna[o][pos[o] + j])];
            std::size_t positions = dna[i].size() - k + 1;
            std::vector<std::uint64_t> w(positions, 1);
            std::uint64_t W = 0;
            for (std::size_t p = 0; p < positions; ++p) {
                for (std::size_t j = 0; j < k; ++j) w[p] *= cnt[j][BASES.find(dna[i][p + j])];
                W += w[p];
            }
            std::uint64_t x = rng.next() % W, run = 0;
            std::size_t chosen = 0;
            for (std::size_t p = 0; p < positions; ++p) {
                run += w[p];
                if (run > x) {
                    chosen = p;
                    break;
                }
            }
            pos[i] = chosen;
            consider();
        }
    }
    for (std::size_t i = 0; i < t; ++i) std::cout << dna[i].substr(bestPos[i], k) << '\n';
    std::cout << "score: " << bestScore << '\n';
}
```

```hint
Keep the motifs as **positions**, one per sequence; the motif strings are just `substr(pos[i], k)`. That makes the
update of one motif an assignment.
```

```hint
The random stream is shared by everything, so the order of `next()` calls matters: all `t` initial positions of a
restart come first, then for every step one call for `i` and one for `x`.
```

```hint
Sampling with integer weights: draw `x` in `[0, W)`, then walk the positions accumulating weights until the running
sum exceeds `x`. Position `p` is chosen with probability exactly `w_p / W` (up to the tiny bias of `%`).
```

```stdin
8 6 200 5 42
ATATCACCGTTGCGCTTCAAATGCCGTGCC
CCCTAAACGTTGCATAGGGGTTGCAGCGAC
GATGGCATCGTTAAGACGTTGCCATGGTAA
GTTGCAATGTCACAACACGCTGCAGTGCGA
TCAATCACGTTCCAGAATGGCTGCTATTCC
GACACTTTGCTAATCGTAAGATGTTGCACC
```

```expected
CCGTTGCG
ACGTTGCA
ACGTTGCC
ACGCTGCA
ACGTTCCA
ATGTTGCA
score: 6
```

```stdin
5 5 100 3 7
GGCCCAGGATTCATCCTCGGAAGTC
GATTCACGAATAAGTAGATCCTTCT
ATCATTCTATACGAATGTAATCAAC
AATTCCACCCAACTTTGATTGGGTC
ACAAACATCATGTTTGATTTGGCGG
```

```expected
GGATT
TAAGT
TCATT
TGATT
TGATT
score: 4
```

```stdin
3 2 0 1 5
ACGTACGT
TTTTTTTT
```

```expected hidden
GTA
TTT
score: 2
```

```stdin
4 3 50 2 123
AAAAAAAA
AAAAAAAA
AAAAAAAA
```

```expected hidden
AAAA
AAAA
AAAA
score: 0
```
:::
