---
title: Cells, DNA and Base Pairing
summary: What a cell is, how DNA is built from four nucleotides, why its two strands pair A with T and G with C, what 5' and 3' mean, and how to compute complements, reverse complements and GC content in C++.
---

## Why a programmer can learn this quickly

Bioinformatics exists because a huge part of molecular biology turns out to be **information**. The
molecule that stores hereditary information, DNA, is a long chain built from four kinds of units, so it
can be written down, without losing anything that matters for most analyses, as a string over the
alphabet `{A, C, G, T}`. Proteins are strings over a 20-letter alphabet. A sequencing machine turns a
tube of DNA into text files with billions of characters. Everything in this track starts from that
fact: biology hands us strings, and we need fast, correct programs to read them.

This first module teaches the biology from zero. You don't need to memorize it like a biology student,
but you do need it to be **precise**: off-by-one errors in coordinates, the wrong strand or the wrong
reading frame produce results that look plausible and are completely wrong.

## Cells

The **cell** is the smallest unit of life: a tiny bag of water, salts and molecules, wrapped in a
membrane, that can copy itself. Every living thing is one cell (bacteria, yeast) or many cooperating
cells (you have roughly 30 trillion). Biologists split cellular life into two big groups:

| | Prokaryotes | Eukaryotes |
| --- | --- | --- |
| Examples | bacteria (*E. coli*), archaea | yeast, plants, animals, humans |
| Nucleus | no: the DNA floats in the cell | yes: the DNA is kept inside a nucleus |
| Chromosomes | usually one **circular** chromosome, plus small circles called plasmids | several **linear** chromosomes |
| Genes | densely packed, usually one continuous piece | often split into pieces (exons and introns, lesson 4) |

Eukaryotic cells also contain **mitochondria**, small power plants that descend from ancient bacteria
and still carry their own tiny circular genome (16,569 base pairs in humans).

Almost every cell of an organism carries a full copy of its **genome**: the complete set of DNA. What
makes a liver cell different from a neuron is not different DNA but which parts of it are *used*.

## DNA is a chain of nucleotides

**DNA** (deoxyribonucleic acid) is a **polymer**: a long chain of repeating units called
**nucleotides**. Each nucleotide has three parts:

1. a sugar called **deoxyribose** (five carbon atoms, numbered 1′ to 5′, "one-prime" to "five-prime"),
2. a **phosphate** group,
3. one of four **bases**: **A**denine, **C**ytosine, **G**uanine or **T**hymine.

The sugar and phosphate are the same in every nucleotide; only the base differs, so the base is the
"letter". The bases come in two shapes: **purines** (A and G) have two rings, **pyrimidines** (C and T)
have one. You will need that split for mutations later.

The nucleotides are linked by the phosphate: it connects the **5′ carbon** of one sugar to the **3′
carbon** of the next. That makes the chain **directional**, like a singly linked list: one end has a
free 5′ phosphate (the **5′ end**), the other a free 3′ hydroxyl group (the **3′ end**).

```
5' end                                              3' end
  P-sugar-P-sugar-P-sugar-P-sugar-OH
      |       |       |       |
      A       C       G       T          written: 5'-ACGT-3'
```

> **Note:** By convention a DNA sequence is **always written 5′ → 3′**, left to right. When a file
> contains `ACGT`, the A is at the 5′ end. The enzymes that copy DNA (polymerases) can only extend a
> chain at its 3′ end, so 5′ → 3′ is also the direction in which DNA and RNA are built and read.

## Two strands, base pairing

In a cell DNA is usually **double-stranded**: two chains wound around each other into the famous
**double helix**. The bases point inward and hold the strands together with hydrogen bonds, following
strict **base-pairing rules** (Watson–Crick pairs):

- **A pairs with T** (2 hydrogen bonds)
- **G pairs with C** (3 hydrogen bonds)

A purine always pairs with a pyrimidine, which keeps the helix the same width everywhere. Because of
these rules, each strand completely determines the other: the strands are **complementary**. And the
two strands run in **opposite directions** (they are **antiparallel**):

```
5'-ATGCGTAC-3'      top strand    (read left to right)
   ||||||||
3'-TACGCATG-5'      bottom strand (read right to left, 5' to 3')
```

Since we always write a sequence 5′ → 3′, the bottom strand above is written `GTACGCAT`: complement
each base, then **reverse**. That is the **reverse complement**, the single most common operation in
bioinformatics. Whenever you have a DNA sequence, the opposite strand is its reverse complement, and a
sequencing read may come from either strand.

| Base | A | C | G | T |
| --- | --- | --- | --- | --- |
| Complement | T | G | C | A |

The **length** of double-stranded DNA is measured in **base pairs** (bp): 1 kb = 1,000 bp,
1 Mb = 10⁶ bp, 1 Gb = 10⁹ bp. For a single strand people say nucleotides (nt).

## Complement and reverse complement in C++

The straightforward version is a `switch`:

```cpp run
#include <iostream>
#include <string>

char complement(char base) {
    switch (base) {
        case 'A': return 'T';
        case 'C': return 'G';
        case 'G': return 'C';
        case 'T': return 'A';
        default: return 'N';   // unknown base: its complement is unknown too
    }
}

std::string reverse_complement(const std::string& dna) {
    std::string rc;
    rc.reserve(dna.size());
    for (auto it = dna.rbegin(); it != dna.rend(); ++it) rc += complement(*it);
    return rc;
}

int main() {
    std::string top = "ATGCGTAC";
    std::cout << "top:    5'-" << top << "-3'\n";
    std::cout << "bottom: 5'-" << reverse_complement(top) << "-3'\n";
}
```

```output
top:    5'-ATGCGTAC-3'
bottom: 5'-GTACGCAT-3'
```

When a function runs billions of times (once per base of a genome), a **lookup table** indexed by the
character is faster and handles lowercase for free. Build it once, at compile time:

```cpp run
#include <algorithm>
#include <array>
#include <iostream>
#include <string>

constexpr std::array<char, 256> make_complement_table() {
    std::array<char, 256> t{};
    for (auto& c : t) c = 'N';
    t['A'] = 'T'; t['C'] = 'G'; t['G'] = 'C'; t['T'] = 'A';
    t['a'] = 't'; t['c'] = 'g'; t['g'] = 'c'; t['t'] = 'a';   // keep the case
    return t;
}
constexpr auto COMPLEMENT = make_complement_table();

void reverse_complement_in_place(std::string& s) {
    std::reverse(s.begin(), s.end());
    for (char& c : s) c = COMPLEMENT[static_cast<unsigned char>(c)];
}

int main() {
    std::string s = "GGATccNa";
    reverse_complement_in_place(s);
    std::cout << s << '\n';
}
```

```output
tNggATCC
```

> **Pitfall:** `COMPLEMENT[c]` with a plain `char` is a bug waiting to happen: `char` is signed on
> x86, so a byte above 127 (from a corrupted file or UTF-8 text) becomes a **negative index**, which is
> undefined behavior. Always cast to `unsigned char` before indexing.

> **Note:** Lowercase letters in genome files usually mean **soft-masked** regions (repeats that were
> flagged but kept), and `N` means "some base, but we don't know which". Your code should not crash on
> either. The next module covers the full alphabet of ambiguity codes.

## Genomes and their sizes

A **genome** is all of an organism's DNA, split into **chromosomes** (one long DNA molecule each).
Humans have 23 pairs of chromosomes: one copy of each from each parent, so most human cells are
**diploid** (two copies of the genome) and the reference genome describes one **haploid** copy.

| Organism | Haploid genome size | Notes |
| --- | --- | --- |
| phage φX174 (a virus) | 5,386 bp | the first DNA genome ever sequenced (1977) |
| *Escherichia coli* K-12 | about 4.6 Mb | one circular chromosome, about 4,300 genes |
| baker's yeast *S. cerevisiae* | about 12 Mb | 16 chromosomes |
| fruit fly *D. melanogaster* | about 140 Mb | 4 chromosome pairs |
| human | about 3.1 Gb | 23 chromosome pairs, about 20,000 protein-coding genes |

Genome size does not track complexity: an onion has about five times more DNA than a human, and some
plants and lungfish have genomes over 40 times bigger. Much of a large genome is repeats. At one byte
per base the human genome is 3.1 GB of text, which is why the next module packs bases into 2 bits.

## GC content

The **GC content** of a sequence is the fraction of its bases that are G or C. It's a characteristic
of each species (about 41% in humans, about 50% in *E. coli*, under 20% in the malaria parasite
*Plasmodium falciparum*), it varies along a genome, and it matters in practice: G–C pairs have three
hydrogen bonds and stack more strongly, so GC-rich DNA holds its two strands together at higher
temperatures, and very GC-rich or GC-poor regions are harder to sequence.

When a sequence contains `N`s, count GC only among the **known** bases (A, C, G, T); otherwise a run of
unknown bases would drag the percentage down.

```cpp run
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    std::string dna = "ATGCGCNNNNTA";
    int gc = 0, known = 0;
    for (char c : dna) {
        if (c == 'G' || c == 'C') ++gc;
        if (c == 'A' || c == 'C' || c == 'G' || c == 'T') ++known;
    }
    std::cout << std::fixed << std::setprecision(2)
              << "GC = " << 100.0 * gc / known << "% of " << known << " known bases\n";
}
```

```output
GC = 50.00% of 8 known bases
```

:::quiz
What is the reverse complement of `5'-AACG-3'`?

- [ ] `TTGC`
- [ ] `GCAA`
- [x] `CGTT`
- [ ] `AACG`

The complement is `TTGC` (written 3′ → 5′). Read 5′ → 3′, the other strand is that string reversed:
`CGTT`. `TTGC` is the plain complement, which runs in the wrong direction.
:::

:::quiz
Which statements about double-stranded DNA are true?

- [x] The two strands are antiparallel.
- [x] The number of A's in the whole double strand equals the number of T's.
- [ ] Each strand has the same sequence when read 5′ to 3′.
- [x] A purine always pairs with a pyrimidine.

Every A on one strand faces a T on the other, so across both strands #A = #T and #G = #C (Chargaff's
rule). A single strand, though, can have any composition, and the two strands are reverse complements,
not copies (they are only equal for special sequences like `GAATTC`).
:::

## Exercises

:::exercise Count the nucleotides {easy}
Read one DNA string and print how many times each base occurs, in the order `A C G T`, separated by
single spaces.

**Input:** one line with a DNA string of uppercase `A`, `C`, `G`, `T` (possibly empty).
**Output:** four integers: the counts of A, C, G and T.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string dna;
    std::getline(std::cin, dna);
    // count each base
}
```

```cpp solution
#include <array>
#include <iostream>
#include <string>

int main() {
    std::string dna;
    std::getline(std::cin, dna);
    std::array<long long, 4> count{};
    for (char c : dna) {
        switch (c) {
            case 'A': ++count[0]; break;
            case 'C': ++count[1]; break;
            case 'G': ++count[2]; break;
            case 'T': ++count[3]; break;
            default: break;
        }
    }
    std::cout << count[0] << ' ' << count[1] << ' ' << count[2] << ' ' << count[3] << '\n';
}
```

```hint
Keep four counters (or a `std::array<long long, 4>`) and use a `switch` on each character.
```

```stdin
AGCTTTTCATTCTGACTGCAACGGGCAATATGTCTCTGTGTGGATTAAAAAAAGAGTGTCTGATAGCAGC
```

```expected
20 12 17 21
```

```stdin
GGGG
```

```expected hidden
0 0 4 0
```

```stdin

```

```expected hidden
0 0 0 0
```
:::

:::exercise Reverse complement {easy}
Read a DNA strand (uppercase `A`, `C`, `G`, `T`) and print the other strand, written 5′ → 3′.

**Input:** one line with the strand.
**Output:** its reverse complement.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string dna;
    std::getline(std::cin, dna);
    std::cout << dna << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>

int main() {
    std::string dna;
    std::getline(std::cin, dna);
    std::reverse(dna.begin(), dna.end());
    for (char& c : dna) {
        switch (c) {
            case 'A': c = 'T'; break;
            case 'C': c = 'G'; break;
            case 'G': c = 'C'; break;
            case 'T': c = 'A'; break;
            default: break;
        }
    }
    std::cout << dna << '\n';
}
```

```hint
Reverse the string, then complement every base. Doing it in the other order works too.
```

```stdin
AAAACCCGGT
```

```expected
ACCGGGTTTT
```

```stdin
GAATTC
```

```expected hidden
GAATTC
```

```stdin
T
```

```expected hidden
A
```
:::

:::exercise GC content per sequence {medium}
Read DNA sequences, one per line, and print the GC content of each as a percentage with exactly two
decimals (`std::fixed`, `std::setprecision(2)`).

- Treat lowercase letters like uppercase (`g` counts as `G`).
- Only the known bases `A`, `C`, `G`, `T` count toward the total; skip `N` and any other character.
- If a line has no known bases at all (for example an empty line or all `N`), print `NA`.

**Input:** any number of lines.
**Output:** one line per input line.

```cpp starter
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        // compute and print the GC content of line
    }
}
```

```cpp solution
#include <cctype>
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    std::string line;
    std::cout << std::fixed << std::setprecision(2);
    while (std::getline(std::cin, line)) {
        long long gc = 0, known = 0;
        for (char raw : line) {
            char c = static_cast<char>(std::toupper(static_cast<unsigned char>(raw)));
            if (c == 'G' || c == 'C') ++gc;
            if (c == 'A' || c == 'C' || c == 'G' || c == 'T') ++known;
        }
        if (known == 0) std::cout << "NA\n";
        else std::cout << 100.0 * static_cast<double>(gc) / static_cast<double>(known) << '\n';
    }
}
```

```hint
`std::toupper` needs an `unsigned char` argument: `std::toupper(static_cast<unsigned char>(c))`.
```

```hint
Count two things per line: G+C, and A+C+G+T. Divide only when the second one is nonzero.
```

```stdin
ATGC
GGGCCA
attaca
```

```expected
50.00
83.33
16.67
```

```stdin
NNNNGGNNAT

NNN
ccgcgtatta
```

```expected hidden
50.00
NA
NA
50.00
```
:::

:::exercise Reverse-complement palindromes {medium}
Many proteins that bind DNA recognize sites that read the same on both strands, such as `GAATTC`: its
reverse complement is `GAATTC` again. Biologists call such a sequence a **palindrome** (even though,
as text, `GAATTC` reversed is `CTTAAG`).

For each input line, print `yes` if the sequence equals its own reverse complement and `no` otherwise.
Compare case-insensitively (`gaattc` is a palindrome). The complement of `N` is `N`; treat any other
character as its own complement as well.

**Input:** one sequence per line (a line can be empty: an empty sequence is a palindrome).
**Output:** `yes` or `no` per line.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << "no\n";
    }
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <string>

char complement(char c) {
    switch (c) {
        case 'A': return 'T';
        case 'C': return 'G';
        case 'G': return 'C';
        case 'T': return 'A';
        default: return c;
    }
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        for (char& c : line) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
        bool palindrome = true;
        for (std::size_t i = 0, n = line.size(); i < n; ++i) {
            if (line[i] != complement(line[n - 1 - i])) {
                palindrome = false;
                break;
            }
        }
        std::cout << (palindrome ? "yes" : "no") << '\n';
    }
}
```

```hint
No need to build the reverse complement: position `i` must be the complement of position `n - 1 - i`.
```

```hint
An odd-length sequence of A/C/G/T can never be a palindrome: the middle base would have to be its own
complement. With `N` in the middle it can.
```

```stdin
GAATTC
GGATCC
ACGTA
gcggccgc
```

```expected
yes
yes
no
yes
```

```stdin
CCNGG
AAAA

AT
TA
ACGA
```

```expected hidden
yes
no
yes
yes
yes
no
```
:::
