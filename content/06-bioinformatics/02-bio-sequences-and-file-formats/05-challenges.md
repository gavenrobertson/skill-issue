---
title: "Sequences and File Formats: Challenges"
summary: Hard, realistic file-processing tools, a FASTQ trimmer with a QC report, an assembly statistics report, a .2bit-style packer with random access, and a barcode demultiplexer.
---

These problems are small versions of tools that run in every sequencing pipeline. The input formats are
the real ones, with the real mess: wrapped lines, blank lines, lowercase bases, `N`s and empty records.
Every program should read its input as a **stream** where it can, strip a trailing `\r` from lines,
and never index a string out of range. Hidden tests cover the edge cases listed in each statement.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
std::istringstream in(">a\nAC\n\n>b\nG\n");
std::string line;
int records = 0, bases = 0;
while (std::getline(in, line)) {
    if (line[0] == '>') ++records;
    else bases += static_cast<int>(line.size());
}
std::cout << records << ' ' << bases;
```

- [x] `2 3`
- [ ] `3 3`
- [ ] Undefined behavior: `line[0]` on the empty line.
- [ ] `2 4`

For a `std::string`, `s[s.size()]` is allowed and returns a reference to a null character (since C++11),
so `line[0]` on an empty line reads `'\0'`: not a header, and it adds 0 bases. It's legal, but `.at(0)`
would throw, and the same code on a `std::string_view` **would** be undefined behavior, so checking
`!line.empty()` first is the better habit.
:::

:::quiz
You add one extra contig of 50 bp to an assembly. What can happen to its N50?

- [ ] It always stays the same.
- [ ] It can only increase.
- [x] It can decrease.
- [x] It can stay the same.

Adding length raises the half-total threshold, so the running total may need one more (shorter)
contig to reach it, which can lower N50. If the threshold is still reached at the same contig, N50 is
unchanged. That's one reason assembly reports ignore tiny contigs.
:::

## Problems

:::exercise FASTQ trimmer with a QC report {hard}
Build the core of a read-preprocessing tool. For every read:

1. strip a trailing `\r` from each line and uppercase the sequence;
2. trim the 3′ end with the running-sum algorithm of the FASTQ lesson, threshold `T` (`s += T − q` from
   the 3′ end, stop when `s < 0`, cut at the index of the strictly greatest `s`, keep `[0, cut)`);
3. discard the read if fewer than `MINLEN` bases remain.

**Input:** line 1: `T MINLEN`. Then a FASTQ file of 4-line records (Phred+33).

**Output:** the kept reads as 4-line FASTQ (the header line unchanged, the separator as a lone `+`), in
input order, followed by this report:

```
# reads_in N
# reads_out K
# bases_in X
# bases_out Y
# q30_in P%
# q30_out P%
# mean_length_out M
```

`q30_in` is the percentage of all input bases with `Q >= 30`, `q30_out` the same over the bases of the
kept (trimmed) reads, and `mean_length_out` the mean length of the kept reads. Print percentages and
the mean with two decimals; print `NA` (without `%`) when the denominator is zero.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int threshold;
    std::size_t min_len;
    std::cin >> threshold >> min_len;
}
```

```cpp solution
#include <cctype>
#include <iomanip>
#include <iostream>
#include <sstream>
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

void print_ratio(const char* name, long long num, long long den, bool percent) {
    std::cout << "# " << name << ' ';
    if (den == 0) std::cout << "NA\n";
    else std::cout << std::fixed << std::setprecision(2)
                   << (percent ? 100.0 : 1.0) * static_cast<double>(num) / static_cast<double>(den)
                   << (percent ? "%" : "") << '\n';
}

int main() {
    std::ios::sync_with_stdio(false);
    std::string line;
    std::getline(std::cin, line);
    std::istringstream params(line);
    int threshold = 20;
    std::size_t min_len = 0;
    params >> threshold >> min_len;

    long long reads_in = 0, reads_out = 0, bases_in = 0, bases_out = 0, q30_in = 0, q30_out = 0;
    std::string header, seq, plus, qual;
    while (std::getline(std::cin, header) && std::getline(std::cin, seq) &&
           std::getline(std::cin, plus) && std::getline(std::cin, qual)) {
        for (std::string* s : {&header, &seq, &plus, &qual})
            if (!s->empty() && s->back() == '\r') s->pop_back();
        for (char& c : seq) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
        ++reads_in;
        bases_in += static_cast<long long>(qual.size());
        for (char c : qual) q30_in += (c - 33 >= 30);

        std::size_t cut = trim_position(qual, threshold);
        if (cut < min_len) continue;
        ++reads_out;
        bases_out += static_cast<long long>(cut);
        for (std::size_t i = 0; i < cut; ++i) q30_out += (qual[i] - 33 >= 30);
        std::cout << header << '\n' << seq.substr(0, cut) << "\n+\n" << qual.substr(0, cut) << '\n';
    }
    std::cout << "# reads_in " << reads_in << '\n'
              << "# reads_out " << reads_out << '\n'
              << "# bases_in " << bases_in << '\n'
              << "# bases_out " << bases_out << '\n';
    print_ratio("q30_in", q30_in, bases_in, true);
    print_ratio("q30_out", q30_out, bases_out, true);
    print_ratio("mean_length_out", bases_out, reads_out, false);
}
```

```hint
Keep six running counters; nothing else needs to be remembered across reads, so the program streams.
```

```hint
Count Q30 bases of the input **before** trimming, and of the output only over the kept prefix
`[0, cut)`.
```

```stdin
20 5
@read1 good
acgtacgtac
+
IIIIIIIIII
@read2 bad tail
ACGTACGTAC
+
IIIII#####
@read3 too short after trimming
ACGTACGTAC
+
III#######
@read4
NACGTACGTACGTA
+
#IIIIIIII5555+
```

```expected
@read1 good
ACGTACGTAC
+
IIIIIIIIII
@read2 bad tail
ACGTA
+
IIIII
@read4
NACGTACGTACGT
+
#IIIIIIII5555
# reads_in 4
# reads_out 3
# bases_in 44
# bases_out 28
# q30_in 59.09%
# q30_out 82.14%
# mean_length_out 9.33
```

```stdin
30 1
@a
ACGT
+
####
@b
ACGT
+
????
```

```expected hidden
@b
ACGT
+
????
# reads_in 2
# reads_out 1
# bases_in 8
# bases_out 4
# q30_in 50.00%
# q30_out 100.00%
# mean_length_out 4.00
```

```stdin
20 1
```

```expected hidden
# reads_in 0
# reads_out 0
# bases_in 0
# bases_out 0
# q30_in NA
# q30_out NA
# mean_length_out NA
```

```stdin
20 0
@empty

+

@x
ACG
+
III
```

```expected hidden
@empty

+

@x
ACG
+
III
# reads_in 2
# reads_out 2
# bases_in 3
# bases_out 3
# q30_in 100.00%
# q30_out 100.00%
# mean_length_out 1.50
```
:::

:::exercise Assembly statistics report {hard}
Write a QUAST-style report for an assembly given as FASTA.

**Input:** line 1: `MINLEN GENOME` (`GENOME` is the expected genome size, or `0` if unknown). Then a
FASTA file of contigs (wrapped lines, blank lines, CRLF, lowercase and `N`s possible). Whitespace inside
sequence lines is ignored. Only contigs of length `>= MINLEN` are used for **every** statistic.

**Output**, exactly these lines:

```
contigs K
total_length T
largest L
gc_percent G
n_per_100kbp X
N50 A
L50 B
NG50 C
LG50 D
```

- `G`: percentage of `G`/`C` among the `A C G T` bases (any case), two decimals, or `NA` if there are none;
- `X`: the number of characters that are not `A C G T` (any case) per 100,000 bases of `T`, two decimals,
  or `NA` if `T` is 0;
- `N50`/`L50` as in the lesson (sort descending, first contig where `2·running >= T`), `0 0` if `K` is 0;
- `NG50`/`LG50`: the same with `2·running >= GENOME`, or `NA NA` if `GENOME` is 0 or the running total
  never gets there.

```cpp starter
#include <iostream>
#include <string>

int main() {
    long long min_len, genome;
    std::cin >> min_len >> genome;
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <functional>
#include <iomanip>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Contig {
    long long length = 0, gc = 0, acgt = 0;
};

int main() {
    std::string line;
    std::getline(std::cin, line);
    std::istringstream params(line);
    long long min_len = 0, genome = 0;
    params >> min_len >> genome;

    std::vector<Contig> contigs;
    bool in_record = false;
    while (std::getline(std::cin, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty()) continue;
        if (line[0] == '>') {
            contigs.emplace_back();
            in_record = true;
            continue;
        }
        if (!in_record) continue;
        Contig& c = contigs.back();
        for (char raw : line) {
            if (std::isspace(static_cast<unsigned char>(raw))) continue;
            char b = static_cast<char>(std::toupper(static_cast<unsigned char>(raw)));
            ++c.length;
            if (b == 'G' || b == 'C') ++c.gc;
            if (b == 'A' || b == 'C' || b == 'G' || b == 'T') ++c.acgt;
        }
    }

    std::vector<long long> lengths;
    long long total = 0, gc = 0, acgt = 0;
    for (const Contig& c : contigs) {
        if (c.length < min_len) continue;
        lengths.push_back(c.length);
        total += c.length;
        gc += c.gc;
        acgt += c.acgt;
    }
    std::sort(lengths.begin(), lengths.end(), std::greater<>());

    // first contig where 2 * running >= target, as (length, rank)
    auto nx = [&](long long target) -> std::optional<std::pair<long long, long long>> {
        long long running = 0;
        for (std::size_t i = 0; i < lengths.size(); ++i) {
            running += lengths[i];
            if (2 * running >= target) return std::pair<long long, long long>{lengths[i], static_cast<long long>(i) + 1};
        }
        return std::nullopt;
    };

    std::cout << "contigs " << lengths.size() << '\n'
              << "total_length " << total << '\n'
              << "largest " << (lengths.empty() ? 0 : lengths.front()) << '\n'
              << std::fixed << std::setprecision(2);
    std::cout << "gc_percent ";
    if (acgt == 0) std::cout << "NA\n";
    else std::cout << 100.0 * static_cast<double>(gc) / static_cast<double>(acgt) << '\n';
    std::cout << "n_per_100kbp ";
    if (total == 0) std::cout << "NA\n";
    else std::cout << 100000.0 * static_cast<double>(total - acgt) / static_cast<double>(total) << '\n';

    auto n50 = lengths.empty() ? std::nullopt : nx(total);
    if (n50) std::cout << "N50 " << n50->first << "\nL50 " << n50->second << '\n';
    else std::cout << "N50 0\nL50 0\n";
    auto ng50 = genome > 0 ? nx(genome) : std::nullopt;
    if (ng50) std::cout << "NG50 " << ng50->first << "\nLG50 " << ng50->second << '\n';
    else std::cout << "NG50 NA\nLG50 NA\n";
}
```

```hint
Per contig you only need three numbers: its length, its G+C count and its A+C+G+T count. Keep a vector
of those (not the sequences) and apply the length filter afterwards.
```

```hint
N50 and NG50 are the same computation with a different target: `2 * running >= total` versus
`2 * running >= genome`. Write it once.
```

```stdin
0 0
>c1
ACGTACGTAC
GGCC
>c2
ATAT
>c3
GGGGGGNNNNCCCCCC
>c4
acgt
```

```expected
contigs 4
total_length 38
largest 16
gc_percent 67.65
n_per_100kbp 10526.32
N50 14
L50 2
NG50 NA
LG50 NA
```

```stdin
5 100
>tiny
ACG
>a desc
AAAAACCCCCGGGGG
>b

TTTTTTTTNN
>c
GGGGGGGGGGGGGGGGGGGGGGGGG
```

```expected hidden
contigs 3
total_length 50
largest 25
gc_percent 72.92
n_per_100kbp 4000.00
N50 25
L50 1
NG50 10
LG50 3
```

```stdin
10 0
>short
ACGT
```

```expected hidden
contigs 0
total_length 0
largest 0
gc_percent NA
n_per_100kbp NA
N50 0
L50 0
NG50 NA
LG50 NA
```

```stdin
1 30
>n
NNNNNNNNNN
>x
ACGTACGTAC
```

```expected hidden
contigs 2
total_length 20
largest 10
gc_percent 50.00
n_per_100kbp 50000.00
N50 10
L50 1
NG50 10
LG50 2
```
:::

:::exercise A .2bit-style packed genome {hard}
The UCSC **.2bit** format stores a genome in 2 bits per base plus side lists for what 2 bits can't hold.
Implement its core and prove it works by answering region queries **from the packed form**.

**Packing** (for each FASTA record; the name is the ID, whitespace in sequence lines is ignored):

- every character that is not `A C G T` (any case) is an **N**; maximal runs of Ns form the **N blocks**;
- maximal runs of lowercase letters (including `n`) form the **mask blocks**;
- the bases are packed with `T=0, C=1, A=2, G=3` (the real .2bit code), 4 per byte, the **first** base
  in the two **most significant** bits; Ns are stored as `T` (0); unused bits of the last byte are 0.

**Input:** a FASTA file, then a line `//`, then queries `NAME START END` (0-based, half-open).

**Output:** for each record, in input order:

```
>NAME length=L
nblocks: S1-L1 S2-L2 ...
maskblocks: S1-L1 ...
packed: HEX
```

where each block is `start-length` with a 0-based start (or `none` if there are no blocks), and `HEX`
is the packed bytes as two lowercase hex digits each, with no separators. Then for each query, the
decoded region: bases from the packed bytes, `N` inside N blocks, lowercase inside mask blocks. If the
name is unknown or not `0 <= START <= END <= L`, print `error: NAME START END`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line) && line != "//") {
    }
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

struct Block {
    std::size_t start, length;
};

struct TwoBit {
    std::string name;
    std::size_t length = 0;
    std::vector<Block> nblocks, mask;
    std::vector<std::uint8_t> packed;
};

std::vector<Block> runs(const std::string& s, bool (*pred)(char)) {
    std::vector<Block> blocks;
    for (std::size_t i = 0; i < s.size();) {
        if (!pred(s[i])) {
            ++i;
            continue;
        }
        std::size_t j = i;
        while (j < s.size() && pred(s[j])) ++j;
        blocks.push_back({i, j - i});
        i = j;
    }
    return blocks;
}

bool is_n(char c) {
    char u = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
    return u != 'A' && u != 'C' && u != 'G' && u != 'T';
}
bool is_lower(char c) { return std::islower(static_cast<unsigned char>(c)) != 0; }

std::uint8_t code(char c) {
    switch (std::toupper(static_cast<unsigned char>(c))) {
        case 'C': return 1;
        case 'A': return 2;
        case 'G': return 3;
        default: return 0;   // T and N
    }
}

TwoBit pack(const std::string& name, const std::string& seq) {
    TwoBit t;
    t.name = name;
    t.length = seq.size();
    t.nblocks = runs(seq, is_n);
    t.mask = runs(seq, is_lower);
    t.packed.assign((seq.size() + 3) / 4, 0);
    for (std::size_t i = 0; i < seq.size(); ++i)
        t.packed[i / 4] = static_cast<std::uint8_t>(t.packed[i / 4] | code(seq[i]) << (6 - 2 * (i % 4)));
    return t;
}

// Is position pos inside one of the (sorted, disjoint) blocks? Binary search.
bool inside(const std::vector<Block>& blocks, std::size_t pos) {
    auto it = std::upper_bound(blocks.begin(), blocks.end(), pos,
                               [](std::size_t p, const Block& b) { return p < b.start; });
    if (it == blocks.begin()) return false;
    --it;
    return pos < it->start + it->length;
}

std::string decode(const TwoBit& t, std::size_t start, std::size_t end) {
    std::string out;
    for (std::size_t i = start; i < end; ++i) {
        char c = inside(t.nblocks, i) ? 'N' : "TCAG"[(t.packed[i / 4] >> (6 - 2 * (i % 4))) & 3];
        if (inside(t.mask, i)) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
        out += c;
    }
    return out;
}

void print_blocks(const char* label, const std::vector<Block>& blocks) {
    std::cout << label << ':';
    if (blocks.empty()) std::cout << " none";
    for (const Block& b : blocks) std::cout << ' ' << b.start << '-' << b.length;
    std::cout << '\n';
}

int main() {
    std::vector<std::pair<std::string, std::string>> records;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line == "//") break;
        if (line.empty()) continue;
        if (line[0] == '>') records.emplace_back(line.substr(1, line.find_first_of(" \t") - 1), "");
        else if (!records.empty())
            for (char c : line)
                if (!std::isspace(static_cast<unsigned char>(c))) records.back().second += c;
    }

    std::map<std::string, TwoBit> genome;
    for (const auto& [name, seq] : records) {
        TwoBit t = pack(name, seq);
        std::cout << '>' << t.name << " length=" << t.length << '\n';
        print_blocks("nblocks", t.nblocks);
        print_blocks("maskblocks", t.mask);
        std::cout << "packed: ";
        for (std::uint8_t b : t.packed) std::cout << std::hex << std::setw(2) << std::setfill('0') << int{b};
        std::cout << std::dec << '\n';
        genome[t.name] = std::move(t);
    }

    while (std::getline(std::cin, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        std::istringstream q(line);
        std::string name;
        long long start, end;
        if (!(q >> name >> start >> end)) continue;
        auto it = genome.find(name);
        if (it == genome.end() || start < 0 || start > end || end > static_cast<long long>(it->second.length)) {
            std::cout << "error: " << name << ' ' << start << ' ' << end << '\n';
            continue;
        }
        std::cout << decode(it->second, static_cast<std::size_t>(start), static_cast<std::size_t>(end)) << '\n';
    }
}
```

```hint
One helper that finds maximal runs of characters satisfying a predicate gives you both block lists.
```

```hint
Base `i` goes into byte `i / 4` at shift `6 − 2·(i % 4)`, so the first base of each byte is in the top
two bits. Decoding reads it back with `(byte >> shift) & 3` and the table `"TCAG"`.
```

```hint
To decide whether position `i` is in a block, binary-search the sorted block starts with
`std::upper_bound` and check the block just before the result.
```

```stdin
>chr1 demo
ACGTNNNNacgtACGG
ttNN
>chr2
GATTACA
//
chr1 0 20
chr1 2 10
chr2 3 7
chr3 0 1
chr1 5 30
```

```expected
>chr1 length=20
nblocks: 4-4 18-2
maskblocks: 8-4 16-2
packed: 9c009c9f00
>chr2 length=7
nblocks: none
maskblocks: none
packed: e098
ACGTNNNNacgtACGGttNN
GTNNNNac
TACA
error: chr3 0 1
error: chr1 5 30
```

```stdin
>a
nnnnACGTnnnn
>empty
>b
G A T C
//
a 3 9
empty 0 0
b 0 4
a 9 8
```

```expected hidden
>a length=12
nblocks: 0-4 8-4
maskblocks: 0-4 8-4
packed: 009c00
>empty length=0
nblocks: none
maskblocks: none
packed:
>b length=4
nblocks: none
maskblocks: none
packed: e1
nACGTn

GATC
error: a 9 8
```

```stdin
>x
TTTTCCCCAAAAGGGGT
//
x 0 17
x 16 17
```

```expected hidden
>x length=17
nblocks: none
maskblocks: none
packed: 0055aaff00
TTTTCCCCAAAAGGGGT
T
```
:::

:::exercise Barcode demultiplexer {hard}
Multiplexed sequencing puts many samples on one run: each sample's DNA gets a short **barcode** at the
start of every read, and the software sorts reads back into samples. Sequencing errors corrupt barcodes,
so a few mismatches are tolerated, but only if the result stays unambiguous.

**Input:** line 1: the maximum number of mismatches `D`. Then lines `SAMPLE BARCODE` (all barcodes have
the same length `B`, uppercase `A C G T`) until a line `//`. Then a FASTQ file of 4-line records.

**Rules.** For each read, compare its first `B` bases (case-insensitive) with every barcode and count
mismatches; an `N` in the read always counts as a mismatch. Let `m` be the smallest count. If `m <= D`
and exactly **one** sample has `m` mismatches, the read is assigned to it. If `m <= D` but several samples
tie, the read is `ambiguous`. Otherwise, and for reads shorter than `B`, it is `undetermined`.

**Output:**

1. First, a warning for every pair of barcodes (in input order, `i < j`) that differ in at most `2·D`
   positions, since a read can then be within `D` of both: `warning: S1 and S2 differ at K positions`.
2. One line per read: `ID SAMPLE M` for an assigned read, `ID ambiguous M`, or `ID undetermined`.
3. A summary: `SAMPLE COUNT` for each sample in input order, then `ambiguous COUNT` and
   `undetermined COUNT`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int max_mismatches;
    std::cin >> max_mismatches;
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

struct Sample {
    std::string name, barcode;
    long long reads = 0;
};

int mismatches(const std::string& read, const std::string& barcode) {
    int m = 0;
    for (std::size_t i = 0; i < barcode.size(); ++i) {
        char c = static_cast<char>(std::toupper(static_cast<unsigned char>(read[i])));
        if (c == 'N' || c != barcode[i]) ++m;
    }
    return m;
}

int main() {
    std::string line;
    std::getline(std::cin, line);
    int max_mm = std::stoi(line);

    std::vector<Sample> samples;
    while (std::getline(std::cin, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line == "//") break;
        std::istringstream in(line);
        Sample s;
        if (in >> s.name >> s.barcode) samples.push_back(s);
    }
    const std::size_t len = samples.empty() ? 0 : samples[0].barcode.size();

    for (std::size_t i = 0; i < samples.size(); ++i)
        for (std::size_t j = i + 1; j < samples.size(); ++j) {
            int d = mismatches(samples[i].barcode, samples[j].barcode);
            if (d <= 2 * max_mm)
                std::cout << "warning: " << samples[i].name << " and " << samples[j].name << " differ at " << d
                          << " positions\n";
        }

    long long ambiguous = 0, undetermined = 0;
    std::string header, seq, plus, qual;
    while (std::getline(std::cin, header) && std::getline(std::cin, seq) &&
           std::getline(std::cin, plus) && std::getline(std::cin, qual)) {
        for (std::string* s : {&header, &seq, &plus, &qual})
            if (!s->empty() && s->back() == '\r') s->pop_back();
        std::string id = header.substr(1, header.find_first_of(" \t") - 1);
        if (samples.empty() || seq.size() < len) {
            std::cout << id << " undetermined\n";
            ++undetermined;
            continue;
        }
        int best = 1 << 30;
        std::size_t best_index = 0, ties = 0;
        for (std::size_t k = 0; k < samples.size(); ++k) {
            int m = mismatches(seq, samples[k].barcode);
            if (m < best) {
                best = m;
                best_index = k;
                ties = 1;
            } else if (m == best) {
                ++ties;
            }
        }
        if (best > max_mm) {
            std::cout << id << " undetermined\n";
            ++undetermined;
        } else if (ties > 1) {
            std::cout << id << " ambiguous " << best << '\n';
            ++ambiguous;
        } else {
            std::cout << id << ' ' << samples[best_index].name << ' ' << best << '\n';
            ++samples[best_index].reads;
        }
    }
    for (const Sample& s : samples) std::cout << s.name << ' ' << s.reads << '\n';
    std::cout << "ambiguous " << ambiguous << '\n' << "undetermined " << undetermined << '\n';
}
```

```hint
Track the best mismatch count, which sample achieved it, and how many samples tie at that count, all in
one pass over the barcodes.
```

```hint
Barcodes contain only `A C G T`, so an uppercased `N` never equals a barcode base: a plain comparison
already counts it as a mismatch.
```

```stdin
1
s1 ACGTAC
s2 TTGCAA
s3 GGATCC
//
@r1
ACGTACGGGGG
+
IIIIIIIIIII
@r2
ACCTACGGGGG
+
IIIIIIIIIII
@r3
ttgcaaACGT
+
IIIIIIIIII
@r4
NNGTACAAAA
+
IIIIIIIIII
@r5
AAAAAAAAAA
+
IIIIIIIIII
```

```expected
r1 s1 0
r2 s1 1
r3 s2 0
r4 undetermined
r5 undetermined
s1 2
s2 1
s3 0
ambiguous 0
undetermined 2
```

```stdin
1
alpha AAAA
beta AATT
gamma CCCC
//
@x
AATAGG
+
IIIIII
@y
AAT
+
III
@z
CCCAAA
+
IIIIII
```

```expected hidden
warning: alpha and beta differ at 2 positions
x ambiguous 1
y undetermined
z gamma 1
alpha 0
beta 0
gamma 1
ambiguous 1
undetermined 1
```

```stdin
0
one ACGT
two ACGA
//
@a
ACGT
+
IIII
@b
ACGN
+
IIII
@c
acga
+
IIII
```

```expected hidden
a one 0
b undetermined
c two 0
one 1
two 1
ambiguous 0
undetermined 1
```
:::
