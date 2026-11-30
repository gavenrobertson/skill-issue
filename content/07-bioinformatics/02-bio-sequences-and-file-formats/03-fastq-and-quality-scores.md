---
title: FASTQ and Quality Scores
summary: The 4-line FASTQ record, Phred quality scores and the Phred+33 encoding, error probabilities and expected errors, and the standard algorithms for trimming and filtering reads.
---

## The FASTQ format

Sequencing machines report not just bases but how sure they are about each one. **FASTQ** stores
both. Every record is exactly **four lines**:

```
@SRR001666.1 071112_SLXA-EAS1_s_7:5:1:817:345 length=36
GGGTGATGGCCGCTGCCGATGGCGTCAAATCCCACC
+
IIIIIIIIIIIIIIIIIIIIIIIIIIIIII9IG9IC
```

1. `@` followed by the read ID and an optional description (same rules as a FASTA header);
2. the bases;
3. a separator line starting with `+`, optionally repeating the ID;
4. the **quality string**, one character per base, so it has **exactly the same length** as line 2.

> **Pitfall:** Don't find records by looking for lines that start with `@`. The quality alphabet
> includes `@` (it encodes Q31), so a quality line can start with `@` too. Read strictly four lines at
> a time. (The format technically allows wrapped sequence and quality lines, but practically every
> tool writes, and many tools only accept, the 4-line form.)

## Phred quality scores

The quality of a base is a **Phred score** `Q`, defined from the probability `P` that the base call is
wrong:

```
Q = −10 · log10(P)          P = 10^(−Q / 10)
```

| Q | Error probability | Accuracy |
| --- | --- | --- |
| 10 | 1 in 10 | 90% |
| 20 | 1 in 100 | 99% |
| 30 | 1 in 1,000 | 99.9% |
| 40 | 1 in 10,000 | 99.99% |

The logarithmic scale makes quality easy to reason about: every 10 points means 10× fewer errors. "Q30"
is the usual benchmark; a run report saying "92% ≥ Q30" means 92% of bases have an error probability of
at most 0.1%.

## Phred+33 encoding

To fit each score in one printable character, FASTQ stores `Q` as the character with ASCII code
`Q + 33`. This is **Phred+33** (also "Sanger" encoding), used by all current instruments:

```
character  !  "  #  ...  +   ...  5   ...  ?   @   A   ...  I
ASCII      33 34 35      43       53       63  64  65       73
Q          0  1  2       10       20       30  31  32       40
```

So decoding is a subtraction: `int q = c - 33;`. Older Illumina pipelines (versions 1.3 to 1.7) used
**Phred+64**; if a file contains characters below `;` (ASCII 59), it can't be Phred+64. Modern Illumina
instruments also **bin** qualities into a few values (for example 2, 12, 23 and 37) to compress better.

```cpp run
#include <cmath>
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    const std::string qual = "II5?+#";
    double expected_errors = 0;
    for (char c : qual) {
        int q = c - 33;
        double p = std::pow(10.0, -q / 10.0);
        expected_errors += p;
        std::cout << c << " -> Q" << std::setw(2) << q << "  P(error) = " << std::setprecision(4) << p << '\n';
    }
    std::cout << "expected errors in this read: " << std::fixed << std::setprecision(4) << expected_errors << '\n';
}
```

```output
I -> Q40  P(error) = 0.0001
I -> Q40  P(error) = 0.0001
5 -> Q20  P(error) = 0.01
? -> Q30  P(error) = 0.001
+ -> Q10  P(error) = 0.1
# -> Q 2  P(error) = 0.631
expected errors in this read: 0.7422
```

> **Pitfall:** `-q / 10` with `int q` is **integer division**: `-25 / 10` is `-2`, not `-2.5`. Write
> `-q / 10.0`.

## Mean quality versus expected errors

The obvious summary of a read, its **mean Q**, is misleading because Q is logarithmic. A read with
half its bases at Q40 and half at Q0 has a mean of Q20, yet half its bases are garbage. The **expected
number of errors** `E = Σ P_i` adds up probabilities, which do average meaningfully: in the read above
the `#` (Q2) alone contributes 0.63 expected errors. Filtering reads by "at most 1 expected error" (as
VSEARCH and DADA2 do) is more principled than a mean-Q cutoff.

## Trimming

Quality typically decays toward the **3′ end** of a read (the end sequenced last). Rather than discard
a read with a bad tail, **trim** the tail. The common strategies:

- **fixed**: cut every read to the first `n` bases (crude);
- **sliding window** (Trimmomatic's `SLIDINGWINDOW`): scan from the 5′ end and cut where the mean
  quality in a window of `w` bases first drops below a threshold;
- **running sum** (BWA's `-q`, cutadapt's `-q`): the algorithm below, which is the most widely used.

The running-sum algorithm, with threshold `T` and qualities `q[0..n−1]`, scans from the 3′ end:

```
s = 0, best = 0, cut = n
for i = n-1 down to 0:
    s += T - q[i]
    if s < 0: stop
    if s > best: best = s, cut = i
keep bases [0, cut)
```

`s` is the total "badness" of the tail `[i, n)` (how far its bases fall short of `T`, minus how much
good bases exceed it). The cut is placed where the tail is worst overall, so a few good bases inside a
bad tail don't stop the trimming, while a good stretch large enough to make `s` negative does.

```cpp run
#include <iostream>
#include <string>

std::size_t trim_position(const std::string& qual, int threshold) {
    long long s = 0, best = 0;
    std::size_t cut = qual.size();
    for (std::size_t i = qual.size(); i-- > 0;) {
        s += threshold - (qual[i] - 33);
        if (s < 0) break;
        if (s > best) {
            best = s;
            cut = i;
        }
    }
    return cut;
}

int main() {
    // qualities:     40 40 40 40 40 40  5 30 10  5  2
    const std::string qual = "IIIIII&?+&#";
    const std::string seq  = "ACGTACGTACG";
    std::size_t cut = trim_position(qual, 20);
    std::cout << seq.substr(0, cut) << '\n' << qual.substr(0, cut) << '\n';
}
```

```output
ACGTAC
IIIIII
```

Walking through it from the right: the tail sums are 18, 33, 43, 33 (the Q30 base *helps*), then 48 at
index 6, the new maximum. The Q40 bases then subtract 20 each: 28, 8, −12, and the scan stops. The cut is
at index 6, keeping 6 bases. Because the maximum must be **strictly** greater, a tie keeps the cut that
was found first, the one nearer the 3′ end, so the read stays as long as possible.

Other common steps: cutting **adapter** sequences (the synthetic DNA attached to fragments, which appears
at the 3′ end when a fragment is shorter than the read), removing reads with too many `N`s, and
dropping reads that became too short after trimming.

:::quiz
What is the Phred+33 character for Q30, and what is its error probability?

- [ ] `>`, 1 in 30
- [x] `?`, 1 in 1,000
- [ ] `5`, 1 in 1,000
- [ ] `I`, 1 in 10,000

30 + 33 = 63, which is `?`. `P = 10^(−30/10) = 10⁻³`. (`5` is Q20 and `I` is Q40.)
:::

:::quiz
Two reads of length 4 have qualities Q40, Q40, Q40, Q0 and Q20, Q20, Q20, Q20. Which statements are
true?

- [x] The first read has the higher mean quality (30 versus 20).
- [x] The first read has more expected errors.
- [ ] Both have the same number of expected errors.
- [ ] The second read has an expected error count of 0.4.

Expected errors: first read 3 · 0.0001 + 1 = 1.0003 (a Q0 base is wrong with probability 1); second
read 4 · 0.01 = 0.04. The mean Q hides the one terrible base.
:::

## Exercises

:::exercise Decode a quality string {easy}
Decode a Phred+33 quality string.

**Input:** one line with a quality string (at least one character).
**Output:** line 1: the Q values separated by spaces. Line 2: `min MIN max MAX mean MEAN`, with the
mean printed with two decimals.

```cpp starter
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    std::string qual;
    std::getline(std::cin, qual);
}
```

```cpp solution
#include <algorithm>
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    std::string qual;
    std::getline(std::cin, qual);
    int lo = 1000, hi = -1;
    long long sum = 0;
    for (std::size_t i = 0; i < qual.size(); ++i) {
        int q = qual[i] - 33;
        std::cout << (i ? " " : "") << q;
        lo = std::min(lo, q);
        hi = std::max(hi, q);
        sum += q;
    }
    std::cout << '\n'
              << "min " << lo << " max " << hi << " mean " << std::fixed << std::setprecision(2)
              << static_cast<double>(sum) / static_cast<double>(qual.size()) << '\n';
}
```

```hint
`qual[i] - 33` gives the score: characters are small integers in C++.
```

```stdin
II5?+#!
```

```expected
40 40 20 30 10 2 0
min 0 max 40 mean 20.29
```

```stdin
@
```

```expected hidden
31
min 31 max 31 mean 31.00
```

```stdin
FFFF:FF,
```

```expected hidden
37 37 37 37 25 37 37 11
min 11 max 37 mean 32.25
```
:::

:::exercise Read quality report {medium}
For each read in a FASTQ file, print its ID, length, mean quality and expected number of errors.

The ID is the text after `@` up to the first space or tab. The mean quality is the average Phred score
(two decimals); the expected errors are `Σ 10^(−Q/10)` (three decimals). A read of length 0 prints
`ID 0 NA NA`.

**Input:** a FASTQ file of 4-line records.
**Output:** one line `ID LENGTH MEANQ EE` per read.

```cpp starter
#include <cmath>
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    std::string header, seq, plus, qual;
    while (std::getline(std::cin, header) && std::getline(std::cin, seq) &&
           std::getline(std::cin, plus) && std::getline(std::cin, qual)) {
    }
}
```

```cpp solution
#include <array>
#include <cmath>
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    std::array<double, 128> error_prob{};
    for (int q = 0; q < 94; ++q) error_prob[static_cast<std::size_t>(q + 33)] = std::pow(10.0, -q / 10.0);

    std::string header, seq, plus, qual;
    std::cout << std::fixed;
    while (std::getline(std::cin, header) && std::getline(std::cin, seq) &&
           std::getline(std::cin, plus) && std::getline(std::cin, qual)) {
        for (std::string* s : {&header, &seq, &plus, &qual})
            if (!s->empty() && s->back() == '\r') s->pop_back();
        std::string id = header.substr(1, header.find_first_of(" \t") - 1);
        if (qual.empty()) {
            std::cout << id << " 0 NA NA\n";
            continue;
        }
        long long sum = 0;
        double ee = 0;
        for (char c : qual) {
            sum += c - 33;
            ee += error_prob[static_cast<unsigned char>(c) & 127];
        }
        std::cout << id << ' ' << qual.size() << ' ' << std::setprecision(2)
                  << static_cast<double>(sum) / static_cast<double>(qual.size()) << ' '
                  << std::setprecision(3) << ee << '\n';
    }
}
```

```hint
Read the four lines of a record in one loop condition, chained with `&&`, so a truncated last record
simply ends the loop.
```

```hint
Precompute `10^(−Q/10)` for all 94 possible scores once, instead of calling `std::pow` for every base.
```

```stdin
@read1 sample=A
ACGTACGTAC
+
IIIIIIIIII
@read2
ACGTACGTAC
+
IIIII+++++
@read3
NNNN
+
!!!!
```

```expected
read1 10 40.00 0.001
read2 10 25.00 0.500
read3 4 0.00 4.000
```

```stdin
@empty

+

@q
ACG
+
@5#
```

```expected hidden
empty 0 NA NA
q 3 17.67 0.642
```
:::

:::exercise Trim low-quality 3' ends {medium}
Trim every read with the running-sum algorithm from this lesson: with threshold `T`, scan from the 3′
end keeping `s += T − q`; stop as soon as `s < 0`; the cut is the index where `s` reached its
**maximum** (strictly greater than all earlier values, starting from 0); if `s` never exceeds 0, nothing
is trimmed. Keep bases `[0, cut)` of both the sequence and the quality string.

**Input:** line 1: the threshold `T`. Then a FASTQ file of 4-line records.
**Output:** the trimmed FASTQ records, all four lines each, in input order. The header line is printed
unchanged and the separator as a lone `+`. A read trimmed to length 0 is still printed (with empty
sequence and quality lines).

```cpp starter
#include <iostream>
#include <string>

int main() {
    int threshold;
    std::cin >> threshold;
    std::string header, seq, plus, qual;
    std::getline(std::cin, header);   // finish the first line
}
```

```cpp solution
#include <iostream>
#include <string>

std::size_t trim_position(const std::string& qual, int threshold) {
    long long s = 0, best = 0;
    std::size_t cut = qual.size();
    for (std::size_t i = qual.size(); i-- > 0;) {
        s += threshold - (qual[i] - 33);
        if (s < 0) break;
        if (s > best) {
            best = s;
            cut = i;
        }
    }
    return cut;
}

int main() {
    int threshold = 20;
    std::cin >> threshold;
    std::string header, seq, plus, qual;
    std::getline(std::cin, header);
    while (std::getline(std::cin, header) && std::getline(std::cin, seq) &&
           std::getline(std::cin, plus) && std::getline(std::cin, qual)) {
        for (std::string* s : {&header, &seq, &plus, &qual})
            if (!s->empty() && s->back() == '\r') s->pop_back();
        std::size_t cut = trim_position(qual, threshold);
        std::cout << header << '\n' << seq.substr(0, cut) << "\n+\n" << qual.substr(0, cut) << '\n';
    }
}
```

```hint
Loop `for (std::size_t i = n; i-- > 0;)` to go from `n − 1` down to `0` without an unsigned underflow
bug.
```

```stdin
20
@r1
ACGTACGTACG
+
IIIIII&?+&#
@r2
ACGTA
+
IIIII
```

```expected
@r1
ACGTAC
+
IIIIII
@r2
ACGTA
+
IIIII
```

```stdin
30
@all_bad
ACGT
+
####
@dip
ACGTACGTAC
+
IIII#IIII#
@mixed
AAAAACCCCCGGGGG
+
IIIII55555?????
```

```expected hidden
@all_bad

+

@dip
ACGTACGTA
+
IIII#IIII
@mixed
AAAAA
+
IIIII
```
:::
