---
title: Representing Sequences
summary: Alphabets for DNA and protein, IUPAC ambiguity codes as 4-bit masks, validating input, and packing DNA into 2 bits per base with a small PackedDna class.
---

## Alphabets

Before storing a sequence, decide which characters it may contain. Real files use more than `ACGT`:

| Alphabet | Characters | Where you see it |
| --- | --- | --- |
| DNA | `A C G T` | the core four bases |
| DNA with unknowns | `A C G T N` | assemblies and reads (`N` = could be anything) |
| RNA | `A C G U` | transcripts |
| IUPAC nucleotide codes | the 15 codes below | primers, enzyme sites, consensus sequences |
| protein | 20 letters, plus `X` (unknown), `*` (stop), rarely `B Z U O` | protein databases |
| soft-masked | any of the above in lowercase | repeats flagged by RepeatMasker |
| gaps | `-` (sometimes `.`) | alignments only |

## IUPAC ambiguity codes

When a position can be one of several bases (a primer designed to match several species, an enzyme
that accepts any base at one position, a heterozygous site), the IUPAC code names the **set**:

| Code | Bases | Mnemonic | Code | Bases | Mnemonic |
| --- | --- | --- | --- | --- | --- |
| `A` | A | | `K` | G, T | Keto |
| `C` | C | | `M` | A, C | aMino |
| `G` | G | | `B` | C, G, T | not A (B follows A) |
| `T` | T | | `D` | A, G, T | not C |
| `R` | A, G | puRine | `H` | A, C, T | not G |
| `Y` | C, T | pYrimidine | `V` | A, C, G | not T (V follows U) |
| `S` | C, G | Strong (3 H-bonds) | `N` | A, C, G, T | aNy |
| `W` | A, T | Weak (2 H-bonds) | | | |

The clean way to program with them is to represent each code as a **4-bit set**: bit 0 = A, bit 1 =
C, bit 2 = G, bit 3 = T. Then `R = A|G = 0b0101`, `N = 0b1111`, and "does code `x` allow base `y`?" is
just `(mask(x) & mask(y)) != 0`. Complementing a code means swapping the A and T bits and the C and G
bits, which turns `R` into `Y`, `K` into `M`, `B` into `V`, and leaves `S`, `W`, `N` unchanged.

```cpp run
#include <array>
#include <cstdint>
#include <iostream>
#include <string>

constexpr std::array<std::uint8_t, 256> make_masks() {
    std::array<std::uint8_t, 256> m{};          // 0 = not a nucleotide code
    const char* codes = "ACGTRYSWKMBDHVN";
    const std::uint8_t bits[] = {1, 2, 4, 8, 1 | 4, 2 | 8, 2 | 4, 1 | 8, 4 | 8, 1 | 2,
                                 2 | 4 | 8, 1 | 4 | 8, 1 | 2 | 8, 1 | 2 | 4, 15};
    for (int i = 0; codes[i]; ++i) {
        m[static_cast<unsigned char>(codes[i])] = bits[i];
        m[static_cast<unsigned char>(codes[i] - 'A' + 'a')] = bits[i];   // lowercase too
    }
    m['U'] = m['u'] = 8;                          // U is T
    return m;
}
constexpr auto MASK = make_masks();

bool matches(char pattern_code, char base) {
    return (MASK[static_cast<unsigned char>(pattern_code)] & MASK[static_cast<unsigned char>(base)]) != 0;
}

int main() {
    std::cout << std::boolalpha;
    std::cout << matches('R', 'A') << ' ' << matches('R', 'C') << ' ' << matches('N', 't') << '\n';
    // HinfI cuts at GANTC: find it in a sequence
    const std::string site = "GANTC", dna = "AAGACTCTTGATTCGG";
    for (std::size_t i = 0; i + site.size() <= dna.size(); ++i) {
        bool ok = true;
        for (std::size_t k = 0; k < site.size() && ok; ++k) ok = matches(site[k], dna[i + k]);
        if (ok) std::cout << "GANTC at " << i + 1 << ": " << dna.substr(i, site.size()) << '\n';
    }
}
```

```output
true false true
GANTC at 3: GACTC
GANTC at 10: GATTC
```

## Validating input

Data from outside your program is never trustworthy: files get truncated, people paste protein into a
DNA tool, editors add `\r` at line ends. Validate once, at the boundary, and report errors with a
position a human can find (1-based line and column numbers).

```cpp run
#include <iostream>
#include <optional>
#include <string>
#include <string_view>

// Returns the 0-based index of the first character that is not A/C/G/T/N (any case), if any.
std::optional<std::size_t> first_invalid(std::string_view s) {
    for (std::size_t i = 0; i < s.size(); ++i) {
        switch (s[i]) {
            case 'A': case 'C': case 'G': case 'T': case 'N':
            case 'a': case 'c': case 'g': case 't': case 'n':
                break;
            default:
                return i;
        }
    }
    return std::nullopt;
}

int main() {
    for (std::string_view s : {"ACGTNacgtn", "ACGU", "MKVL"}) {
        if (auto bad = first_invalid(s)) std::cout << s << ": invalid '" << s[*bad] << "' at column " << *bad + 1 << '\n';
        else std::cout << s << ": ok\n";
    }
}
```

```output
ACGTNacgtn: ok
ACGU: invalid 'U' at column 4
MKVL: invalid 'M' at column 1
```

## Why 2 bits per base?

A `std::string` spends a whole byte (8 bits) per base, but four symbols need only **2 bits**:

| Base | Code | Bits |
| --- | --- | --- |
| A | 0 | `00` |
| C | 1 | `01` |
| G | 2 | `10` |
| T | 3 | `11` |

This particular assignment has two lovely properties:

- **the complement is `3 − code`, which is `code ^ 3`**: A (00) ↔ T (11), C (01) ↔ G (10);
- **integer order is alphabetical order**, so comparing packed values compares sequences
  lexicographically (you'll use that for k-mers in the next module).

Packing four bases per byte cuts memory by 4×: the 3.1 Gb human genome drops from 3.1 GB to about
775 MB, and much more of it fits in the CPU caches. The price is that `N`, lowercase and IUPAC codes
can't be stored. Real formats keep those as side lists: the UCSC `.2bit` format stores the 2-bit
bases plus a list of **N blocks** and a list of **lowercase (mask) blocks**, each as (start, length).
Since genomes have few long runs of `N`, the side lists are tiny.

## A packed DNA class

Store 32 bases per `std::uint64_t`. Base `i` lives in word `i / 32`, at bit offset `2 · (i % 32)`:

```cpp run
#include <cstdint>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

class PackedDna {
public:
    void push_back(char base) {
        std::uint64_t code = encode(base);
        if (size_ % 32 == 0) words_.push_back(0);
        words_.back() |= code << (2 * (size_ % 32));
        ++size_;
    }
    char operator[](std::size_t i) const {
        return "ACGT"[(words_[i / 32] >> (2 * (i % 32))) & 3];
    }
    std::size_t size() const { return size_; }
    std::size_t bytes() const { return words_.size() * sizeof(std::uint64_t); }

    PackedDna reverse_complement() const {
        PackedDna rc;
        for (std::size_t i = size_; i-- > 0;) rc.push_code(code_at(i) ^ 3);   // complement = code ^ 3
        return rc;
    }
    std::string to_string() const {
        std::string s;
        s.reserve(size_);
        for (std::size_t i = 0; i < size_; ++i) s += (*this)[i];
        return s;
    }

private:
    static std::uint64_t encode(char base) {
        switch (base) {
            case 'A': case 'a': return 0;
            case 'C': case 'c': return 1;
            case 'G': case 'g': return 2;
            case 'T': case 't': return 3;
            default: throw std::invalid_argument(std::string("cannot pack '") + base + "'");
        }
    }
    std::uint64_t code_at(std::size_t i) const { return (words_[i / 32] >> (2 * (i % 32))) & 3; }
    void push_code(std::uint64_t code) {
        if (size_ % 32 == 0) words_.push_back(0);
        words_.back() |= code << (2 * (size_ % 32));
        ++size_;
    }

    std::vector<std::uint64_t> words_;
    std::size_t size_ = 0;
};

int main() {
    PackedDna dna;
    for (char c : std::string("ACGTTGCAACGTACGTAAACCCGGGTTTACGTACGT")) dna.push_back(c);
    std::cout << dna.size() << " bases in " << dna.bytes() << " bytes\n";
    std::cout << dna.to_string() << '\n' << dna.reverse_complement().to_string() << '\n';
    try {
        dna.push_back('N');
    } catch (const std::invalid_argument& e) {
        std::cout << "error: " << e.what() << '\n';
    }
}
```

```output
36 bases in 16 bytes
ACGTTGCAACGTACGTAAACCCGGGTTTACGTACGT
ACGTACGTAAACCCGGGTTTACGTACGTTGCAACGT
error: cannot pack 'N'
```

> **Note:** `1 << 40` with a plain `int` 1 is undefined behavior (the shift exceeds the width of `int`).
> When shifting codes into 64-bit words, make sure the left operand is already 64-bit, as in
> `code << (2 * k)` with `std::uint64_t code`, or write `std::uint64_t{1} << 40`.

:::quiz
With `A=0, C=1, G=2, T=3`, what is the 2-bit code of the complement of `G`, and how do you compute it?

- [ ] `2`, it is unchanged
- [x] `1`, as `2 ^ 3`
- [ ] `3`, as `2 + 1`
- [ ] `0`, as `~2`

The complement of G is C, code 1. XOR with `0b11` flips both bits: `10 ^ 11 = 01`. `~2` would flip all
64 bits, not just the two that matter.
:::

:::quiz
Which IUPAC codes match **both** `A` and `G`?

- [x] `R`
- [ ] `Y`
- [x] `D`
- [x] `N`
- [ ] `S`

`R` = {A, G}, `D` = {A, G, T} and `N` = everything all contain A and G. `Y` = {C, T} contains neither,
`S` = {C, G} contains G but not A.
:::

## Exercises

:::exercise Validate DNA lines {easy}
Check each input line and report whether it is a valid DNA sequence over `A C G T N` (uppercase or
lowercase).

**Input:** any number of lines.
**Output:** for each line, `line K: ok` or `line K: invalid 'X' at column C`, where `K` is the 1-based
line number and `X` is the **first** invalid character at 1-based column `C`. An empty line is `ok`.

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

bool valid(char c) {
    switch (c) {
        case 'A': case 'C': case 'G': case 'T': case 'N':
        case 'a': case 'c': case 'g': case 't': case 'n':
            return true;
        default:
            return false;
    }
}

int main() {
    std::string line;
    long long number = 0;
    while (std::getline(std::cin, line)) {
        ++number;
        std::size_t bad = 0;
        while (bad < line.size() && valid(line[bad])) ++bad;
        std::cout << "line " << number << ": ";
        if (bad == line.size()) std::cout << "ok\n";
        else std::cout << "invalid '" << line[bad] << "' at column " << bad + 1 << '\n';
    }
}
```

```hint
Count lines yourself as you read them. `std::find_if_not` or a simple loop gives the first bad index.
```

```stdin
ACGTACGT
acgtnNNN
ACGU
```

```expected
line 1: ok
line 2: ok
line 3: invalid 'U' at column 4
```

```stdin
MKV
ACG TT

NNNN-A
```

```expected hidden
line 1: invalid 'M' at column 1
line 2: invalid ' ' at column 4
line 3: ok
line 4: invalid '-' at column 5
```
:::

:::exercise Search with IUPAC codes {medium}
Find every occurrence of a pattern written with IUPAC codes in a DNA sequence.

A pattern position matches a sequence base if the base belongs to the code's set (table above). Both
are case-insensitive. A sequence character that is not `A C G T` (for example `N`) matches **nothing**:
an unknown base can't confirm a site.

**Input:** line 1: the pattern (IUPAC codes, at least one). Line 2: the sequence.
**Output:** the 1-based start positions of all matches (overlapping ones included) separated by
spaces, or `none`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string pattern, dna;
    std::cin >> pattern >> dna;
}
```

```cpp solution
#include <array>
#include <cstdint>
#include <iostream>
#include <string>

constexpr std::array<std::uint8_t, 256> make_masks() {
    std::array<std::uint8_t, 256> m{};
    const char* codes = "ACGTRYSWKMBDHVN";
    const std::uint8_t bits[] = {1, 2, 4, 8, 1 | 4, 2 | 8, 2 | 4, 1 | 8, 4 | 8, 1 | 2,
                                 2 | 4 | 8, 1 | 4 | 8, 1 | 2 | 8, 1 | 2 | 4, 15};
    for (int i = 0; codes[i]; ++i) {
        m[static_cast<unsigned char>(codes[i])] = bits[i];
        m[static_cast<unsigned char>(codes[i] - 'A' + 'a')] = bits[i];
    }
    return m;
}
constexpr auto MASK = make_masks();

std::uint8_t base_bit(char c) {
    switch (c) {
        case 'A': case 'a': return 1;
        case 'C': case 'c': return 2;
        case 'G': case 'g': return 4;
        case 'T': case 't': return 8;
        default: return 0;   // N and anything else match nothing
    }
}

int main() {
    std::string pattern, dna;
    std::cin >> pattern >> dna;
    bool any = false;
    for (std::size_t i = 0; i + pattern.size() <= dna.size(); ++i) {
        bool ok = true;
        for (std::size_t k = 0; k < pattern.size() && ok; ++k)
            ok = (MASK[static_cast<unsigned char>(pattern[k])] & base_bit(dna[i + k])) != 0;
        if (ok) {
            std::cout << (any ? " " : "") << i + 1;
            any = true;
        }
    }
    std::cout << (any ? "" : "none") << '\n';
}
```

```hint
Give the pattern side the full IUPAC mask, but give the sequence side only the four single-base bits
(`A=1, C=2, G=4, T=8`, anything else `0`). Then `N` in the sequence automatically matches nothing.
```

```stdin
GANTC
AAGACTCTTGATTCGG
```

```expected
3 10
```

```stdin
RRYY
aagcttNNcgAGtt
```

```expected hidden
2 11
```

```stdin
CCWGG
ccaggCCTGGccngg
```

```expected hidden
1 6
```

```stdin
ACGT
ACG
```

```expected hidden
none
```
:::

:::exercise Pack DNA into 64-bit words {medium}
Pack a DNA sequence into 64-bit words exactly as the `PackedDna` class does: `A=0, C=1, G=2, T=3`, base
`i` (0-based) stored in bits `2·(i % 32)` and `2·(i % 32) + 1` of word `i / 32`, unused bits zero.

Then, **using only the packed words** (not the input string), print the reverse complement.

**Input:** one line with a sequence over `A C G T` (uppercase, possibly empty).
**Output:** line 1: the number of words. Then one line per word in lowercase hexadecimal, padded to
16 digits. Last line: the reverse complement (an empty line for an empty sequence).

```cpp starter
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string dna;
    std::getline(std::cin, dna);
    std::vector<std::uint64_t> words;
}
```

```cpp solution
#include <cstdint>
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

std::uint64_t encode(char c) {
    switch (c) {
        case 'A': return 0;
        case 'C': return 1;
        case 'G': return 2;
        default: return 3;
    }
}

int main() {
    std::string dna;
    std::getline(std::cin, dna);
    std::vector<std::uint64_t> words((dna.size() + 31) / 32, 0);
    for (std::size_t i = 0; i < dna.size(); ++i) words[i / 32] |= encode(dna[i]) << (2 * (i % 32));

    std::cout << words.size() << '\n';
    for (std::uint64_t w : words) std::cout << std::hex << std::setw(16) << std::setfill('0') << w << '\n';
    std::cout << std::dec;

    std::string rc;
    for (std::size_t i = dna.size(); i-- > 0;) {
        std::uint64_t code = (words[i / 32] >> (2 * (i % 32))) & 3;
        rc += "ACGT"[code ^ 3];
    }
    std::cout << rc << '\n';
}
```

```hint
The number of words is `(n + 31) / 32`. Set a base with `words[i / 32] |= code << (2 * (i % 32))`,
where `code` is a `std::uint64_t` so the shift is 64-bit.
```

```hint
Print hex with `std::hex << std::setw(16) << std::setfill('0')`. Read base `i` back with
`(words[i / 32] >> (2 * (i % 32))) & 3`, and complement it with `^ 3`.
```

```stdin
ACGT
```

```expected
1
00000000000000e4
ACGT
```

```stdin
TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTGA
```

```expected hidden
2
ffffffffffffffff
0000000000000002
TCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
```

```stdin

```

```expected hidden
0

```

```stdin
CAGGT
```

```expected hidden
1
00000000000003a1
ACCTG
```
:::
