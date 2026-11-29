---
title: Streaming, Validation and Summary Statistics
summary: Processing files far larger than memory one record at a time, validating input with useful error messages, and the summary statistics every bioinformatician reports, including N50, L50, NG50 and length histograms.
---

## Think in streams

Sequencing files are big. A single human whole-genome run at 30× is about 100 GB of FASTQ, and an
assembly project can involve terabytes. The programs that survive this have one thing in common: they
**stream**. They read a record, process it, maybe write something, and forget it, so memory use stays
constant no matter how large the input is.

| Task | Streaming? |
| --- | --- |
| count reads, total bases, GC content, quality histogram | yes: keep running totals |
| filter or trim reads, convert FASTQ to FASTA | yes: one record in, zero or one out |
| N50 of an assembly | almost: keep only the **lengths**, not the sequences |
| sort reads, remove duplicates, build an index | no: needs memory proportional to the data (or external sorting) |

Before you write `std::vector<Record> all;`, ask whether you really need all of them at once.

## Fast line-based input

`std::getline` into a reused `std::string` is fast once the stream is unsynchronized from C stdio.
For parsing numbers out of a line without allocating, use `std::string_view` and `std::from_chars`:

```cpp run
#include <charconv>
#include <iostream>
#include <sstream>
#include <string>
#include <string_view>
#include <vector>

// Split a tab-separated line into views (no copies). The views point into `line`.
std::vector<std::string_view> split_tabs(std::string_view line) {
    std::vector<std::string_view> fields;
    std::size_t start = 0;
    while (true) {
        std::size_t tab = line.find('\t', start);
        fields.push_back(line.substr(start, tab - start));
        if (tab == std::string_view::npos) break;
        start = tab + 1;
    }
    return fields;
}

int main() {
    std::ios::sync_with_stdio(false);
    std::istringstream in("chr1\t100\t250\ngene7\nchr2\t5\t9\n");
    std::string line;
    long long total = 0;
    while (std::getline(in, line)) {
        auto f = split_tabs(line);
        if (f.size() < 3) {
            std::cout << "skipping malformed line: " << line << '\n';
            continue;
        }
        long long start = 0, end = 0;
        std::from_chars(f[1].data(), f[1].data() + f[1].size(), start);
        std::from_chars(f[2].data(), f[2].data() + f[2].size(), end);
        total += end - start;
    }
    std::cout << "total bases covered: " << total << '\n';
}
```

```output
skipping malformed line: gene7
total bases covered: 154
```

> **Warning:** A `std::string_view` doesn't own its characters. The views returned by `split_tabs` are
> valid only until `line` is modified, which the next `getline` does. Convert to numbers (or copy to a
> `std::string`) before reading the next line.

## Validate at the boundary, report precisely

When input is malformed, the worst outcome is a program that silently produces wrong numbers. The second
worst is "error: invalid input". A useful error says **where** (file, line, column) and **what**:

```
reads.fq: line 4: quality length 99 differs from sequence length 100
```

To report line numbers, count lines as you read them. Decide up front which problems are fatal (a
quality string of the wrong length: the record is unusable) and which deserve a warning (an unexpected
character in a description). Command-line tools exit with a nonzero status on fatal errors; in this
course's exercises, print the message and return 0, since the grader checks the output.

## Summary statistics for assemblies

A genome assembler (module 6) outputs **contigs**: long sequences it reconstructed, usually many
pieces rather than one per chromosome. The total length and the number of contigs say little, because
a thousand tiny contigs and three huge ones can add up to the same total. The standard measure of
contiguity is **N50**:

> Sort the contigs from longest to shortest and add up their lengths. **N50** is the length of the
> contig at which the running total first reaches **at least half** of the total length. **L50** is
> how many contigs that took.

Equivalently, half of the assembly is in contigs of length N50 or longer. Larger is better.

```
lengths sorted:  80  70  50  40  30  20  10        total = 300, half = 150
running total:   80 150 ...                          150 >= 150 at the 2nd contig
N50 = 70, L50 = 2
```

Variations: **N90** uses 90% instead of 50%. **NG50** uses half of the (estimated) **genome size**
instead of half the assembly size, so assemblies of different total sizes can be compared fairly; it's
undefined if the assembly covers less than half the genome. Assembly reports usually ignore contigs
shorter than some minimum, often 500 bp.

To avoid floating point, compare with integers: "running total ≥ half of total" is `2 * running >= total`,
and the 90% version is `10 * running >= 9 * total`.

```cpp run
#include <algorithm>
#include <functional>
#include <iostream>
#include <vector>

struct NxResult {
    long long length = 0, count = 0;
};

// The Nx statistic for x = num/den (1/2 for N50, 9/10 for N90).
NxResult nx(std::vector<long long> lengths, long long num, long long den) {
    std::sort(lengths.begin(), lengths.end(), std::greater<>());
    long long total = 0;
    for (long long l : lengths) total += l;
    long long running = 0;
    for (std::size_t i = 0; i < lengths.size(); ++i) {
        running += lengths[i];
        if (den * running >= num * total) return {lengths[i], static_cast<long long>(i) + 1};
    }
    return {};
}

int main() {
    std::vector<long long> contigs{30, 80, 10, 50, 40, 70, 20};
    auto n50 = nx(contigs, 1, 2), n90 = nx(contigs, 9, 10);
    std::cout << "N50 " << n50.length << " L50 " << n50.count << '\n';
    std::cout << "N90 " << n90.length << " L90 " << n90.count << '\n';
}
```

```output
N50 70 L50 2
N90 30 L90 5
```

## Length histograms

Read and contig lengths are best seen as a histogram. With bin width `B`, a length `len` falls into bin
`len / B` (integer division), which covers `[bin·B, bin·B + B − 1]`. Use a `std::map<long long, long long>`
from bin to count: it stays small and iterates in order. Print empty bins between the first and the
last non-empty one too, otherwise gaps in the distribution disappear from view.

:::quiz
Contig lengths are 100, 100, 100, 100 and 600. What are N50 and L50?

- [ ] N50 100, L50 4
- [x] N50 600, L50 1
- [ ] N50 100, L50 3
- [ ] N50 300, L50 2

The total is 1,000. Sorted descending, the first contig alone (600) already reaches at least half (500),
so N50 = 600 and L50 = 1. N50 is not the median contig length (that's 100).
:::

:::quiz
Why can't a program compute the **median** read length of a huge FASTQ file in a single pass with
constant memory, while it can compute the mean?

- [x] The mean needs only a running sum and count; the exact median needs to see (or store a summary of) all values.
- [ ] Medians require floating point.
- [ ] Reads must be sorted by name first.
- [ ] It can; both are equally easy.

The mean is a function of two running totals. An exact median depends on the order of all values.
Because read lengths are small integers, a **histogram** (count per length) is a tiny summary from
which the median, or any quantile, can be computed exactly.
:::

## Exercises

:::exercise N50 and N90 {easy}
Compute N50/L50 and N90/L90 of a set of contig lengths, using the definitions of this lesson: sort
descending; Nx is the length of the first contig at which the running total reaches at least x% of the
total, and Lx is its 1-based rank.

**Input:** contig lengths (positive integers) separated by whitespace, possibly none.
**Output:** `N50 A L50 B` on one line and `N90 C L90 D` on the next. With no contigs, all four values
are `0`.

```cpp starter
#include <iostream>
#include <vector>

int main() {
    std::vector<long long> lengths;
    long long len;
    while (std::cin >> len) lengths.push_back(len);
}
```

```cpp solution
#include <algorithm>
#include <functional>
#include <iostream>
#include <vector>

int main() {
    std::vector<long long> lengths;
    long long len;
    while (std::cin >> len) lengths.push_back(len);
    std::sort(lengths.begin(), lengths.end(), std::greater<>());
    long long total = 0;
    for (long long l : lengths) total += l;

    auto nx = [&](long long num, long long den) {
        long long running = 0;
        for (std::size_t i = 0; i < lengths.size(); ++i) {
            running += lengths[i];
            if (den * running >= num * total) return std::pair<long long, long long>{lengths[i], static_cast<long long>(i) + 1};
        }
        return std::pair<long long, long long>{0, 0};
    };
    auto [n50, l50] = nx(1, 2);
    auto [n90, l90] = nx(9, 10);
    std::cout << "N50 " << n50 << " L50 " << l50 << '\n' << "N90 " << n90 << " L90 " << l90 << '\n';
}
```

```hint
Sort with `std::greater<>()`, then walk the sorted lengths with a running total. Compare with integers:
`2 * running >= total` and `10 * running >= 9 * total`.
```

```stdin
30 80 10 50 40 70 20
```

```expected
N50 70 L50 2
N90 30 L90 5
```

```stdin
100 100 100 100 600
```

```expected hidden
N50 600 L50 1
N90 100 L90 4
```

```stdin

```

```expected hidden
N50 0 L50 0
N90 0 L90 0
```

```stdin
5 5
```

```expected hidden
N50 5 L50 1
N90 5 L90 2
```
:::

:::exercise Length histogram {medium}
Print a histogram of the sequence lengths in a FASTA file.

With bin width `B`, a sequence of length `len` goes into bin `len / B` (integer division). Print every
bin from the smallest non-empty bin to the largest non-empty bin, including empty bins in between, as

```
LO-HI COUNT BAR
```

where `LO = bin·B`, `HI = LO + B − 1`, and `BAR` is `#` repeated `(COUNT·30 + M/2) / M` times (integer
arithmetic), `M` being the largest count of any bin. When `BAR` is empty, the line ends after `COUNT`.

**Input:** line 1: `B` (`B >= 1`). Then a FASTA file (wrapped lines, blank lines and empty records
possible; an empty record has length 0).
**Output:** the histogram lines, or `no sequences` if the file has no records.

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    long long width;
    std::cin >> width;
    std::string line;
    std::getline(std::cin, line);
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

int main() {
    long long width = 1;
    std::cin >> width;
    std::string line;
    std::getline(std::cin, line);
    std::vector<long long> lengths;
    while (std::getline(std::cin, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty()) continue;
        if (line[0] == '>') lengths.push_back(0);
        else if (!lengths.empty()) lengths.back() += static_cast<long long>(line.size());
    }
    if (lengths.empty()) {
        std::cout << "no sequences\n";
        return 0;
    }
    std::map<long long, long long> bins;
    for (long long len : lengths) ++bins[len / width];
    long long max_count = 0;
    for (const auto& [bin, count] : bins) max_count = std::max(max_count, count);
    for (long long bin = bins.begin()->first; bin <= bins.rbegin()->first; ++bin) {
        auto it = bins.find(bin);
        long long count = it == bins.end() ? 0 : it->second;
        long long bar = (count * 30 + max_count / 2) / max_count;
        std::cout << bin * width << '-' << bin * width + width - 1 << ' ' << count;
        if (bar > 0) std::cout << ' ' << std::string(static_cast<std::size_t>(bar), '#');
        std::cout << '\n';
    }
}
```

```hint
Only the lengths matter, so keep a `std::vector<long long>` of lengths (or update the bins directly
when a record ends).
```

```hint
Iterate `bin` from `bins.begin()->first` to `bins.rbegin()->first` and look each one up, so empty bins
print a count of 0.
```

```stdin
10
>a
ACGTACGTACGT
>b
ACGTA
>c
ACGTACGTACGTACGTACG
>d
ACGTACGTAC
ACGTACGTAC
ACGTACGTAC
ACGTACG
```

```expected
0-9 1 ###############
10-19 2 ##############################
20-29 0
30-39 1 ###############
```

```stdin
100
>x
ACGT
>empty

>y
ACGT
ACGT
```

```expected hidden
0-99 3 ##############################
```

```stdin
5

```

```expected hidden
no sequences
```
:::

:::exercise FASTQ validator {hard}
Write a strict FASTQ validator. Read the input line by line (strip a trailing `\r` from each line),
counting lines from 1, and check records one after another. Stop at the **first** problem and print
`error line L: MESSAGE`, where `L` is the line on which the problem was found. If everything is fine,
print `ok R records, B bases`.

Where a new record would start, empty lines are skipped (between records and at the end of the file).
Inside a record every line counts, even an empty one. A record is four lines, checked in this order:

| Line | Check | `MESSAGE` |
| --- | --- | --- |
| 1 | starts with `@` | `header must start with '@'` |
| 1 | the ID (text after `@` up to the first space or tab) is not empty | `empty read ID` |
| 2 | every character is one of `A C G T N` (any case) | `invalid base 'X' at column C` |
| 3 | starts with `+` | `separator must start with '+'` |
| 3 | if there is text after `+`, it equals the header text after `@` | `separator does not match header` |
| 4 | every character has ASCII code 33 to 126 | `invalid quality character at column C` |
| 4 | the quality length equals the sequence length | `quality length Q differs from sequence length S` |

If the input ends in the middle of a record, report `truncated record` on the line number where the
next line of the record would have been. `X` is the offending character and `C` its 1-based column.

**Input:** a FASTQ file.
**Output:** one line.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    long long line_number = 0;
    while (std::getline(std::cin, line)) {
        ++line_number;
    }
}
```

```cpp solution
#include <iostream>
#include <optional>
#include <string>

class LineReader {
public:
    explicit LineReader(std::istream& in) : in_(in) {}
    bool next(std::string& line) {
        if (!std::getline(in_, line)) return false;
        ++number_;
        if (!line.empty() && line.back() == '\r') line.pop_back();
        return true;
    }
    long long number() const { return number_; }

private:
    std::istream& in_;
    long long number_ = 0;
};

bool valid_base(char c) {
    switch (c) {
        case 'A': case 'C': case 'G': case 'T': case 'N':
        case 'a': case 'c': case 'g': case 't': case 'n':
            return true;
        default:
            return false;
    }
}

// Returns an error message (with its line number) or nothing; counts records and bases.
std::optional<std::string> validate(LineReader& reader, long long& records, long long& bases) {
    std::string header, seq, sep, qual;
    auto at = [&](long long line, const std::string& msg) {
        return std::optional<std::string>("error line " + std::to_string(line) + ": " + msg);
    };
    while (true) {
        do {
            if (!reader.next(header)) return std::nullopt;   // clean end of input
        } while (header.empty());
        const long long h = reader.number();
        if (header[0] != '@') return at(h, "header must start with '@'");
        if (header.size() == 1 || header[1] == ' ' || header[1] == '\t') return at(h, "empty read ID");

        if (!reader.next(seq)) return at(h + 1, "truncated record");
        for (std::size_t i = 0; i < seq.size(); ++i)
            if (!valid_base(seq[i]))
                return at(h + 1, std::string("invalid base '") + seq[i] + "' at column " + std::to_string(i + 1));

        if (!reader.next(sep)) return at(h + 2, "truncated record");
        if (sep.empty() || sep[0] != '+') return at(h + 2, "separator must start with '+'");
        if (sep.size() > 1 && sep.compare(1, std::string::npos, header, 1, std::string::npos) != 0)
            return at(h + 2, "separator does not match header");

        if (!reader.next(qual)) return at(h + 3, "truncated record");
        for (std::size_t i = 0; i < qual.size(); ++i) {
            unsigned char c = static_cast<unsigned char>(qual[i]);
            if (c < 33 || c > 126) return at(h + 3, "invalid quality character at column " + std::to_string(i + 1));
        }
        if (qual.size() != seq.size())
            return at(h + 3, "quality length " + std::to_string(qual.size()) + " differs from sequence length " +
                                 std::to_string(seq.size()));
        ++records;
        bases += static_cast<long long>(seq.size());
    }
}

int main() {
    LineReader reader(std::cin);
    long long records = 0, bases = 0;
    if (auto error = validate(reader, records, bases)) std::cout << *error << '\n';
    else std::cout << "ok " << records << " records, " << bases << " bases\n";
}
```

```hint
Wrap `std::getline` in a tiny class that also strips `\r` and counts lines. Then the validator reads
the four lines of a record with four calls, each of which can fail (truncated record).
```

```hint
Remember the header's line number `h`; the other three lines of the record are `h + 1`, `h + 2` and
`h + 3`, which is also the right number to report when one of them is missing.
```

```hint
`sep.compare(1, npos, header, 1, npos)` compares the text after `+` with the text after `@` without
creating substrings.
```

```stdin
@r1 lane=1
ACGTN
+r1 lane=1
IIII#

@r2
acgt
+
@@@@
```

```expected
ok 2 records, 9 bases
```

```stdin
@r1
ACGT
+
IIII
@r2
ACGU
+
IIII
```

```expected hidden
error line 6: invalid base 'U' at column 4
```

```stdin
@r1
ACGT
+
IIII
@r2
ACGT
+r3
IIII
```

```expected hidden
error line 7: separator does not match header
```

```stdin
@r1
ACGTACGT
+
IIIIIII
```

```expected hidden
error line 4: quality length 7 differs from sequence length 8
```

```stdin
@r1
ACGT
+
IIII
@r2
AC
```

```expected hidden
error line 7: truncated record
```

```stdin
@r1
ACGT
-
IIII
```

```expected hidden
error line 3: separator must start with '+'
```

```stdin

>r1
ACGT
```

```expected hidden
error line 2: header must start with '@'
```

```stdin
@ r1
A
+
I
```

```expected hidden
error line 1: empty read ID
```

```stdin

```

```expected hidden
ok 0 records, 0 bases
```

```stdin
@r1

+

@r2
A
+
é
```

```expected hidden
error line 8: invalid quality character at column 1
```
:::
