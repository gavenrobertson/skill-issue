---
title: Genes, Mutations and Sequencing
summary: What a gene looks like (UTRs, coding sequence, exons and introns, splicing), the kinds of mutations and their effect on proteins, and what sequencing machines actually produce, from reads and error rates to coverage.
---

## Anatomy of a gene

A **gene** is a region of DNA that is transcribed into a functional RNA. For a **protein-coding gene**
the transcript has three parts, 5′ to 3′:

```
 promoter   5' UTR    coding sequence (CDS)      3' UTR
 ───────▶ ─────────[ATG ··· codons ··· TAA]──────────────
          transcribed but      translated       transcribed but
          not translated                        not translated
```

- the **promoter**, just upstream, where RNA polymerase binds (not part of the transcript);
- the **5′ untranslated region (UTR)**, from the start of the transcript up to the start codon;
- the **coding sequence (CDS)**, from `ATG` through the stop codon: the only part that becomes protein;
- the **3′ UTR**, after the stop codon.

In bacteria the CDS is one continuous piece. In eukaryotes most genes are **split**: the pre-mRNA
contains **exons**, which are kept, separated by **introns**, which are cut out by a machine called the
**spliceosome** before the mRNA leaves the nucleus. This is **splicing**:

```
pre-mRNA   [ exon 1 ]--GT·····intron·····AG--[ exon 2 ]--GT··intron··AG--[ exon 3 ]
mRNA       [ exon 1 ][ exon 2 ][ exon 3 ]
```

Almost all introns start with `GT` and end with `AG` on the coding strand (the **GT–AG rule**), a
fact that gene-prediction programs rely on. An intron can interrupt a codon: the codon is completed
by the first bases of the next exon, which is why you must join the exons **before** translating.

By choosing different subsets of exons, one gene can make several proteins (**alternative splicing**;
most human genes do this). Introns are often much longer than exons: protein-coding exons make up only
about 1 to 2% of the human genome.

> **Note:** Gene annotations (GFF/GTF files) list exons as 1-based inclusive intervals on the forward
> strand, even for genes on the minus strand. For a minus-strand gene you join the exon sequences and
> take the reverse complement of the result to get the transcript.

## Mutations

DNA copying is extremely accurate but not perfect, and DNA gets damaged. Changes in the sequence are
**mutations**; differences between individuals are **variants**.

| Kind | Example | |
| --- | --- | --- |
| **SNV**, single-nucleotide variant | `ACGT` → `ACAT` | one base replaced |
| **insertion** | `ACGT` → `ACGGT` | bases added |
| **deletion** | `ACGT` → `AT` | bases removed |
| **indel** | | an insertion or deletion |
| **structural variant** | | large rearrangements: inversions, duplications, translocations (often ≥ 50 bp) |

A **SNP** (single-nucleotide polymorphism) is an SNV that is common in a population (traditionally
present in at least 1% of people). Any two humans differ at roughly 4 to 5 million positions.

Base substitutions come in two classes. A **transition** swaps a purine for a purine (`A ↔ G`) or a
pyrimidine for a pyrimidine (`C ↔ T`); a **transversion** swaps a purine with a pyrimidine. There are
twice as many possible transversions, yet transitions are about twice as common in practice (they
are chemically easier), so the **Ts/Tv ratio** of human variants is about 2. A ratio far from that
in a variant-calling result is a classic sign of false positives.

### Effects on a protein

Inside a coding sequence, the effect depends on what happens to the codons:

| Effect | What changes | Example |
| --- | --- | --- |
| **synonymous** (silent) | the codon changes, the amino acid doesn't | `CTT` (L) → `CTC` (L) |
| **missense** | one amino acid becomes another | `GAG` (E) → `GTG` (V): the sickle-cell mutation |
| **nonsense** | an amino-acid codon becomes a stop: the protein is cut short | `TGG` (W) → `TGA` (*) |
| **stop-loss** | the stop codon becomes an amino acid: the protein runs on | `TAA` → `CAA` (Q) |
| **frameshift** | an indel whose length is not a multiple of 3: every later codon changes | `ATG·GCA·TTT·...` minus one `G` |
| **in-frame indel** | an indel of 3, 6, ... bases: amino acids added or removed | |

## What sequencing produces

A **sequencer** reads the order of bases in DNA molecules. It can't read a chromosome end to end:
the DNA is broken into fragments, and the machine outputs **reads**, the base sequences of those
fragments, each with a **quality score** for every base (how confident the machine is; next module).

| Technology | Read length | Error rate | Typical errors |
| --- | --- | --- | --- |
| Sanger (1977, capillary) | 500 to 1,000 bp | very low | used for small targets |
| Illumina (short reads) | 50 to 300 bp, usually in **pairs** | about 0.1% | mostly substitutions |
| PacBio HiFi (long reads) | 10 to 25 kb | under 0.1% | small indels |
| Oxford Nanopore (long reads) | 10 kb to over 1 Mb | about 1% (recent chemistry) | indels in long runs of one base |

Key facts for programmers:

- **Reads come from both strands.** A fragment is read from one end, and you don't know in advance
  which strand that was, so a read may match the reference or its reverse complement.
- **Paired-end reads**: Illumina reads both ends of each fragment, giving two reads from opposite
  strands a known distance apart (the *insert size*, often 300 to 500 bp).
- **Coverage** (depth) is how many reads cover a position on average:
  `c = N·L / G` for `N` reads of length `L` on a genome of size `G`. "30×" human sequencing means
  about 30 · 3.1 Gb ≈ 93 Gb of read bases.
- Reads land at random positions, so coverage is uneven. Under the **Lander–Waterman** model the
  number of reads covering a position is Poisson-distributed with mean `c`, so the expected fraction of
  the genome covered by **no** read is `e^(−c)`: at 1× that's 37%, at 10× it's 0.005%.

```cpp run
#include <cmath>
#include <iomanip>
#include <iostream>

int main() {
    std::cout << std::fixed << std::setprecision(4);
    for (double c : {1.0, 3.0, 10.0, 30.0}) {
        std::cout << "coverage " << std::setprecision(0) << c << "x: "
                  << std::setprecision(4) << 100.0 * std::exp(-c) << "% uncovered\n";
    }
}
```

```output
coverage 1x: 36.7879% uncovered
coverage 3x: 4.9787% uncovered
coverage 10x: 0.0045% uncovered
coverage 30x: 0.0000% uncovered
```

What happens next depends on the question. With a **reference genome**, reads are **aligned**
(mapped) to it (module 4 builds the alignment algorithms; module 5 the indexes that make it fast), and
differences reveal variants. Without one, the reads are **assembled** into a genome from scratch
(module 6).

:::quiz
A coding sequence has 300 bases. Which mutation changes the **most** amino acids in its protein,
assuming no new stop codon appears?

- [ ] an SNV at position 4
- [ ] deleting bases 10 to 12
- [x] deleting base 10
- [ ] an SNV at position 30

Deleting one base shifts the reading frame for every codon after it (a frameshift). Deleting three
bases removes exactly one codon here (bases 10 to 12 are codon 4), and an SNV changes at most one
amino acid.
:::

:::quiz
Which of these substitutions are **transitions**?

- [x] `A → G`
- [ ] `A → T`
- [x] `T → C`
- [ ] `G → C`

Transitions stay within a class: purine ↔ purine (A, G) or pyrimidine ↔ pyrimidine (C, T).
:::

## Exercises

:::exercise Sequencing coverage {easy}
A sequencing run produced `N` reads of length `L` on a genome of `G` bases. Print the coverage
`c = N·L / G` with two decimals, followed by `x`, and the expected number of uncovered bases
`G · e^(−c)` rounded to the nearest integer (`std::llround`).

**Input:** three integers `G N L` (`G >= 1`).
**Output:** `coverage C.CCx` on one line and `uncovered U` on the next.

```cpp starter
#include <cmath>
#include <iomanip>
#include <iostream>

int main() {
    long long G, N, L;
    std::cin >> G >> N >> L;
}
```

```cpp solution
#include <cmath>
#include <iomanip>
#include <iostream>

int main() {
    long long G, N, L;
    std::cin >> G >> N >> L;
    double c = static_cast<double>(N) * static_cast<double>(L) / static_cast<double>(G);
    std::cout << std::fixed << std::setprecision(2) << "coverage " << c << "x\n";
    std::cout << "uncovered " << std::llround(static_cast<double>(G) * std::exp(-c)) << '\n';
}
```

```hint
`N * L` can overflow 32-bit `int` for real runs; use `long long` or convert to `double` first.
```

```stdin
4641652 200000 150
```

```expected
coverage 6.46x
uncovered 7240
```

```stdin
5386 0 100
```

```expected hidden
coverage 0.00x
uncovered 5386
```

```stdin
3100000000 620000000 150
```

```expected hidden
coverage 30.00x
uncovered 0
```
:::

:::exercise Transitions and transversions {easy}
Two DNA sequences of the same length are aligned position by position. Count the substitutions that are
**transitions** (`A↔G`, `C↔T`) and **transversions** (all other changes between `A C G T`). Compare
case-insensitively, and skip any position where either sequence has a character other than `A C G T`.

**Input:** two lines of equal length.
**Output:** `transitions X transversions Y`, then `ratio R` with `R = X / Y` printed with three
decimals, or `ratio NA` when `Y` is 0.

```cpp starter
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    std::string a, b;
    std::getline(std::cin, a);
    std::getline(std::cin, b);
}
```

```cpp solution
#include <cctype>
#include <iomanip>
#include <iostream>
#include <string>

bool is_base(char c) { return c == 'A' || c == 'C' || c == 'G' || c == 'T'; }
bool is_purine(char c) { return c == 'A' || c == 'G'; }

int main() {
    std::string a, b;
    std::getline(std::cin, a);
    std::getline(std::cin, b);
    long long ts = 0, tv = 0;
    for (std::size_t i = 0; i < a.size() && i < b.size(); ++i) {
        char x = static_cast<char>(std::toupper(static_cast<unsigned char>(a[i])));
        char y = static_cast<char>(std::toupper(static_cast<unsigned char>(b[i])));
        if (!is_base(x) || !is_base(y) || x == y) continue;
        if (is_purine(x) == is_purine(y)) ++ts;
        else ++tv;
    }
    std::cout << "transitions " << ts << " transversions " << tv << '\n';
    if (tv == 0) std::cout << "ratio NA\n";
    else std::cout << "ratio " << std::fixed << std::setprecision(3)
                   << static_cast<double>(ts) / static_cast<double>(tv) << '\n';
}
```

```hint
A substitution is a transition exactly when both bases are purines or both are pyrimidines:
`is_purine(x) == is_purine(y)`.
```

```stdin
GCAACGCACAACGAAAACCCTTAGGGACTGGATTATTTCGTGATCGTTGTAGTTATTGGAAGTACGGGCATCAACCCAGTT
TTATCTGACAAAGAAAGCCGTCAACGGCTGGATAATTTCGCGATCGTGCTGGTTACTGGCGGTACGAGTGTTCCTTTGGGT
```

```expected
transitions 17 transversions 14
ratio 1.214
```

```stdin
acgtN
GTACA
```

```expected hidden
transitions 4 transversions 0
ratio NA
```

```stdin
AAAA
AAAA
```

```expected hidden
transitions 0 transversions 0
ratio NA
```
:::

:::exercise Splice and translate {medium}
A gene's genomic region is given on the forward strand, together with the 1-based inclusive
coordinates of its exons. Join the exons in order to get the spliced coding sequence, print it as mRNA
(with `U` instead of `T`), then translate it from its first base up to (not including) the first stop
codon, or to the last complete codon if there is no stop.

**Input:** line 1: the genomic DNA (uppercase). Line 2: the number of exons `k`, followed by `k` pairs
`start end` (sorted, non-overlapping, inside the sequence).
**Output:** the mRNA on one line, the protein on the next.

```cpp starter
#include <iostream>
#include <string>

constexpr const char* CODE = "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG";

int main() {
    std::string dna;
    std::cin >> dna;
    int k;
    std::cin >> k;
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>

constexpr const char* CODE = "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG";

int base_index(char c) {
    switch (c) {
        case 'T': return 0;
        case 'C': return 1;
        case 'A': return 2;
        default: return 3;
    }
}

int main() {
    std::string dna;
    std::cin >> dna;
    int k = 0;
    std::cin >> k;
    std::string cds;
    for (int e = 0; e < k; ++e) {
        std::size_t start, end;
        std::cin >> start >> end;
        cds += dna.substr(start - 1, end - start + 1);   // 1-based inclusive -> substr(pos, len)
    }
    std::string protein;
    for (std::size_t i = 0; i + 3 <= cds.size(); i += 3) {
        char aa = CODE[16 * base_index(cds[i]) + 4 * base_index(cds[i + 1]) + base_index(cds[i + 2])];
        if (aa == '*') break;
        protein += aa;
    }
    std::string mrna = cds;
    std::replace(mrna.begin(), mrna.end(), 'T', 'U');
    std::cout << mrna << '\n' << protein << '\n';
}
```

```hint
A 1-based inclusive exon `[s, e]` is `dna.substr(s - 1, e - s + 1)`.
```

```hint
Translate only after joining all exons: a codon may be split across two exons.
```

```stdin
CCATGGCTAAGGTAAGTCCTTAGCTGTTTGTGAGCAATTTCAGGGATAACCGT
3 3 11 24 29 44 49
```

```expected
AUGGCUAAGCUGUUUGGAUAA
MAKLFG
```

```stdin
GGATGCCGTATGTAGCAGTGGCGTCCAGTAAA
3 3 7 16 22 29 31
```

```expected hidden
AUGCCCAGUGGCUAA
MPSG
```

```stdin
ATGTTTGGGCCC
1 1 12
```

```expected hidden
AUGUUUGGGCCC
MFGP
```
:::

:::exercise Classify point mutations {medium}
Given a coding sequence (CDS) and a list of single-base substitutions, report what each one does to the
protein.

The CDS is uppercase `A C G T`, its length is a multiple of 3, and codon 1 starts at position 1. Each
substitution is `POS REF ALT` with `POS` 1-based in the CDS. For each one:

- if the CDS doesn't have base `REF` at `POS`, print `POS REF>ALT ref-mismatch`;
- otherwise let `c = (POS − 1) / 3 + 1` be the codon number, `OLD` and `NEW` the amino acids of that
  codon before and after the change (`*` for a stop), and print `POS REF>ALT OLDcNEW EFFECT` where
  `EFFECT` is `synonymous` if `OLD == NEW`, `nonsense` if `NEW` is `*`, `stop_lost` if `OLD` is `*`, and
  `missense` otherwise.

Each substitution is applied to the original CDS on its own (they don't accumulate).

**Input:** the CDS on line 1, then one substitution per line.
**Output:** one line per substitution, e.g. `4 A>T K2* nonsense`.

```cpp starter
#include <iostream>
#include <string>

constexpr const char* CODE = "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG";

int main() {
    std::string cds;
    std::cin >> cds;
    long long pos;
    char ref, alt;
    while (std::cin >> pos >> ref >> alt) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>

constexpr const char* CODE = "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG";

int base_index(char c) {
    switch (c) {
        case 'T': return 0;
        case 'C': return 1;
        case 'A': return 2;
        default: return 3;
    }
}

char codon_aa(const std::string& s, std::size_t i) {
    return CODE[16 * base_index(s[i]) + 4 * base_index(s[i + 1]) + base_index(s[i + 2])];
}

int main() {
    std::string cds;
    std::cin >> cds;
    std::size_t pos;
    char ref, alt;
    while (std::cin >> pos >> ref >> alt) {
        std::cout << pos << ' ' << ref << '>' << alt << ' ';
        if (pos < 1 || pos > cds.size() || cds[pos - 1] != ref) {
            std::cout << "ref-mismatch\n";
            continue;
        }
        std::size_t codon_start = (pos - 1) / 3 * 3;
        std::string mutant = cds.substr(codon_start, 3);
        mutant[(pos - 1) % 3] = alt;
        char old_aa = codon_aa(cds, codon_start), new_aa = codon_aa(mutant, 0);
        const char* effect = old_aa == new_aa ? "synonymous"
                             : new_aa == '*'  ? "nonsense"
                             : old_aa == '*'  ? "stop_lost"
                                              : "missense";
        std::cout << old_aa << codon_start / 3 + 1 << new_aa << ' ' << effect << '\n';
    }
}
```

```hint
The codon containing 1-based position `p` starts at 0-based index `(p - 1) / 3 * 3`, and the base is at
offset `(p - 1) % 3` inside it.
```

```stdin
ATGAAAGAGCTTTGGTAA
7 G T
6 A G
8 A T
15 G A
16 T C
9 C A
```

```expected
7 G>T E3* nonsense
6 A>G K2K synonymous
8 A>T E3V missense
15 G>A W5* nonsense
16 T>C *6Q stop_lost
9 C>A ref-mismatch
```

```stdin
ATGCCCTAG
1 A G
3 G A
8 A G
7 T A
5 C T
```

```expected hidden
1 A>G M1V missense
3 G>A M1I missense
8 A>G *3W stop_lost
7 T>A *3K stop_lost
5 C>T P2L missense
```
:::
