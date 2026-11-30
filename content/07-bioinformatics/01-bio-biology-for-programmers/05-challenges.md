---
title: "Biology for Programmers: Challenges"
summary: Hard problems that turn the biology of this module into real tools, from a longest-protein ORF scanner and a restriction digest simulator to a peptide search, a gene-model checker and a variant effect predictor.
---

These problems turn the biology of this module into small, real tools. Each one has a precise
specification; the conventions (1-based coordinates, frame numbering, tie-breaking) are spelled out
because real tools differ on exactly these points, and the hidden tests check them. Expect lowercase
input, unknown bases and empty sequences.

Before you start, two reminders that apply to every problem:

- Input lines can end in `\r\n` if a file was written on Windows. When you read with `std::getline`,
  strip a trailing `'\r'`. Reading with `>>` skips it automatically, since `\r` is whitespace.
- Use 0-based indices inside your program and convert to 1-based only when printing.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
std::string s = "ACGT";
std::string rc(s.rbegin(), s.rend());
for (char& c : rc) c = "TGCA"[std::string("ACGT").find(c)];
std::cout << (rc == s) << ' ' << rc;
```

- [ ] `0 TGCA`
- [x] `1 ACGT`
- [ ] `0 ACGT`
- [ ] It doesn't compile.

`rc` starts as `TGCA` (the reversed string); then each base is replaced by its complement (`"TGCA"[i]`
where `i` is the base's index in `"ACGT"`), giving `ACGT`. `ACGT` is its own reverse complement, so the
comparison is true and prints `1`. A string literal is an array, so indexing it is fine.
:::

:::quiz
A gene on the **minus** strand has exons at forward-strand positions `101-150` and `201-260` (1-based,
inclusive). Where is its start codon?

- [ ] forward positions `101-103`, read as is
- [ ] forward positions `201-203`, read as is
- [x] forward positions `258-260`, reverse-complemented
- [ ] forward positions `148-150`, reverse-complemented

On the minus strand the transcript runs right to left: it is the reverse complement of exon 2 followed by
the reverse complement of exon 1. Its first three bases are the reverse complement of positions 258-260.
On the forward strand you would see `CAT` there.
:::

## Problems

:::exercise Longest protein in six frames {hard}
Find every protein that the sequence could encode and report the longest.

**Candidates.** In each of the six reading frames (frames `+1 +2 +3` start at positions 1, 2, 3 of the
sequence, frames `-1 -2 -3` at positions 1, 2, 3 of its reverse complement), **every** `ATG` codon
starts a candidate, including `ATG`s inside another candidate. The candidate's protein is the
translation from that `ATG` up to, not including, the first in-frame stop codon. A candidate with no
stop codon before the end of the sequence is discarded.

The sequence may be split over several lines (join all lines; ignore spaces, tabs and `\r`), may be
lowercase, and may contain other characters such as `N`. A codon containing anything other than
`A C G T` is never a start or stop and translates to `X`. The complement of any non-`ACGT` character is
`N`.

**Output:**

1. the number of **distinct** protein strings among all candidates;
2. the longest protein; if several distinct proteins share the maximum length, the lexicographically
   smallest one;
3. where it occurs: `FRAME START END`, the 1-based inclusive forward-strand coordinates of its start
   codon through its stop codon (`START < END`). If the same protein occurs more than once, report the
   occurrence with the smallest `START`, then the earliest frame in the order `+1 +2 +3 -1 -2 -3`.

If there are no candidates, print `0` and then `none`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string dna, line;
    while (std::getline(std::cin, line)) dna += line;
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <set>
#include <string>
#include <tuple>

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

int main() {
    std::string dna, line;
    while (std::getline(std::cin, line)) {
        for (char c : line) {
            if (std::isspace(static_cast<unsigned char>(c))) continue;
            dna += static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
        }
    }
    const long long L = static_cast<long long>(dna.size());
    const std::string rc = reverse_complement(dna);

    std::set<std::string> distinct;
    std::string best;
    bool found = false;
    std::tuple<long long, int> best_where{0, 0};   // (start, frame rank)
    long long best_end = 0;

    for (int strand = 0; strand < 2; ++strand) {
        const std::string& s = strand == 0 ? dna : rc;
        for (std::size_t offset = 0; offset < 3; ++offset) {
            // translate the whole frame once; 'M' marks a start only if the codon is literally ATG
            std::string aa;
            for (std::size_t i = offset; i + 3 <= s.size(); i += 3) {
                int x = base_index(s[i]), y = base_index(s[i + 1]), z = base_index(s[i + 2]);
                aa += (x < 0 || y < 0 || z < 0) ? 'X' : CODE[16 * x + 4 * y + z];
            }
            std::size_t next_stop = std::string::npos;
            for (std::size_t j = aa.size(); j-- > 0;) {   // right to left, so next_stop is known
                if (aa[j] == '*') {
                    next_stop = j;
                    continue;
                }
                if (aa[j] != 'M' || next_stop == std::string::npos) continue;
                std::string protein = aa.substr(j, next_stop - j);
                distinct.insert(protein);
                long long a = static_cast<long long>(offset + 3 * j) + 1;      // 1-based, this strand
                long long b = static_cast<long long>(offset + 3 * next_stop) + 3;
                if (strand == 1) std::tie(a, b) = std::make_tuple(L - b + 1, L - a + 1);
                std::tuple<long long, int> where{a, strand * 3 + static_cast<int>(offset)};
                bool better = !found || protein.size() > best.size() ||
                              (protein.size() == best.size() && protein < best) ||
                              (protein == best && where < best_where);
                if (better) {
                    found = true;
                    best = protein;
                    best_where = where;
                    best_end = b;
                }
            }
        }
    }
    std::cout << distinct.size() << '\n';
    if (!found) {
        std::cout << "none\n";
        return 0;
    }
    const auto [start, rank] = best_where;
    std::cout << best << '\n'
              << (rank < 3 ? '+' : '-') << rank % 3 + 1 << ' ' << start << ' ' << best_end << '\n';
}
```

```hint
Translate each of the six frames **once** into an amino-acid string. Then scan it from right to left,
remembering the index of the nearest stop to the right: every `M` before a stop gives a candidate in
O(1) plus the cost of copying it.
```

```hint
A translated `M` always comes from `ATG` (it is the only codon for methionine), so you can test for
starts in the protein string.
```

```hint
Keep the distinct proteins in a `std::set<std::string>`. For the best one, compare
`(length, protein, start, frame)` with the rules from the statement; `std::tuple` comparison helps for
the last two.
```

```stdin
AGCCATGTAGCTAACTCAGGTTACATGGGGATGACCCCGCGACTTGGATTAGAGTCTCTTTTGGAATAAGCCTGAATGATCCGAGTAGCATCTCAG
```

```expected
4
MLLGSFRLIPKETLIQVAGSSPCNLS
-3 11 91
```

```stdin
atgaaatag
CCCTATTTCAT
```

```expected hidden
1
MK
+1 1 9
```

```stdin
ATGNNNTGA
TCAATG
```

```expected hidden
1
MX
+1 1 9
```

```stdin
CCCCATGGGG
```

```expected hidden
0
none
```

```stdin

```

```expected hidden
0
none
```
:::

:::exercise Restriction digest {hard}
**Restriction enzymes** are bacterial proteins that cut DNA at short recognition sites, and molecular
biologists use them as scissors. Most sites are reverse-complement palindromes, such as EcoRI's
`GAATTC`, and the enzyme cuts both strands at mirrored positions. If the cuts are offset, the ends get
single-stranded overhangs ("sticky ends").

Each enzyme is written like `G^AATTC`: the site with a `^` where the **top** strand is cut. Because the
site is palindromic, the bottom strand is cut at the mirrored position: with site length `n` and the
`^` after `o` bases, the bottom cut falls after `n − o` bases (in top-strand coordinates). Then:

- `o < n − o`: a **5′ overhang**, the top-strand bases between the two cuts (EcoRI: `AATT`);
- `o == n − o`: **blunt** ends;
- `o > n − o`: a **3′ overhang**, the top-strand bases between the two cuts (PstI `CTGCA^G`: `TGCA`).

**Input:** a line with the number of enzymes `E`, then `E` lines `NAME SITE` (`SITE` is uppercase
`A C G T` plus exactly one `^`, and is guaranteed to be palindromic). The rest of the input is the DNA
sequence, possibly over several lines (join them, ignoring whitespace and `\r`), possibly lowercase,
possibly with `N` (which never matches a site letter). The DNA is linear.

**Output:**

- For each enzyme in input order: `NAME (KIND): POSITIONS` where `KIND` is `5' overhang XXXX`, `blunt`
  or `3' overhang XXXX`, and `POSITIONS` lists the 1-based position of the first base of **every**
  occurrence of the site (overlapping occurrences included) in increasing order, separated by spaces,
  or `none`.
- Then `fragments (F): L1 L2 ...`: the lengths of the pieces after cutting with **all** enzymes at
  once, from left to right. The top-strand cut of a site at position `P` leaves `P − 1 + o` bases to its
  left; only cut points strictly between 0 and the sequence length count, and several enzymes cutting
  at the same point cut once. With no cuts there is one fragment, the whole sequence. If the sequence
  is empty, print `fragments (0):`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int enzymes;
    std::cin >> enzymes;
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <string>
#include <vector>

struct Enzyme {
    std::string name, site;
    std::size_t cut;   // bases before '^'
};

int main() {
    int count = 0;
    std::cin >> count;
    std::vector<Enzyme> enzymes;
    for (int i = 0; i < count; ++i) {
        std::string name, raw;
        std::cin >> name >> raw;
        std::size_t caret = raw.find('^');
        enzymes.push_back({name, raw.substr(0, caret) + raw.substr(caret + 1), caret});
    }
    std::string dna, word;
    while (std::cin >> word) {
        for (char c : word) dna += static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
    }

    std::vector<std::size_t> cuts;
    for (const Enzyme& e : enzymes) {
        const std::size_t n = e.site.size(), o = e.cut, bottom = n - o;
        std::cout << e.name << " (";
        if (o == bottom) std::cout << "blunt";
        else if (o < bottom) std::cout << "5' overhang " << e.site.substr(o, bottom - o);
        else std::cout << "3' overhang " << e.site.substr(bottom, o - bottom);
        std::cout << "):";
        bool any = false;
        for (std::size_t p = dna.find(e.site); p != std::string::npos; p = dna.find(e.site, p + 1)) {
            std::cout << ' ' << p + 1;
            any = true;
            std::size_t left = p + o;   // bases to the left of the top-strand cut
            if (left > 0 && left < dna.size()) cuts.push_back(left);
        }
        if (!any) std::cout << " none";
        std::cout << '\n';
    }
    std::sort(cuts.begin(), cuts.end());
    cuts.erase(std::unique(cuts.begin(), cuts.end()), cuts.end());

    std::vector<std::size_t> fragments;
    std::size_t prev = 0;
    for (std::size_t c : cuts) {
        fragments.push_back(c - prev);
        prev = c;
    }
    if (!dna.empty()) fragments.push_back(dna.size() - prev);
    std::cout << "fragments (" << fragments.size() << "):";
    for (std::size_t f : fragments) std::cout << ' ' << f;
    std::cout << '\n';
}
```

```hint
Store each site without the `^` and remember `o`, the index of the `^`. `find(site, p + 1)` in a loop
finds overlapping occurrences too.
```

```hint
Collect every cut point (`p + o` for a 0-based site start `p`) from every enzyme, then sort and
`std::unique` them. Fragment lengths are differences between consecutive cut points, with 0 and the
sequence length added at the ends.
```

```stdin
3
EcoRI G^AATTC
EcoRV GAT^ATC
PstI CTGCA^G
TTGAATTCAAGATATCTTTCTGCAGGGG
AAGAATTCTT
```

```expected
EcoRI (5' overhang AATT): 3 31
EcoRV (blunt): 11
PstI (3' overhang TGCA): 20
fragments (5): 3 10 11 7 7
```

```stdin
2
NotI GC^GGCCGC
Sau3AI ^GATC
gcggccgcggccgcNNgaattcGATCgatc
```

```expected hidden
NotI (5' overhang GGCC): 1 7
Sau3AI (5' overhang GATC): 23 27
fragments (5): 2 6 14 4 4
```

```stdin
1
EcoRI G^AATTC
GAATTCAAAAGAATTC
```

```expected hidden
EcoRI (5' overhang AATT): 1 11
fragments (3): 1 10 5
```

```stdin
2
BamHI G^GATCC
HindIII A^AGCTT
ACGTNNACGT
```

```expected hidden
BamHI (5' overhang GATC): none
HindIII (5' overhang AGCT): none
fragments (1): 10
```

```stdin
1
EcoRI G^AATTC
```

```expected hidden
EcoRI (5' overhang AATT): none
fragments (0):
```
:::

:::exercise Find the DNA behind a peptide {hard}
A mass spectrometer told you that a cell makes the peptide `MA...`, and you want to find where in a
genome it could be encoded. Find every DNA substring that translates to the peptide, on **either**
strand.

A substring `S` of length `3·|peptide|` on the forward strand is a hit on strand `+` if `S` itself
translates to the peptide, and a hit on strand `-` if the **reverse complement** of `S` translates to
it (the same substring can be both). Use the standard genetic code. The DNA can be lowercase; a codon
containing any non-`ACGT` character never matches.

**Input:** line 1: the DNA. Line 2: the peptide (one-letter codes, at least one letter, no `*`).
**Output:** one line per hit, `START END STRAND DNA`, where `START END` are 1-based inclusive
forward-strand coordinates and `DNA` is the forward-strand substring in uppercase. Sort by `START`,
then `+` before `-`. If there are no hits, print `no hits`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string dna, peptide;
    std::cin >> dna >> peptide;
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <string>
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

// translation of every codon starting at each position (X for unknown, '#' past the end)
std::vector<char> codon_at_each_position(const std::string& s) {
    std::vector<char> aa(s.size(), '#');
    for (std::size_t i = 0; i + 3 <= s.size(); ++i) {
        int x = base_index(s[i]), y = base_index(s[i + 1]), z = base_index(s[i + 2]);
        aa[i] = (x < 0 || y < 0 || z < 0) ? 'X' : CODE[16 * x + 4 * y + z];
    }
    return aa;
}

int main() {
    std::string dna, peptide;
    std::cin >> dna >> peptide;
    for (char& c : dna) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
    const std::size_t n = dna.size(), len = 3 * peptide.size();
    const std::string rc = reverse_complement(dna);
    const std::vector<char> fwd_aa = codon_at_each_position(dna), rc_aa = codon_at_each_position(rc);

    auto matches = [&](const std::vector<char>& aa, std::size_t start) {
        for (std::size_t k = 0; k < peptide.size(); ++k)
            if (aa[start + 3 * k] != peptide[k]) return false;
        return true;
    };

    bool any = false;
    for (std::size_t i = 0; len > 0 && i + len <= n; ++i) {
        // forward substring [i, i + len) is rc substring [n - i - len, n - i)
        bool plus = matches(fwd_aa, i), minus = matches(rc_aa, n - i - len);
        for (int strand = 0; strand < 2; ++strand) {
            if (strand == 0 ? !plus : !minus) continue;
            any = true;
            std::cout << i + 1 << ' ' << i + len << ' ' << (strand == 0 ? '+' : '-') << ' '
                      << dna.substr(i, len) << '\n';
        }
    }
    if (!any) std::cout << "no hits\n";
}
```

```hint
Precompute, for every position `i`, the amino acid of the codon starting at `i`, for the sequence and
for its reverse complement. Then a window matches if every third entry equals the next peptide letter.
```

```hint
The forward window `[i, i + len)` corresponds to the reverse-complement window `[n − i − len, n − i)`.
Looping over `i` once and checking both strands gives the required order for free.
```

```stdin
ATGGCCATGGCCCCCAGAACTGAGATCAATAGTACCCGTATTAACGGGTGA
MA
```

```expected
1 6 + ATGGCC
3 8 - GGCCAT
7 12 + ATGGCC
```

```stdin
aaaTTTaaaNNNttt
KF
```

```expected hidden
1 6 + AAATTT
1 6 - AAATTT
```

```stdin
GCGCGC
R
```

```expected hidden
1 3 - GCG
2 4 + CGC
3 5 - GCG
4 6 + CGC
```

```stdin
ATG
MM
```

```expected hidden
no hits
```
:::

:::exercise Gene model checker {hard}
Gene annotations are often wrong in small ways. Given a genome and gene models, build each transcript,
translate it and flag problems.

**Input:** line 1: the genome sequence (one line, possibly lowercase). Then one gene per line:
`NAME STRAND EXONS`, where `STRAND` is `+` or `-` and `EXONS` is a comma-separated list of 1-based
inclusive forward-strand intervals `start-end`, sorted ascending and non-overlapping, e.g.
`3-11,24-29`.

**Transcript.** Join the exon sequences left to right; for a `-` gene take the reverse complement of the
result. **Introns** are the gaps between consecutive exons; for a `-` gene each intron is
reverse-complemented, and introns are numbered 1, 2, ... in **transcript order** (right to left for `-`
genes). An intron is canonical if it has at least 4 bases, starts with `GT` and ends with `AG` (after
reverse-complementing for `-` genes).

**Checks**, reported in this order, separated by commas:

1. `no_start` if the transcript doesn't begin with `ATG`;
2. `partial_codon` if its length is not a multiple of 3;
3. looking at the complete codons from the start: `no_stop` if none is a stop codon, or
   `premature_stop` if the first stop codon is not the last complete codon;
4. `noncanonical_intron:K` for each non-canonical intron `K`, in increasing `K`.

**Output:** per gene, `NAME PROTEIN STATUS`. `PROTEIN` is the translation of the complete codons up to,
not including, the first stop (`-` if that is empty). `STATUS` is the comma-separated list of problems,
or `ok`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string genome;
    std::cin >> genome;
    std::string name, strand, exons;
    while (std::cin >> name >> strand >> exons) {
    }
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <sstream>
#include <string>
#include <utility>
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

std::vector<std::pair<std::size_t, std::size_t>> parse_exons(const std::string& text) {
    std::vector<std::pair<std::size_t, std::size_t>> exons;
    std::istringstream in(text);
    std::string item;
    while (std::getline(in, item, ',')) {
        std::size_t dash = item.find('-');
        exons.emplace_back(std::stoul(item.substr(0, dash)), std::stoul(item.substr(dash + 1)));
    }
    return exons;
}

int main() {
    std::string genome;
    std::cin >> genome;
    for (char& c : genome) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));

    std::string name, strand, exon_text;
    while (std::cin >> name >> strand >> exon_text) {
        const auto exons = parse_exons(exon_text);
        const bool minus = strand == "-";
        std::string transcript;
        std::vector<std::string> introns;
        for (std::size_t i = 0; i < exons.size(); ++i) {
            auto [s, e] = exons[i];
            transcript += genome.substr(s - 1, e - s + 1);
            if (i + 1 < exons.size()) {
                std::size_t from = e, to = exons[i + 1].first - 1;   // 0-based [e, next_start - 1)
                introns.push_back(genome.substr(from, to - from));
            }
        }
        if (minus) {
            transcript = reverse_complement(transcript);
            std::reverse(introns.begin(), introns.end());
            for (auto& intron : introns) intron = reverse_complement(intron);
        }

        std::string protein;
        std::size_t codons = transcript.size() / 3, first_stop = codons;
        for (std::size_t k = 0; k < codons; ++k) {
            int x = base_index(transcript[3 * k]), y = base_index(transcript[3 * k + 1]),
                z = base_index(transcript[3 * k + 2]);
            char aa = (x < 0 || y < 0 || z < 0) ? 'X' : CODE[16 * x + 4 * y + z];
            if (aa == '*') {
                first_stop = k;
                break;
            }
            protein += aa;
        }

        std::vector<std::string> problems;
        if (transcript.compare(0, 3, "ATG") != 0) problems.push_back("no_start");
        if (transcript.size() % 3 != 0) problems.push_back("partial_codon");
        if (first_stop == codons) problems.push_back("no_stop");
        else if (first_stop + 1 != codons) problems.push_back("premature_stop");
        for (std::size_t k = 0; k < introns.size(); ++k) {
            const std::string& in = introns[k];
            bool canonical = in.size() >= 4 && in.compare(0, 2, "GT") == 0 && in.compare(in.size() - 2, 2, "AG") == 0;
            if (!canonical) problems.push_back("noncanonical_intron:" + std::to_string(k + 1));
        }

        std::cout << name << ' ' << (protein.empty() ? "-" : protein) << ' ';
        if (problems.empty()) std::cout << "ok";
        for (std::size_t k = 0; k < problems.size(); ++k) std::cout << (k ? "," : "") << problems[k];
        std::cout << '\n';
    }
}
```

```hint
For exons `[s1, e1]` and `[s2, e2]` (1-based), the intron is 1-based `[e1 + 1, s2 − 1]`, which is the
0-based substring starting at `e1` with length `s2 − 1 − e1`.
```

```hint
For a `-` gene, reverse-complement the joined transcript **and** each intron, and reverse the order of the
introns so that intron 1 is the one nearest the transcript's start.
```

```stdin
CCATGGCTAAGGTAAGTCCTTAGCTGTTTGTGAGCAATTTCAGGGATAACCGT
geneA + 3-11,24-29,44-49
geneB + 3-11,24-29
geneC + 3-11,23-29,44-49
```

```expected
geneA MAKLFG ok
geneB MAKLF no_stop
geneC MAKAVWI partial_codon,no_stop,noncanonical_intron:1
```

```stdin
GGTCAGGGCTGAAAACTTACTTTCATCC
minus1 - 3-8,21-26
minus2 - 3-8,20-26
plus1 + 1-28
```

```expected hidden
minus1 MKP ok
minus2 MKAL partial_codon,no_stop,noncanonical_intron:1
plus1 GQG no_start,partial_codon,premature_stop
```

```stdin
acgggtttttactacttgcccacatt
revgene - 3-11,20-25
rev3 - 3-5,9-11,20-25
short + 1-2
```

```expected hidden
revgene MW premature_stop,noncanonical_intron:1
rev3 MW premature_stop,noncanonical_intron:1,noncanonical_intron:2
short - no_start,partial_codon,no_stop
```
:::

:::exercise Variant effect predictor {hard}
Predict how each variant in a coding sequence changes the protein, like a (very) small version of
tools such as Ensembl VEP.

**Input:** line 1: a reference coding sequence `CDS` (uppercase `A C G T`, length a multiple of 3,
beginning with `ATG`, ending with a stop codon, and no other in-frame stop). Then one variant per line:
`ID POS REF ALT`. `REF` and `ALT` are base strings, or `-` for "nothing". `POS` (1-based) is where `REF`
starts in the CDS; for an insertion (`REF` is `-`) the `ALT` bases are inserted **before** position
`POS` (`POS` may then be one past the end, to append). Each variant is applied on its own to the reference.

If `REF` is not exactly what the CDS contains at `POS`, print `ID ref_mismatch`. Otherwise build the
mutant sequence, let `d = |ALT| − |REF|`, and translate both sequences codon by codon from the start up
to the first stop codon; the **protein length** is the number of amino acids before that stop (or of
all complete codons if there is no stop). Classify with the **first** rule that applies:

1. `frameshift` if `d` is not a multiple of 3;
2. `start_lost` if the mutant doesn't begin with `ATG`;
3. `synonymous` if both proteins are identical and the mutant has a stop codon;
4. `stop_lost` if the mutant has no stop codon among its complete codons;
5. `stop_gained` if the mutant's first stop codon has a smaller codon index than `r + d/3`, where `r` is
   the codon index of the reference stop;
6. `missense` if `d == 0`, `inframe_insertion` if `d > 0`, `inframe_deletion` if `d < 0`.

**Output:** `ID EFFECT REFLEN->MUTLEN` with the two protein lengths (or `ID ref_mismatch`).

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string cds;
    std::cin >> cds;
    std::string id, ref, alt;
    long long pos;
    while (std::cin >> id >> pos >> ref >> alt) {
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

struct Translation {
    std::string protein;
    bool has_stop = false;
    std::size_t stop_codon = 0;   // codon index of the first stop
};

Translation translate(const std::string& s) {
    Translation t;
    for (std::size_t i = 0; i + 3 <= s.size(); i += 3) {
        char aa = CODE[16 * base_index(s[i]) + 4 * base_index(s[i + 1]) + base_index(s[i + 2])];
        if (aa == '*') {
            t.has_stop = true;
            t.stop_codon = i / 3;
            break;
        }
        t.protein += aa;
    }
    return t;
}

int main() {
    std::string cds;
    std::cin >> cds;
    const Translation ref_tr = translate(cds);

    std::string id, ref, alt;
    std::size_t pos;
    while (std::cin >> id >> pos >> ref >> alt) {
        if (ref == "-") ref.clear();
        if (alt == "-") alt.clear();
        if (pos < 1 || pos - 1 > cds.size() || cds.compare(pos - 1, ref.size(), ref) != 0 ||
            pos - 1 + ref.size() > cds.size()) {
            std::cout << id << " ref_mismatch\n";
            continue;
        }
        const std::string mutant = cds.substr(0, pos - 1) + alt + cds.substr(pos - 1 + ref.size());
        const long long d = static_cast<long long>(alt.size()) - static_cast<long long>(ref.size());
        const Translation mut_tr = translate(mutant);

        std::string effect;
        if (d % 3 != 0) effect = "frameshift";
        else if (mutant.compare(0, 3, "ATG") != 0) effect = "start_lost";
        else if (mut_tr.has_stop && mut_tr.protein == ref_tr.protein) effect = "synonymous";
        else if (!mut_tr.has_stop) effect = "stop_lost";
        else if (static_cast<long long>(mut_tr.stop_codon) < static_cast<long long>(ref_tr.stop_codon) + d / 3)
            effect = "stop_gained";
        else effect = d == 0 ? "missense" : d > 0 ? "inframe_insertion" : "inframe_deletion";

        std::cout << id << ' ' << effect << ' ' << ref_tr.protein.size() << "->" << mut_tr.protein.size() << '\n';
    }
}
```

```hint
Normalize `-` to an empty string first. Then the mutant is always
`cds.substr(0, pos - 1) + alt + cds.substr(pos - 1 + ref.size())`, for substitutions, insertions and
deletions alike.
```

```hint
Check `REF` with `cds.compare(pos - 1, ref.size(), ref) == 0`, but first make sure `pos - 1 + ref.size()`
doesn't run past the end. `compare` clips the length, so a too-long `REF` could otherwise look like a
match.
```

```hint
Write one `translate` function that returns the protein, whether a stop was found and its codon index,
and use it for both sequences.
```

```stdin
ATGAAAGAGCTTTGGTAA
v1 9 G A
v2 7 G T
v3 4 AAA -
v4 6 - CCC
v5 10 C -
v6 16 T C
v7 2 T C
v8 7 GAG GTG
```

```expected
v1 synonymous 5->5
v2 stop_gained 5->2
v3 inframe_deletion 5->4
v4 inframe_insertion 5->6
v5 frameshift 5->5
v6 stop_lost 5->6
v7 start_lost 5->5
v8 missense 5->5
```

```stdin
ATGGCCTTTGGGCCCAAATAG
a 1 A T
b 5 C G
c 10 - TAAGGG
d 19 TAG TGA
e 8 TTTGGG TTT
f 21 G C
g 3 GG -
h 22 - A
```

```expected hidden
a start_lost 6->6
b missense 6->6
c stop_gained 6->3
d synonymous 6->6
e ref_mismatch
f stop_lost 6->7
g frameshift 6->6
h frameshift 6->6
```

```stdin
ATGTAA
x 4 TAA -
y 1 ATGTAA ATGCCCTAA
z 3 GT GA
w 6 AA T
```

```expected hidden
x stop_lost 1->1
y inframe_insertion 1->2
z stop_lost 1->2
w ref_mismatch
```
:::
