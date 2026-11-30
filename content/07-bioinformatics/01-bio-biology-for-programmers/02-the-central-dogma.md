---
title: "The Central Dogma: Transcription and Translation"
summary: How a cell turns DNA into RNA and RNA into protein, what codons are, the standard genetic code with all 64 codons, and fast translation in C++ with a 64-entry lookup table.
---

## DNA → RNA → protein

DNA is an archive: it stores information but does almost nothing by itself. The molecules that
actually do the work of a cell (digest food, copy DNA, build structures, sense signals) are mostly
**proteins**. The **central dogma of molecular biology** describes how information flows from one to
the other:

```
        transcription          translation
  DNA  ───────────────▶  RNA  ─────────────▶  protein
   ⟲ replication
```

1. **Replication**: DNA is copied before a cell divides.
2. **Transcription**: a stretch of DNA (a gene) is copied into an RNA molecule.
3. **Translation**: the RNA is read by a ribosome, which assembles a protein.

There are exceptions (retroviruses such as HIV copy RNA back into DNA with *reverse transcriptase*;
many genes produce RNAs that are never translated), but this flow is the backbone of everything in
this module.

## RNA

**RNA** (ribonucleic acid) is a chemical cousin of DNA with three differences that matter to us:

- its sugar is **ribose** (one more oxygen than deoxyribose), which makes it less stable;
- it uses **uracil (U)** instead of thymine (T); U pairs with A just like T does;
- it is usually **single-stranded** and short-lived.

So an RNA sequence is a string over `{A, C, G, U}`. The RNA that carries a gene's message to the
ribosome is **messenger RNA (mRNA)**; other RNAs are machinery: **ribosomal RNA (rRNA)** is part of
the ribosome, and **transfer RNA (tRNA)** brings amino acids to it.

## Transcription

An enzyme called **RNA polymerase** binds DNA at a **promoter** just upstream of a gene, separates the
two strands, and builds RNA complementary to one of them, called the **template strand**. Like every
polymerase it builds 5′ → 3′, so it reads the template 3′ → 5′.

```
coding strand    5'-ATGGCCTAA-3'      same sequence as the RNA (with T instead of U)
template strand  3'-TACCGGATT-5'      read by RNA polymerase
mRNA             5'-AUGGCCUAA-3'      built complementary to the template
```

The RNA is complementary to the template, which means it has the **same sequence as the other
strand**, the **coding strand** (also called the sense strand), except that T becomes U. Genome
databases list genes on the coding strand, so in code "transcription" is just replacing `T` with `U`.

> **Note:** Which strand is the template depends on the gene. Genes are spread over both strands of a
> chromosome; a gene "on the minus strand" has its coding sequence on the reverse complement of the
> reference sequence. That's why gene finders scan both strands (lesson 3).

## Proteins and amino acids

A **protein** is a chain of **amino acids**. There are 20 standard amino acids, each written with a
one-letter code. Like DNA, a protein chain has a direction: it starts at the **N-terminus** and ends
at the **C-terminus**, and it is built in that order. Once made, the chain folds into a 3-D shape that
determines what it does.

| Code | Amino acid | Code | Amino acid | Code | Amino acid | Code | Amino acid |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A | Alanine | G | Glycine | M | Methionine | S | Serine |
| C | Cysteine | H | Histidine | N | Asparagine | T | Threonine |
| D | Aspartate | I | Isoleucine | P | Proline | V | Valine |
| E | Glutamate | K | Lysine | Q | Glutamine | W | Tryptophan |
| F | Phenylalanine | L | Leucine | R | Arginine | Y | Tyrosine |

Proteins are typically a few hundred amino acids long (the median human protein has roughly 400; the
largest, titin, has over 30,000). Protein sequences are strings over this 20-letter alphabet, and a
`*` is commonly used to mark a stop.

## Translation and the genetic code

A **ribosome** attaches to the mRNA and reads it 5′ → 3′, **three nucleotides at a time**. Each triplet
is a **codon**, and each codon means one amino acid or "stop". Adapter molecules (tRNAs) carry an
**anticodon** that base-pairs with the codon and deliver the matching amino acid, which the ribosome
attaches to the growing chain.

There are 4³ = **64 codons**: 61 encode amino acids and 3 are **stop codons** (`UAA`, `UAG`, `UGA`) that
end translation. `AUG` encodes methionine and is also the **start codon**: translation normally begins
at an `AUG`, so most proteins begin with M. This mapping is the **standard genetic code**:

| 1st ↓ / 2nd → | U | C | A | G | 3rd |
| --- | --- | --- | --- | --- | --- |
| **U** | UUU F, UUC F | UCU S, UCC S | UAU Y, UAC Y | UGU C, UGC C | U, C |
| **U** | UUA L, UUG L | UCA S, UCG S | UAA **Stop**, UAG **Stop** | UGA **Stop**, UGG W | A, G |
| **C** | CUU L, CUC L | CCU P, CCC P | CAU H, CAC H | CGU R, CGC R | U, C |
| **C** | CUA L, CUG L | CCA P, CCG P | CAA Q, CAG Q | CGA R, CGG R | A, G |
| **A** | AUU I, AUC I | ACU T, ACC T | AAU N, AAC N | AGU S, AGC S | U, C |
| **A** | AUA I, AUG **M** (start) | ACA T, ACG T | AAA K, AAG K | AGA R, AGG R | A, G |
| **G** | GUU V, GUC V | GCU A, GCC A | GAU D, GAC D | GGU G, GGC G | U, C |
| **G** | GUA V, GUG V | GCA A, GCG A | GAA E, GAG E | GGA G, GGG G | A, G |

Things to notice:

- The code is **redundant** (biologists say *degenerate*): 61 codons for 20 amino acids. Leucine,
  serine and arginine have six codons each; methionine and tryptophan only one.
- Synonymous codons usually differ in the **third** position, so many mutations there don't change the
  protein at all.
- The code is nearly universal, but not quite: mitochondria and some microbes use variants (in human
  mitochondria `UGA` means W instead of stop). NCBI numbers these as "translation tables"; the standard
  code is table 1.

## Translating in C++

You could store the table in a `std::map<std::string, char>`, but there's a far faster trick. Number
the bases `U/T = 0, C = 1, A = 2, G = 3` (the order of the table above). A codon then becomes a number
`16·b1 + 4·b2 + b3` between 0 and 63, and the whole genetic code is one 64-character string. This
exact string is how NCBI publishes its translation tables:

```cpp run
#include <iostream>
#include <string>

// Standard genetic code (NCBI table 1), indexed by 16*b1 + 4*b2 + b3 with T/U=0, C=1, A=2, G=3.
constexpr const char* CODE = "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG";

int base_index(char c) {
    switch (c) {
        case 'T': case 'U': return 0;
        case 'C': return 1;
        case 'A': return 2;
        case 'G': return 3;
        default: return -1;
    }
}

char translate_codon(char a, char b, char c) {
    int x = base_index(a), y = base_index(b), z = base_index(c);
    if (x < 0 || y < 0 || z < 0) return 'X';   // a codon with an unknown base
    return CODE[16 * x + 4 * y + z];
}

int main() {
    std::string mrna = "AUGGCCAUGGCGCCCAGAACUGAGAUCAAUAGUACCCGUAUUAACGGGUGA";
    std::string protein;
    for (std::size_t i = 0; i + 3 <= mrna.size(); i += 3) {
        char aa = translate_codon(mrna[i], mrna[i + 1], mrna[i + 2]);
        if (aa == '*') break;   // stop codon: the protein is finished
        protein += aa;
    }
    std::cout << protein << '\n';
}
```

```output
MAMAPRTEINSTRING
```

Notice the loop condition `i + 3 <= mrna.size()`: it only reads complete codons, and it can't
underflow the way `i < mrna.size() - 2` does when the string is shorter than 2 (`size()` is unsigned,
so `0 - 2` wraps around to a huge number).

Because `base_index` treats `T` and `U` the same, the function translates DNA coding sequences
directly, with no transcription step. Real tools do exactly that.

> **Tip:** In a hot loop, replace `base_index` with a 256-entry `std::array<std::int8_t, 256>` built
> at compile time (like the complement table in the previous lesson). Then translating a codon is
> three table lookups, a shift-and-add and one more lookup.

:::quiz
An mRNA reads `5'-AUGUUUUAGGGC-3'`. What protein does it encode, starting at the first codon?

- [ ] `MFLG`
- [x] `MF`
- [ ] `MFG`
- [ ] `M`

`AUG` = M, `UUU` = F, `UAG` = stop. Translation ends at the stop codon, so `GGC` is never read.
:::

:::quiz
Which change to a codon can **never** change the amino acid of a leucine codon `CUU`?

- [ ] `CUU` → `UUU`
- [x] `CUU` → `CUG`
- [ ] `CUU` → `CCU`
- [ ] `CUU` → `CAU`

All four `CU_` codons encode leucine, so any change in the third position is synonymous. `UUU` is F,
`CCU` is P and `CAU` is H.
:::

## Exercises

:::exercise Transcribe DNA into RNA {easy}
Read the coding strand of a gene and print the mRNA transcribed from it.

**Input:** one line with a DNA string over `A`, `C`, `G`, `T`.
**Output:** the RNA string (every `T` replaced by `U`).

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
    std::replace(dna.begin(), dna.end(), 'T', 'U');
    std::cout << dna << '\n';
}
```

```hint
`std::replace(s.begin(), s.end(), 'T', 'U')` from `<algorithm>` does it in one call.
```

```stdin
GATGGAACTTGACTACGTAAATT
```

```expected
GAUGGAACUUGACUACGUAAAUU
```

```stdin
TTTT
```

```expected hidden
UUUU
```

```stdin
ACGAC
```

```expected hidden
ACGAC
```
:::

:::exercise Translate mRNA into protein {medium}
Translate each mRNA from its **first** nucleotide: read codons left to right and append the amino acid
for each one. Stop at the first stop codon (don't print anything for it) or when fewer than 3
nucleotides remain (an incomplete codon at the end is ignored).

Use the standard genetic code. The 64-character string
`FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG`, indexed by `16·b1 + 4·b2 + b3`
with `U=0, C=1, A=2, G=3`, contains the whole table (`*` = stop).

**Input:** one mRNA per line, uppercase `A`, `C`, `G`, `U`.
**Output:** one protein per line (an empty line if the first codon is a stop).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string rna;
    while (std::getline(std::cin, rna)) {
        // translate rna
    }
}
```

```cpp solution
#include <iostream>
#include <string>

constexpr const char* CODE = "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG";

int base_index(char c) {
    switch (c) {
        case 'U': return 0;
        case 'C': return 1;
        case 'A': return 2;
        case 'G': return 3;
        default: return 0;
    }
}

int main() {
    std::string rna;
    while (std::getline(std::cin, rna)) {
        std::string protein;
        for (std::size_t i = 0; i + 3 <= rna.size(); i += 3) {
            char aa = CODE[16 * base_index(rna[i]) + 4 * base_index(rna[i + 1]) + base_index(rna[i + 2])];
            if (aa == '*') break;
            protein += aa;
        }
        std::cout << protein << '\n';
    }
}
```

```hint
Loop with `for (std::size_t i = 0; i + 3 <= rna.size(); i += 3)`, so you never read past the end.
```

```stdin
AUGGCCAUGGCGCCCAGAACUGAGAUCAAUAGUACCCGUAUUAACGGGUGA
AUGUUUUAGGGC
```

```expected
MAMAPRTEINSTRING
MF
```

```stdin
UAAAUG
GGGCCCUUUAAAGG
AUGUG
UGGUGGUGA
```

```expected hidden

GPFK
M
WW
```
:::

:::exercise How many mRNAs make this protein? {medium}
Because the genetic code is redundant, many different mRNAs translate to the same protein. Given a
protein, count how many mRNA strings could encode it **including a final stop codon** (any of the 3).
The count grows exponentially, so print it **modulo 1,000,000**.

For example, `MA`: M has 1 codon, A has 4, and there are 3 stops, so the answer is 1 · 4 · 3 = 12.

Compute the number of codons for each amino acid from the 64-character code string (don't type a
table of counts by hand).

**Input:** one protein string over the 20 one-letter codes (possibly empty).
**Output:** the count modulo 1,000,000.

```cpp starter
#include <iostream>
#include <string>

constexpr const char* CODE = "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG";

int main() {
    std::string protein;
    std::getline(std::cin, protein);
    std::cout << 0 << '\n';
}
```

```cpp solution
#include <array>
#include <iostream>
#include <string>

constexpr const char* CODE = "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG";

int main() {
    std::array<long long, 128> codons{};
    for (int i = 0; i < 64; ++i) ++codons[static_cast<unsigned char>(CODE[i])];

    std::string protein;
    std::getline(std::cin, protein);
    const long long mod = 1'000'000;
    long long count = codons['*'];   // the stop codon
    for (char aa : protein) count = count * codons[static_cast<unsigned char>(aa)] % mod;
    std::cout << count % mod << '\n';
}
```

```hint
Count the occurrences of each letter in the code string once: `++codons[CODE[i]]` for i in 0..63.
```

```hint
Multiply and take `% 1000000` after **every** multiplication, so the product never overflows.
```

```stdin
MA
```

```expected
12
```

```stdin
MKVLAAGIIGLLLAVSSSRRRWHHHPPPYYYCCDDEEFFNNQQTTTTGGGGG
```

```expected hidden
607744
```

```stdin

```

```expected hidden
3
```
:::
