---
title: The FASTA Format
summary: Parsing FASTA robustly (multiple records, wrapped lines, blank lines, CRLF, empty records), a streaming reader class, writing wrapped output, and fast input in C++.
---

## The format

**FASTA** is the simplest and most common sequence format: a header line starting with `>`, followed
by the sequence on one or more lines. A file holds any number of such **records**:

```
>NC_001422.1 Escherichia phage phiX174, complete genome
GAGTTTTATCGCTTCCATGACGCAGAAGTTAACACTTTCGGATATTTCTGATGAGTCGAAAAATTATCTT
GATAAAGCAGGAATTACTACTGCTTGTTTACGAATTAAATCGAAGTGGACTGCTGGCGGAAAATGAGAAA
>seq2 a short one
ACGT
```

- The header's first word (up to the first space or tab) is the **ID** (`NC_001422.1`); the rest is a
  free-text **description**. Tools refer to records by ID.
- The sequence is usually **wrapped** at 60, 70 or 80 characters per line, but any line length is
  legal, including the whole sequence on one line. Line breaks carry no meaning: join the lines.
- The same format holds DNA, RNA or protein; nothing in the file says which.

That's the whole spec, and it's informal, so real files are messy. A robust reader should handle:

| Situation | What to do |
| --- | --- |
| Windows line endings (`\r\n`) | strip a trailing `\r` from every line |
| blank lines (between records, at the end) | skip them |
| spaces or tabs inside sequence lines | drop them |
| a record with an empty sequence (`>id` followed directly by `>`) | keep it, with length 0 |
| lowercase (soft-masked) bases | keep or uppercase, but decide consciously |
| text before the first `>` | an error (or skip it, with a warning) |
| no newline at the end of the last line | handle it (`std::getline` does) |

## A robust parser

```cpp run
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

struct FastaRecord {
    std::string id, description, sequence;
};

std::vector<FastaRecord> read_fasta(std::istream& in) {
    std::vector<FastaRecord> records;
    std::string line;
    while (std::getline(in, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();   // CRLF
        if (line.empty()) continue;                                  // blank line
        if (line[0] == '>') {
            FastaRecord r;
            std::size_t space = line.find_first_of(" \t");
            r.id = line.substr(1, space == std::string::npos ? std::string::npos : space - 1);
            if (space != std::string::npos) r.description = line.substr(space + 1);
            records.push_back(std::move(r));
        } else if (!records.empty()) {
            for (char c : line)
                if (c != ' ' && c != '\t') records.back().sequence += c;
        } else {
            throw std::runtime_error("sequence data before the first '>' header");
        }
    }
    return records;
}

int main() {
    // A messy file: CRLF endings, blank lines, an empty record, no final newline.
    std::istringstream file(">chr1 the first one\r\nACGTAC\r\nGTT\r\n\r\n>empty\r\n>chr2\r\nac gt\r\n\r\nNNNN");
    for (const FastaRecord& r : read_fasta(file))
        std::cout << r.id << " [" << r.description << "] " << r.sequence.size() << ' ' << r.sequence << '\n';
}
```

```output
chr1 [the first one] 9 ACGTACGTT
empty [] 0
chr2 [] 8 acgtNNNN
```

> **Pitfall:** Forgetting the `\r` is the classic FASTA bug. The sequence then contains `\r` characters,
> the lengths are off by one per line, and printing an ID followed by text makes the cursor jump back to
> the start of the line, so the output looks garbled in a terminal while the file looks fine in an
> editor.

## Streaming instead of loading everything

`read_fasta` keeps every record in memory. That's fine for a few genes, but a sequencing run or a large
genome doesn't fit, and most tasks (count, filter, convert, compute statistics) need only **one record
at a time**. A streaming reader returns records one by one; it must look one line ahead to know where
a record ends, because the end of a record is "the next header" or end of file.

```cpp run
#include <iostream>
#include <sstream>
#include <string>

struct FastaRecord {
    std::string id, sequence;
};

class FastaReader {
public:
    explicit FastaReader(std::istream& in) : in_(in) {}

    // Reads the next record into r. Returns false at the end of the input.
    bool next(FastaRecord& r) {
        if (!have_header_ && !advance_to_header()) return false;
        r.id = pending_header_.substr(1, pending_header_.find_first_of(" \t") - 1);
        r.sequence.clear();
        have_header_ = false;
        std::string line;
        while (std::getline(in_, line)) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            if (line.empty()) continue;
            if (line[0] == '>') {          // the next record starts: keep its header for later
                pending_header_ = line;
                have_header_ = true;
                break;
            }
            r.sequence += line;
        }
        return true;
    }

private:
    bool advance_to_header() {
        std::string line;
        while (std::getline(in_, line)) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            if (!line.empty() && line[0] == '>') {
                pending_header_ = line;
                return true;
            }
        }
        return false;
    }

    std::istream& in_;
    std::string pending_header_;
    bool have_header_ = false;
};

int main() {
    std::istringstream file(">a\nAC\nGT\n>b desc\n\n>c\nTTT\n");
    FastaReader reader(file);
    FastaRecord r;                       // reused: its strings keep their capacity
    while (reader.next(r)) std::cout << r.id << ' ' << r.sequence.size() << '\n';
}
```

```output
a 4
b 0
c 3
```

`find_first_of` returns `npos` when there is no space; `npos - 1` is still a huge number, so
`substr(1, npos - 1)` simply takes everything after the `>`. Reusing one `FastaRecord` avoids
reallocating its strings for every record.

## Writing FASTA

Write the header, then the sequence in slices of a fixed width. `std::string_view` avoids copying
each slice:

```cpp run
#include <algorithm>
#include <iostream>
#include <string>
#include <string_view>

void write_fasta(std::ostream& out, std::string_view header, std::string_view seq, std::size_t width) {
    out << '>' << header << '\n';
    for (std::size_t i = 0; i < seq.size(); i += width) out << seq.substr(i, width) << '\n';
}

int main() {
    write_fasta(std::cout, "demo wrapped at 8", "ACGTACGTACGTACGTAC", 8);
}
```

```output
>demo wrapped at 8
ACGTACGT
ACGTACGT
AC
```

## Fast input

For big files, the C++ streams need two settings to be fast:

```cpp
int main() {
    std::ios::sync_with_stdio(false);   // don't keep cin/cout in sync with C's stdio
    std::cin.tie(nullptr);              // don't flush cout before every read from cin
    // ...
}
```

Also print `'\n'` rather than `std::endl` (which flushes every line), reuse `std::string` buffers
across `getline` calls, and append to strings you `reserve`d when you know the size. With these, a
`getline` loop reads hundreds of MB per second.

:::quiz
A FASTA file was saved on Windows and contains `>r1\r\nACGT\r\nAC\r\n`. A parser joins the lines but
does not strip `\r`. What length does it report for `r1`?

- [ ] 6
- [ ] 7
- [x] 8
- [ ] 10

`std::getline` removes the `\n` but keeps the `\r`, so the two lines are `"ACGT\r"` and `"AC\r"`: 5 + 3 = 8
characters, two of which are carriage returns.
:::

:::quiz
Which of these lines can start a new record in a FASTA file?

- [x] `>chr1`
- [x] `>`
- [ ] `@chr1`
- [ ] ` >chr1`

Any line whose first character is `>` is a header, even with an empty ID (a bad idea, but legal). `@`
starts a FASTQ record, and a line with a leading space is not a header.
:::

## Exercises

:::exercise Record lengths {easy}
Print the ID and the sequence length of every record in a FASTA file. The ID is the header text after
`>` up to the first space or tab. Sequence lines may be wrapped, there may be blank lines, and a record
may have an empty sequence.

**Input:** a FASTA file.
**Output:** one line `ID LENGTH` per record, in input order.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::vector<std::pair<std::string, std::size_t>> records;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty()) continue;
        if (line[0] == '>') {
            std::size_t space = line.find_first_of(" \t");
            records.emplace_back(line.substr(1, space == std::string::npos ? std::string::npos : space - 1), 0);
        } else if (!records.empty()) {
            for (char c : line)
                if (c != ' ' && c != '\t') ++records.back().second;
        }
    }
    for (const auto& [id, length] : records) std::cout << id << ' ' << length << '\n';
}
```

```hint
Keep a vector of `(id, length)` pairs. A header pushes a new pair; any other non-empty line adds its
length to the last pair.
```

```hint
Records with an empty sequence still need a line of output, so create the entry when you see the
header, not when you see sequence.
```

```stdin
>seq1 first sequence
ACGTACGTAC
GTAC
>seq2
GGGG
```

```expected
seq1 14
seq2 4
```

```stdin

>a	tab-separated description
ACGT

ACG
>empty
>b
A
```

```expected hidden
a 7
empty 0
b 1
```
:::

:::exercise Rewrap FASTA {medium}
Rewrite a FASTA file so that every sequence is uppercase and wrapped at exactly `W` characters per line
(the last line of a record may be shorter). Headers are printed unchanged (minus any trailing `\r`);
blank lines are dropped; a record with an empty sequence prints only its header.

**Input:** line 1: the width `W` (`W >= 1`). Then a FASTA file.
**Output:** the rewrapped FASTA.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::size_t width;
    std::cin >> width;
    std::string line;
    std::getline(std::cin, line);   // finish the first line
    while (std::getline(std::cin, line)) {
        std::cout << line << '\n';
    }
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <string>
#include <string_view>

void flush(const std::string& header, const std::string& seq, std::size_t width, bool have) {
    if (!have) return;
    std::cout << header << '\n';
    std::string_view s = seq;
    for (std::size_t i = 0; i < s.size(); i += width) std::cout << s.substr(i, width) << '\n';
}

int main() {
    std::size_t width = 60;
    std::cin >> width;
    std::string line, header, seq;
    std::getline(std::cin, line);
    bool have = false;
    while (std::getline(std::cin, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty()) continue;
        if (line[0] == '>') {
            flush(header, seq, width, have);
            header = line;
            seq.clear();
            have = true;
        } else {
            for (char c : line)
                if (!std::isspace(static_cast<unsigned char>(c)))
                    seq += static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
        }
    }
    flush(header, seq, width, have);
}
```

```hint
Collect one record at a time (header + joined sequence) and print it when the next header arrives,
and once more at the end of the input.
```

```stdin
5
>r1 demo
acgtacgtac
gt
>r2
TTTT
```

```expected
>r1 demo
ACGTA
CGTAC
GT
>r2
TTTT
```

```stdin
3
>x

>y two
ac
gtN
nnA

```

```expected hidden
>x
>y two
ACG
TNN
NA
```
:::

:::exercise Highest GC content {medium}
Find the record with the highest GC content. GC content is the percentage of `G` and `C` among the
known bases `A C G T` (case-insensitive; `N` and other characters are ignored). Records with no known
bases are skipped. On a tie, keep the record that appears **first**.

**Input:** a FASTA file (wrapped lines, blank lines possible).
**Output:** the ID of the winning record on one line and its GC percentage with 6 decimals on the next,
or `none` if no record has a known base.

```cpp starter
#include <iomanip>
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <cctype>
#include <iomanip>
#include <iostream>
#include <string>

struct Counts {
    std::string id;
    long long gc = 0, known = 0;
};

int main() {
    std::string line;
    Counts current, best;
    bool in_record = false, have_best = false;
    auto finish = [&] {
        if (!in_record || current.known == 0) return;
        // compare gc/known > best.gc/best.known without floating point
        if (!have_best || current.gc * best.known > best.gc * current.known) {
            best = current;
            have_best = true;
        }
    };
    while (std::getline(std::cin, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty()) continue;
        if (line[0] == '>') {
            finish();
            current = Counts{line.substr(1, line.find_first_of(" \t") - 1)};
            in_record = true;
            continue;
        }
        for (char raw : line) {
            char c = static_cast<char>(std::toupper(static_cast<unsigned char>(raw)));
            if (c == 'G' || c == 'C') ++current.gc;
            if (c == 'A' || c == 'C' || c == 'G' || c == 'T') ++current.known;
        }
    }
    finish();
    if (!have_best) {
        std::cout << "none\n";
        return 0;
    }
    std::cout << best.id << '\n'
              << std::fixed << std::setprecision(6)
              << 100.0 * static_cast<double>(best.gc) / static_cast<double>(best.known) << '\n';
}
```

```hint
Compare fractions exactly with integers: `a/b > c/d` is `a*d > c*b` for positive denominators. That
makes "first record wins a tie" reliable, which floating point can't promise.
```

```stdin
>Rosalind_6404
CCTGCGGAAGATCGGCACTAGAATAGCCAGAACCGTTTCTCTGAGGCTTCCGGCCTTCCC
TCCCACTAATAATTCTGAGG
>Rosalind_5959
CCATCGGTAGCGCATCCTTAGTCCAATTAAGTCCCTATCCAGGCGCTCCGCCGAAGGTCT
ATATCCATTTGTCAGCAGACACGC
>Rosalind_0808
CCACCCTCGTGGTATGGCTAGGCATTCAGGAACCGGAGAACGCTTCAGACCAGCCCGGAC
TGGGAACCTGCGGGCAGTAGGTGGAAT
```

```expected
Rosalind_0808
60.919540
```

```stdin
>a
ATGC
>b
NNNNNNNN
>c
ggcc
atgc
>d desc
GGCCNNNN
ATGC
```

```expected hidden
c
75.000000
```

```stdin
>only_n
NNNN
>empty
```

```expected hidden
none
```
:::

:::exercise Extract regions {medium}
Implement a mini `samtools faidx`: load a FASTA file and print the regions asked for.

**Input:** a FASTA file, then a line containing only `//`, then one query per line:
`ID:START-END` (1-based, inclusive) or `ID:START-END:-` for the reverse complement of that region.

**Output:** for each query, a FASTA record with header `>` followed by the query text exactly as given,
and the region on one line (uppercase; the reverse complement maps `A C G T` and leaves other
characters unchanged). Clip `END` to the sequence length. If the ID doesn't exist, or `START` is less
than 1 or greater than the clipped `END`, print `error: QUERY` instead of a record.

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    std::map<std::string, std::string> genome;
    std::string line;
    while (std::getline(std::cin, line) && line != "//") {
    }
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <map>
#include <string>

int main() {
    std::map<std::string, std::string> genome;
    std::string line, current;
    while (std::getline(std::cin, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line == "//") break;
        if (line.empty()) continue;
        if (line[0] == '>') {
            current = line.substr(1, line.find_first_of(" \t") - 1);
            genome[current];
        } else {
            for (char c : line)
                if (!std::isspace(static_cast<unsigned char>(c)))
                    genome[current] += static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
        }
    }
    std::string query;
    while (std::getline(std::cin, query)) {
        if (!query.empty() && query.back() == '\r') query.pop_back();
        if (query.empty()) continue;
        std::string q = query;
        bool reverse = false;
        if (q.size() >= 2 && q.compare(q.size() - 2, 2, ":-") == 0) {
            reverse = true;
            q.resize(q.size() - 2);
        }
        std::size_t colon = q.rfind(':'), dash = q.rfind('-');
        auto it = colon == std::string::npos ? genome.end() : genome.find(q.substr(0, colon));
        if (it == genome.end() || dash == std::string::npos || dash < colon) {
            std::cout << "error: " << query << '\n';
            continue;
        }
        long long start = std::stoll(q.substr(colon + 1, dash - colon - 1));
        long long end = std::stoll(q.substr(dash + 1));
        end = std::min<long long>(end, static_cast<long long>(it->second.size()));
        if (start < 1 || start > end) {
            std::cout << "error: " << query << '\n';
            continue;
        }
        std::string region = it->second.substr(static_cast<std::size_t>(start - 1), static_cast<std::size_t>(end - start + 1));
        if (reverse) {
            std::reverse(region.begin(), region.end());
            for (char& c : region) c = c == 'A' ? 'T' : c == 'T' ? 'A' : c == 'C' ? 'G' : c == 'G' ? 'C' : c;
        }
        std::cout << '>' << query << '\n' << region << '\n';
    }
}
```

```hint
Load the records into a `std::map<std::string, std::string>` from ID to sequence. Parse a query with
`rfind(':')` and `rfind('-')` after removing an optional `:-` suffix (IDs may contain `:` themselves).
```

```hint
Convert the 1-based inclusive `[START, END]` to `substr(START - 1, END - START + 1)` only after clipping
and checking.
```

```stdin
>chr1 test
ACGTACGTTT
GGCC
>chr2
nnACGT
//
chr1:3-8
chr1:11-20
chr2:1-4:-
```

```expected
>chr1:3-8
GTACGT
>chr1:11-20
GGCC
>chr2:1-4:-
GTNN
```

```stdin
>x
AAAACCCCGGGG
//
x:5-8:-
y:1-2
x:13-15
x:0-3
x:12-12
```

```expected hidden
>x:5-8:-
GGGG
error: y:1-2
error: x:13-15
error: x:0-3
>x:12-12
G
```
:::
