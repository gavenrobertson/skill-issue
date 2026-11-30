---
title: Reading Frames, Coordinates and ORFs
summary: The six reading frames of a DNA sequence, 0-based versus 1-based coordinates, mapping minus-strand positions back to the forward strand, and finding open reading frames, the first step of gene finding.
---

## Reading frames

Codons don't overlap and have no separators, so the same sequence can be cut into codons in three
ways, depending on where you start. Each way is a **reading frame**:

```
position   1 2 3 4 5 6 7 8 9 10
sequence   A T G A A A T G A C
frame +1   ATG AAA TGA        -> M K *
frame +2     TGA AAT GAC      -> * N D
frame +3       GAA ATG        -> E M      (the trailing AC is not a full codon)
```

Shifting by one base changes every codon downstream, which is why an insertion or deletion of one
base inside a gene is so destructive (a **frameshift**, lesson 4). The ribosome finds the right frame
because translation starts at a specific start codon.

Since a gene can sit on either strand, a double-stranded sequence has **six reading frames**: three on
the forward strand and three on its reverse complement. Different tools number them differently, so
in this track we use one convention and state it every time:

- frames **+1, +2, +3** translate the given sequence starting at (1-based) position 1, 2 or 3;
- frames **−1, −2, −3** translate the **reverse complement** starting at its position 1, 2 or 3.

## Coordinates: 0-based or 1-based?

Biology uses two coordinate systems, and mixing them up is the most common bug in the field.

| System | First base | An interval | Used by |
| --- | --- | --- | --- |
| **1-based, inclusive** | 1 | `[start, end]`, both ends included | GenBank, GFF/GTF, VCF, SAM, genome browsers (`chr1:101-200`) |
| **0-based, half-open** | 0 | `[start, end)`, end excluded | BED, BAM internally, C++ and most programming languages |

The same 100 bases, the 101st through the 200th, are `101-200` in 1-based coordinates and
`100 200` in a BED file. Converting is mechanical:

- 0-based half-open `[s, e)` → 1-based inclusive `[s + 1, e]`
- 1-based inclusive `[a, b]` → 0-based half-open `[a − 1, b)`
- the length is `e − s` in the first system and `b − a + 1` in the second.

Half-open intervals are easier to compute with (lengths are a subtraction, adjacent intervals share an
endpoint, an empty interval is `[s, s)`), which is why programs use them internally. Humans and many
file formats use 1-based coordinates. A good habit: convert to 0-based half-open when reading, and
back when printing.

## Mapping the minus strand back

Position `i` (1-based) of the reverse complement of a length-`L` sequence is the complement of forward
position `L − i + 1`. So an interval `[s, e]` found on the reverse complement covers forward positions
`[L − e + 1, L − s + 1]`. Reports always give coordinates on the **forward** strand, plus the strand.

```cpp run
#include <iostream>
#include <string>

int main() {
    const std::string fwd = "AACGTTTGCA";             // L = 10
    const std::string rc  = "TGCAAACGTT";             // its reverse complement
    const long L = static_cast<long>(fwd.size());
    long s = 3, e = 6;                                // rc[3..6] (1-based) = "CAAA"
    std::cout << "rc " << s << '-' << e << " = " << rc.substr(s - 1, e - s + 1) << '\n';
    long fs = L - e + 1, fe = L - s + 1;
    std::cout << "forward " << fs << '-' << fe << " = " << fwd.substr(fs - 1, fe - fs + 1) << '\n';
}
```

```output
rc 3-6 = CAAA
forward 5-8 = TTTG
```

`TTTG` is the reverse complement of `CAAA`, as it should be.

## Six-frame translation

```cpp run
#include <algorithm>
#include <iostream>
#include <string>

constexpr const char* CODE = "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG";

int base_index(char c) {
    switch (c) {
        case 'T': return 0;
        case 'C': return 1;
        case 'A': return 2;
        case 'G': return 3;
        default: return -1;
    }
}

std::string reverse_complement(std::string s) {
    std::reverse(s.begin(), s.end());
    for (char& c : s) c = c == 'A' ? 'T' : c == 'T' ? 'A' : c == 'C' ? 'G' : c == 'G' ? 'C' : 'N';
    return s;
}

// Translate seq starting at 0-based offset, every complete codon, stops shown as '*'.
std::string translate(const std::string& seq, std::size_t offset) {
    std::string protein;
    for (std::size_t i = offset; i + 3 <= seq.size(); i += 3) {
        int x = base_index(seq[i]), y = base_index(seq[i + 1]), z = base_index(seq[i + 2]);
        protein += (x < 0 || y < 0 || z < 0) ? 'X' : CODE[16 * x + 4 * y + z];
    }
    return protein;
}

int main() {
    const std::string dna = "ATGAAATGACCCATTTCAT";
    const std::string rc = reverse_complement(dna);
    for (int f = 1; f <= 3; ++f) std::cout << '+' << f << ' ' << translate(dna, f - 1) << '\n';
    for (int f = 1; f <= 3; ++f) std::cout << '-' << f << ' ' << translate(rc, f - 1) << '\n';
}
```

```output
+1 MK*PIS
+2 *NDPFH
+3 EMTHF
-1 MKWVIS
-2 *NGSFH
-3 EMGHF
```

## Open reading frames

An **open reading frame (ORF)** is a stretch that could be translated into a protein without hitting a
stop: it begins with a start codon `ATG` and runs, codon by codon in the same frame, up to and
including the first stop codon (`TAA`, `TAG` or `TGA`).

Why look for them? In a **random** sequence a stop codon appears with probability 3/64 per codon, so the
expected distance to the next stop is about 64/3 ≈ 21 codons, and a stop-free stretch of 100 codons
happens by chance with probability (61/64)¹⁰⁰ ≈ 0.8%. A long ORF is therefore strong evidence of a
real gene. In bacteria, where genes are not interrupted by introns, "find all long ORFs on both
strands" is a decent first-pass gene finder (real ones add statistics on codon usage and the
ribosome-binding site, and also accept the rarer start codons `GTG` and `TTG`).

Details that a precise ORF finder has to pin down:

- **Nested starts.** `ATG AAA ATG CCC TAA` contains two ATGs in the same frame before the stop. Is that
  one ORF or two? Biologically the *first* ATG gives the longest protein and is usually the real one.
  Some tools report both; you must say which convention you use.
- **No stop.** An ATG with no in-frame stop before the end of the sequence gives an *incomplete* ORF
  (the gene may continue past the end of our data). Many tools drop these.
- **Minimum length.** Short ORFs are everywhere by chance, so finders report only ORFs above a length.

:::quiz
A sequence is 30 bases long. On the reverse complement, frame −1, an ORF spans reverse-complement
positions 4 to 15 (1-based, inclusive). Which forward-strand positions does it cover?

- [ ] `4-15`
- [x] `16-27`
- [ ] `15-26`
- [ ] `17-28`

`[L − e + 1, L − s + 1]` = `[30 − 15 + 1, 30 − 4 + 1]` = `[16, 27]`. Both intervals are 12 bases long.
:::

:::quiz
A BED file (0-based, half-open) contains the interval `chr2 999 1000`. What is it in 1-based
coordinates?

- [ ] `chr2:999-1000`, two bases
- [x] `chr2:1000-1000`, one base
- [ ] `chr2:1000-1001`, two bases
- [ ] `chr2:999-999`, one base

`[999, 1000)` contains only 0-based position 999, which is 1-based position 1000. Its length is
`1000 − 999 = 1`.
:::

## Exercises

:::exercise BED to 1-based regions {easy}
Convert BED intervals (0-based, half-open) into the 1-based inclusive `chrom:start-end` notation that
genome browsers show, followed by the interval length.

**Input:** lines `chrom start end` with `0 <= start <= end`.
**Output:** for each line, `chrom:A-B L` where `A-B` is the 1-based inclusive interval and `L` its length.
A zero-length interval (`start == end`) prints `chrom:empty 0` instead.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string chrom;
    long long start, end;
    while (std::cin >> chrom >> start >> end) {
        std::cout << chrom << ':' << start << '-' << end << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    std::string chrom;
    long long start, end;
    while (std::cin >> chrom >> start >> end) {
        if (start == end) std::cout << chrom << ":empty 0\n";
        else std::cout << chrom << ':' << start + 1 << '-' << end << ' ' << end - start << '\n';
    }
}
```

```hint
Only the start changes: `[s, e)` becomes `[s + 1, e]`. The length is `e - s`.
```

```stdin
chr1 0 100
chrX 154 155
```

```expected
chr1:1-100 100
chrX:155-155 1
```

```stdin
chr7 117559592 117668665
chr2 50 50
```

```expected hidden
chr7:117559593-117668665 109073
chr2:empty 0
```
:::

:::exercise Six-frame translation {medium}
Print the translation of a DNA sequence in all six reading frames, using the convention of this lesson:
frames `+1 +2 +3` start at positions 1, 2, 3 of the sequence, frames `-1 -2 -3` at positions 1, 2, 3 of
its reverse complement. Translate every **complete** codon (don't stop at stops), print stop codons as
`*`, and print `X` for a codon containing any character other than `A C G T`. The complement of any
non-`ACGT` character is `N`.

**Input:** one line with a DNA sequence in uppercase.
**Output:** six lines `+1 PROTEIN`, `+2 PROTEIN`, `+3 PROTEIN`, `-1 PROTEIN`, `-2 PROTEIN`,
`-3 PROTEIN`. A frame with no complete codon prints its label followed by a space.

```cpp starter
#include <iostream>
#include <string>

constexpr const char* CODE = "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG";

int main() {
    std::string dna;
    std::getline(std::cin, dna);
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
        case 'G': return 3;
        default: return -1;
    }
}

std::string reverse_complement(std::string s) {
    std::reverse(s.begin(), s.end());
    for (char& c : s) {
        switch (c) {
            case 'A': c = 'T'; break;
            case 'C': c = 'G'; break;
            case 'G': c = 'C'; break;
            case 'T': c = 'A'; break;
            default: c = 'N'; break;
        }
    }
    return s;
}

std::string translate(const std::string& seq, std::size_t offset) {
    std::string protein;
    for (std::size_t i = offset; i + 3 <= seq.size(); i += 3) {
        int x = base_index(seq[i]), y = base_index(seq[i + 1]), z = base_index(seq[i + 2]);
        protein += (x < 0 || y < 0 || z < 0) ? 'X' : CODE[16 * x + 4 * y + z];
    }
    return protein;
}

int main() {
    std::string dna;
    std::getline(std::cin, dna);
    const std::string rc = reverse_complement(dna);
    for (int f = 1; f <= 3; ++f) std::cout << '+' << f << ' ' << translate(dna, f - 1) << '\n';
    for (int f = 1; f <= 3; ++f) std::cout << '-' << f << ' ' << translate(rc, f - 1) << '\n';
}
```

```hint
Write `translate(seq, offset)` once and call it with offsets 0, 1, 2 on the sequence and on its reverse
complement.
```

```hint
With `i + 3 <= seq.size()` as the loop condition, an offset past the end simply yields an empty string.
```

```stdin
ATGGCCATTGTAATGGGCCGCTGAAAGGGTGCCCGATAG
```

```expected
+1 MAIVMGR*KGAR*
+2 WPL*WAAERVPD
+3 GHCNGPLKGCPI
-1 LSGTLSAAHYNGH
-2 YRAPFQRPITMA
-3 IGHPFSGPLQWP
```

```stdin
ACGTNACGTA
```

```expected hidden
+1 TXR
+2 RXV
+3 XT
-1 YXT
-2 TXR
-3 RX
```

```stdin
AT
```

```expected hidden
+1
+2
+3
-1
-2
-3
```
:::

:::exercise Find ORFs in all six frames {hard}
Write a small ORF finder.

**Definition.** In each of the six frames (numbered as in this lesson), read the codons in order. When
you are not inside an ORF and meet `ATG`, an ORF starts there. It ends at the **first** in-frame stop
codon (`TAA`, `TAG`, `TGA`), which belongs to the ORF. Any `ATG` met inside an ORF is part of that ORF
and does not start a new one. After the stop, the search for the next `ATG` continues with the next
codon. An ORF with no stop codon before the end of the sequence is **not** reported.

The input may contain lowercase letters (treat them as uppercase) and other characters such as `N`. A
codon that contains anything other than `A C G T` is never a start or a stop; inside an ORF it
translates to `X`. On the reverse complement, the complement of any non-`ACGT` character is `N`.

**Input:** a line with the minimum protein length `m` (`m >= 1`), then a line with the DNA sequence
(possibly empty).

**Output:** one line per ORF whose protein has at least `m` amino acids (the stop is not counted):

```
FRAME START END LENGTH PROTEIN
```

- `FRAME` is `+1`, `+2`, `+3`, `-1`, `-2` or `-3`;
- `START END` are 1-based inclusive **forward-strand** coordinates of the whole ORF, start codon through
  stop codon, with `START < END` (for minus-strand ORFs, the stop codon is at the left end);
- `LENGTH` is the number of amino acids, and `PROTEIN` the protein without the stop.

Sort the lines by `START`, then by frame in the order `+1 +2 +3 -1 -2 -3`. If no ORF qualifies, print
`no ORFs`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int m;
    std::string dna;
    std::cin >> m;
    std::cin >> dna;
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <string>
#include <tuple>
#include <vector>

constexpr const char* CODE = "FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG";

int base_index(char c) {
    switch (c) {
        case 'T': return 0;
        case 'C': return 1;
        case 'A': return 2;
        case 'G': return 3;
        default: return -1;
    }
}

char codon_aa(const std::string& s, std::size_t i) {
    int x = base_index(s[i]), y = base_index(s[i + 1]), z = base_index(s[i + 2]);
    if (x < 0 || y < 0 || z < 0) return 'X';
    return CODE[16 * x + 4 * y + z];
}

std::string reverse_complement(std::string s) {
    std::reverse(s.begin(), s.end());
    for (char& c : s) {
        switch (c) {
            case 'A': c = 'T'; break;
            case 'C': c = 'G'; break;
            case 'G': c = 'C'; break;
            case 'T': c = 'A'; break;
            default: c = 'N'; break;
        }
    }
    return s;
}

struct Orf {
    long long start, end;
    int frame_rank;   // 0..5 for +1 +2 +3 -1 -2 -3
    std::string protein;
};

int main() {
    std::size_t min_len = 0;
    std::cin >> min_len;
    std::string dna, line;
    std::getline(std::cin, line);              // rest of the first line
    std::getline(std::cin, dna);
    for (char& c : dna) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
    const long long L = static_cast<long long>(dna.size());
    const std::string rc = reverse_complement(dna);

    std::vector<Orf> orfs;
    for (int strand = 0; strand < 2; ++strand) {
        const std::string& s = strand == 0 ? dna : rc;
        for (std::size_t offset = 0; offset < 3; ++offset) {
            bool inside = false;
            std::size_t orf_start = 0;
            std::string protein;
            for (std::size_t i = offset; i + 3 <= s.size(); i += 3) {
                if (!inside) {
                    if (s.compare(i, 3, "ATG") == 0) {
                        inside = true;
                        orf_start = i;
                        protein = "M";
                    }
                    continue;
                }
                char aa = codon_aa(s, i);
                if (aa != '*') {
                    protein += aa;
                    continue;
                }
                inside = false;
                if (protein.size() >= min_len) {
                    long long a = static_cast<long long>(orf_start) + 1;   // 1-based, this strand
                    long long b = static_cast<long long>(i) + 3;
                    if (strand == 1) std::tie(a, b) = std::make_tuple(L - b + 1, L - a + 1);
                    orfs.push_back({a, b, strand * 3 + static_cast<int>(offset), protein});
                }
            }
        }
    }
    std::sort(orfs.begin(), orfs.end(), [](const Orf& x, const Orf& y) {
        return std::tie(x.start, x.frame_rank) < std::tie(y.start, y.frame_rank);
    });
    if (orfs.empty()) std::cout << "no ORFs\n";
    for (const Orf& o : orfs) {
        std::cout << (o.frame_rank < 3 ? '+' : '-') << o.frame_rank % 3 + 1 << ' ' << o.start << ' ' << o.end
                  << ' ' << o.protein.size() << ' ' << o.protein << '\n';
    }
}
```

```hint
Write one loop that scans a string in one frame and reports ORFs in that string's own 1-based
coordinates. Run it on the sequence and on its reverse complement, three offsets each.
```

```hint
For the minus strand, convert `[a, b]` to `[L − b + 1, L − a + 1]`. Collect everything into a vector of
structs and sort once at the end with `std::tie(start, frame_rank)`.
```

```hint
Read the sequence with `std::getline`, not `>>`: the line may be empty, and `>>` would then skip ahead
to the end of the input.
```

```stdin
1
AGCCATGTAGCTAACTCAGGTTACATGGGGATGACCCCGCGACTTGGATTAGAGTCTCTTTTGGAATAAGCCTGAATGATCCGAGTAGCATCTCAG
```

```expected
+2 5 10 1 M
-3 11 91 26 MLLGSFRLIPKETLIQVAGSSPCNLS
-2 21 26 1 M
+1 25 69 14 MGMTPRLGLESLLE
```

```stdin
3
ccATGaaaATGcccTAAttTTAtttCATgg
```

```expected hidden
+3 3 17 4 MKMP
```

```stdin
2
ATGNNNAAATGATGTTTTAG
```

```expected hidden
+1 1 12 3 MXK
+3 9 20 3 MMF
```

```stdin
1
ATGAAACCC
```

```expected hidden
no ORFs
```

```stdin
1

```

```expected hidden
no ORFs
```
:::
