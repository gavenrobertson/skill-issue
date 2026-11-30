---
title: "Style & Readability: Challenges"
summary: Build the tools that enforce style (a naming checker, a comment and magic-number auditor, a function-size reporter, a re-indenter) and refactor a C-style report into readable modern C++ without changing its output.
---

These problems turn the module's advice into **tools**, the way real teams do: style that is checked by a
program doesn't depend on reviewers' patience. Each one is a small, precisely specified program. Read the
spec twice; the hidden tests cover the edge cases the spec mentions.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
#define SQUARE(x) x * x
constexpr int square(int x) { return x * x; }

int main() {
    std::cout << SQUARE(1 + 2) << ' ' << square(1 + 2) << '\n';
}
```

- [ ] `9 9`
- [x] `5 9`
- [ ] `7 9`
- [ ] It does not compile.

The macro is plain text substitution: `SQUARE(1 + 2)` becomes `1 + 2 * 1 + 2`, which is `5`. The
`constexpr` function receives the value `3` and returns `9`. This is why ES.31 says not to use macros for
"functions".
:::

:::quiz
What does this print?

```cpp
struct Counter {
    int count = 0;
    void add(int count) { count += count; }
};

int main() {
    Counter c;
    c.add(5);
    std::cout << c.count << '\n';
}
```

- [ ] `5`
- [ ] `10`
- [x] `0`
- [ ] It does not compile.

Inside `add`, the parameter `count` shadows the member, so `count += count` doubles the **parameter** and
the member stays `0`. A member naming convention (`count_`, `m_count`) or `-Wshadow` prevents this.
:::

## Problems

:::exercise Naming convention checker {hard}
Write a checker that enforces the naming rules of the Google or the LLVM style guide.

**Splitting a name into words.** First, if the name starts with `k` followed by an uppercase letter, drop
the `k`. Then split it into words: an underscore separates words (and is dropped); a new word also starts
at an uppercase letter that follows a lowercase letter or a digit (`openFile`, `utf8Decoder`), and at an
uppercase letter that follows another uppercase letter **and** is followed by a lowercase letter
(`HTTPServer` is `HTTP` + `Server`). Words are then lowercased. Like Google, this checker treats acronyms
as words: `HTTPServer` should be spelled `HttpServer`.

**Styles** built from the lowercase words:

| Style | Example (`max`, `size`) |
| --- | --- |
| snake | `max_size` |
| member | `max_size_` (snake plus a trailing underscore) |
| pascal | `MaxSize` (each word with its first letter uppercased) |
| camel | `maxSize` (like pascal, but the first word stays lowercase) |
| kconst | `kMaxSize` (`k` followed by pascal) |
| screaming | `MAX_SIZE` |

**Rules** by kind:

| Kind | google | llvm |
| --- | --- | --- |
| `type` | pascal | pascal |
| `function` | pascal | camel |
| `variable` | snake | pascal |
| `member` | member | pascal |
| `constant` | kconst | pascal |
| `enumerator` | kconst | pascal |
| `macro` | screaming | screaming |
| `namespace` | snake | snake |

A name **follows** the rule if it is exactly equal to its own words rendered in the required style.

**Input:** `google` or `llvm` on the first line, then declarations `kind name`, one per line. Names
contain only letters, digits and underscores and have at least one letter.
**Output:** for each violating declaration (numbered from 1, not counting the first line),
`line N: KIND 'NAME' should be 'SUGGESTION'`, where the suggestion is the name's words in the required
style. Then `V violation(s)`, or `all names follow STYLE` if there were none.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string convention;
    std::cin >> convention;
    std::string kind, name;
    while (std::cin >> kind >> name) {
    }
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <map>
#include <string>
#include <vector>

namespace {

bool is_upper(char c) { return std::isupper(static_cast<unsigned char>(c)) != 0; }
bool is_lower(char c) { return std::islower(static_cast<unsigned char>(c)) != 0; }
bool is_digit(char c) { return std::isdigit(static_cast<unsigned char>(c)) != 0; }
char to_upper(char c) { return static_cast<char>(std::toupper(static_cast<unsigned char>(c))); }
char to_lower(char c) { return static_cast<char>(std::tolower(static_cast<unsigned char>(c))); }

std::vector<std::string> split_words(std::string name) {
    if (name.size() >= 2 && name[0] == 'k' && is_upper(name[1])) name.erase(0, 1);
    std::vector<std::string> words;
    std::string current;
    auto flush = [&] {
        if (!current.empty()) words.push_back(current);
        current.clear();
    };
    for (std::size_t i = 0; i < name.size(); ++i) {
        const char c = name[i];
        if (c == '_') {
            flush();
            continue;
        }
        if (is_upper(c) && !current.empty()) {
            const char prev = name[i - 1];
            const bool next_lower = i + 1 < name.size() && is_lower(name[i + 1]);
            if (is_lower(prev) || is_digit(prev) || (is_upper(prev) && next_lower)) flush();
        }
        current += to_lower(c);
    }
    flush();
    return words;
}

std::string capitalized(std::string word) {
    if (!word.empty()) word[0] = to_upper(word[0]);
    return word;
}

std::string join(const std::vector<std::string>& words, bool upper) {
    std::string out;
    for (const auto& w : words) {
        if (!out.empty()) out += '_';
        for (char c : w) out += upper ? to_upper(c) : c;
    }
    return out;
}

std::string render(const std::vector<std::string>& words, const std::string& style) {
    if (style == "snake") return join(words, false);
    if (style == "member") return join(words, false) + '_';
    if (style == "screaming") return join(words, true);
    std::string out;
    for (std::size_t i = 0; i < words.size(); ++i) {
        out += (style == "camel" && i == 0) ? words[i] : capitalized(words[i]);
    }
    return style == "kconst" ? "k" + out : out;
}

const std::map<std::string, std::map<std::string, std::string>> kRules = {
    {"google",
     {{"type", "pascal"}, {"function", "pascal"}, {"variable", "snake"}, {"member", "member"},
      {"constant", "kconst"}, {"enumerator", "kconst"}, {"macro", "screaming"}, {"namespace", "snake"}}},
    {"llvm",
     {{"type", "pascal"}, {"function", "camel"}, {"variable", "pascal"}, {"member", "pascal"},
      {"constant", "pascal"}, {"enumerator", "pascal"}, {"macro", "screaming"}, {"namespace", "snake"}}},
};

}  // namespace

int main() {
    std::string convention;
    std::cin >> convention;
    const auto& rules = kRules.at(convention);

    int line = 0;
    int violations = 0;
    std::string kind, name;
    while (std::cin >> kind >> name) {
        ++line;
        const std::string expected = render(split_words(name), rules.at(kind));
        if (expected != name) {
            std::cout << "line " << line << ": " << kind << " '" << name << "' should be '" << expected
                      << "'\n";
            ++violations;
        }
    }
    if (violations == 0) std::cout << "all names follow " << convention << '\n';
    else std::cout << violations << " violation(s)\n";
}
```

```hint
Write `split_words(name)` and `render(words, style)` first. Then "does it follow the rule?" is just
`render(split_words(name), style) == name`, and the suggestion comes for free.
```

```hint
While splitting, when you meet an uppercase letter and the current word is not empty, look at the
previous character and the next one to decide whether to start a new word.
```

```stdin
google
type HttpServer
type HTTPServer
function AddEntry
function add_entry
variable table_name
variable tableName
member size_
member size
constant kMaxRetries
constant MAX_RETRIES
enumerator kRed
macro MY_ASSERT
namespace my_project
namespace MyProject
```

```expected
line 2: type 'HTTPServer' should be 'HttpServer'
line 4: function 'add_entry' should be 'AddEntry'
line 6: variable 'tableName' should be 'table_name'
line 8: member 'size' should be 'size_'
line 10: constant 'MAX_RETRIES' should be 'kMaxRetries'
line 14: namespace 'MyProject' should be 'my_project'
6 violation(s)
```

```stdin
llvm
function openFile
function OpenFile
variable Leader
variable leader_count
member NumElements
constant kMaxDepth
type ast_context
macro llvmDebug
```

```expected
line 2: function 'OpenFile' should be 'openFile'
line 4: variable 'leader_count' should be 'LeaderCount'
line 6: constant 'kMaxDepth' should be 'MaxDepth'
line 7: type 'ast_context' should be 'AstContext'
line 8: macro 'llvmDebug' should be 'LLVM_DEBUG'
5 violation(s)
```

```stdin
llvm
type Parser
function isFoo
variable Boats
namespace sys
```

```expected hidden
all names follow llvm
```

```stdin
google
variable utf8_decoder
type Utf8Decoder
function parseJSON2Xml
constant kHTTPTimeoutMs
variable x
constant kA
member Count_
```

```expected hidden
line 3: function 'parseJSON2Xml' should be 'ParseJson2Xml'
line 4: constant 'kHTTPTimeoutMs' should be 'kHttpTimeoutMs'
line 7: member 'Count_' should be 'count_'
3 violation(s)
```
:::

:::exercise Refactor the sales report {hard}
This sales report was written in C style: macros, `printf`, fixed-size `char` arrays and arrays of
structs, magic numbers and one giant `main`. It also has two silent limits: it ignores everything after
8 rows, and it truncates region names longer than 7 characters.

Rewrite it as modern, readable C++: `std::string`, standard containers, named `constexpr` constants, small
functions, iostreams. The output must stay **exactly** the same for inputs the old program handled, and
the two limits must disappear.

**Input:** sales rows `region product units unit_price` until the end of input (words have no spaces).
**Output:**

- one line per region, sorted by region name:
  `REGION: N sales, revenue R, commission C`, where `N` is the number of rows, `R` the sum of
  `units * unit_price` over the region's rows (added in input order), and the commission is 5% of `R`
  when `R` is at least 1000, otherwise 0;
- `total: N sales, revenue R`, where `R` adds the regions' revenues in the printed order;
- `best product: P (U units)`: the product with the most units over all rows (ties: the smallest name);
- for empty input, just `no sales`.

All money values have two decimals.

```cpp starter
#include <cstdio>
#include <cstring>

#define MAX_ROWS 8
#define MAX_REGIONS 8

struct Row {
    char region[8];
    char product[16];
    int units;
    double price;
};

struct RegionTotal {
    char name[8];
    int sales;
    double revenue;
};

struct ProductTotal {
    char name[16];
    int units;
};

int main() {
    Row rows[MAX_ROWS];
    int n = 0;
    char rbuf[64], pbuf[64];
    int units;
    double price;
    while (scanf("%63s %63s %d %lf", rbuf, pbuf, &units, &price) == 4) {
        if (n < MAX_ROWS) {
            strncpy(rows[n].region, rbuf, 7);
            rows[n].region[7] = '\0';
            strncpy(rows[n].product, pbuf, 15);
            rows[n].product[15] = '\0';
            rows[n].units = units;
            rows[n].price = price;
            n++;
        }
    }
    if (n == 0) {
        printf("no sales\n");
        return 0;
    }
    RegionTotal totals[MAX_REGIONS];
    int nt = 0;
    for (int i = 0; i < n; i++) {
        int j;
        for (j = 0; j < nt; j++)
            if (strcmp(totals[j].name, rows[i].region) == 0) break;
        if (j == nt) {
            strcpy(totals[nt].name, rows[i].region);
            totals[nt].sales = 0;
            totals[nt].revenue = 0;
            nt++;
        }
        totals[j].sales += 1;
        totals[j].revenue += rows[i].units * rows[i].price;
    }
    for (int a = 0; a < nt; a++)
        for (int b = 0; b + 1 < nt - a; b++)
            if (strcmp(totals[b].name, totals[b + 1].name) > 0) {
                RegionTotal t = totals[b];
                totals[b] = totals[b + 1];
                totals[b + 1] = t;
            }
    double grand = 0;
    int sales = 0;
    for (int i = 0; i < nt; i++) {
        double c = totals[i].revenue >= 1000 ? totals[i].revenue * 0.05 : 0;
        printf("%s: %d sales, revenue %.2f, commission %.2f\n", totals[i].name, totals[i].sales,
               totals[i].revenue, c);
        grand += totals[i].revenue;
        sales += totals[i].sales;
    }
    printf("total: %d sales, revenue %.2f\n", sales, grand);
    ProductTotal products[MAX_ROWS];
    int np = 0;
    for (int i = 0; i < n; i++) {
        int j;
        for (j = 0; j < np; j++)
            if (strcmp(products[j].name, rows[i].product) == 0) break;
        if (j == np) {
            strcpy(products[np].name, rows[i].product);
            products[np].units = 0;
            np++;
        }
        products[j].units += rows[i].units;
    }
    int best = 0;
    for (int i = 1; i < np; i++)
        if (products[i].units > products[best].units ||
            (products[i].units == products[best].units && strcmp(products[i].name, products[best].name) < 0))
            best = i;
    printf("best product: %s (%d units)\n", products[best].name, products[best].units);
    return 0;
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <map>
#include <string>
#include <vector>

constexpr double kCommissionThreshold = 1000.0;
constexpr double kCommissionRate = 0.05;

struct Sale {
    std::string region;
    std::string product;
    int units = 0;
    double unit_price = 0.0;
};

struct RegionSummary {
    int sales = 0;
    double revenue = 0.0;
};

std::vector<Sale> read_sales(std::istream& in) {
    std::vector<Sale> sales;
    Sale sale;
    while (in >> sale.region >> sale.product >> sale.units >> sale.unit_price) sales.push_back(sale);
    return sales;
}

std::map<std::string, RegionSummary> summarize_by_region(const std::vector<Sale>& sales) {
    std::map<std::string, RegionSummary> regions;
    for (const Sale& sale : sales) {
        RegionSummary& summary = regions[sale.region];
        ++summary.sales;
        summary.revenue += sale.units * sale.unit_price;
    }
    return regions;
}

double commission(double revenue) {
    return revenue >= kCommissionThreshold ? revenue * kCommissionRate : 0.0;
}

std::pair<std::string, int> best_product(const std::vector<Sale>& sales) {
    std::map<std::string, int> units_by_product;
    for (const Sale& sale : sales) units_by_product[sale.product] += sale.units;
    auto best = units_by_product.begin();
    for (auto it = units_by_product.begin(); it != units_by_product.end(); ++it) {
        if (it->second > best->second) best = it;   // map order breaks ties by smallest name
    }
    return *best;
}

void print_report(std::ostream& out, const std::vector<Sale>& sales) {
    if (sales.empty()) {
        out << "no sales\n";
        return;
    }
    out << std::fixed << std::setprecision(2);
    double total_revenue = 0.0;
    int total_sales = 0;
    for (const auto& [region, summary] : summarize_by_region(sales)) {
        out << region << ": " << summary.sales << " sales, revenue " << summary.revenue
            << ", commission " << commission(summary.revenue) << '\n';
        total_revenue += summary.revenue;
        total_sales += summary.sales;
    }
    out << "total: " << total_sales << " sales, revenue " << total_revenue << '\n';
    const auto [product, units] = best_product(sales);
    out << "best product: " << product << " (" << units << " units)\n";
}

int main() {
    print_report(std::cout, read_sales(std::cin));
}
```

```hint
A `std::map<std::string, RegionSummary>` keyed by region gives you grouping **and** sorted output in one
container, replacing both the linear search and the bubble sort.
```

```hint
To keep the output identical, add revenues in the same order as the old program: per region in input
order, and the grand total in sorted region order.
```

```stdin
north widget 10 25.50
south gadget 3 99.99
north gadget 40 30
east widget 1 5
```

```expected
east: 1 sales, revenue 5.00, commission 0.00
north: 2 sales, revenue 1455.00, commission 72.75
south: 1 sales, revenue 299.97, commission 0.00
total: 4 sales, revenue 1759.97
best product: gadget (43 units)
```

```stdin
```

```expected
no sales
```

```stdin
west bolt 100 0.25
west nut 100 0.25
```

```expected hidden
west: 2 sales, revenue 50.00, commission 0.00
total: 2 sales, revenue 50.00
best product: bolt (100 units)
```

```stdin
northeast lamp 2 10
south lamp 1 10
northwest desk 50 20
northeast chair 3 15
south desk 1 100
north lamp 4 10
north chair 9 15
east lamp 1 10
east desk 2 100
west lamp 3 10
```

```expected hidden
east: 2 sales, revenue 210.00, commission 0.00
north: 2 sales, revenue 175.00, commission 0.00
northeast: 2 sales, revenue 65.00, commission 0.00
northwest: 1 sales, revenue 1000.00, commission 50.00
south: 2 sales, revenue 110.00, commission 0.00
west: 1 sales, revenue 30.00, commission 0.00
total: 10 sales, revenue 1590.00
best product: desk (53 units)
```

```checks
mustnot #\s*define :: Replace the macros with constexpr constants (or remove the limits).
mustnot \b(printf|scanf|strcpy|strncpy|strcmp)\b :: Use iostreams and std::string instead of the C library.
mustnot \bchar\s+\w+\s*\[ :: No fixed-size char arrays.
must std::string :: Store text in std::string.
must \bconstexpr\b :: Name the commission threshold and rate with constexpr constants.
mustnot \b1000\b[\s\S]*\b1000\b :: The commission threshold should appear only once.
```
:::

:::exercise Comment and magic-number auditor {hard}
Write an auditor that reads C++ source and reports three kinds of findings.

For each line, first find its **comment**: the first `//` that is not inside a string literal. String
literals start and end with `"`, and `\"` inside a string does not end it. Everything before the comment
is the **code**, the text after `//` (with surrounding spaces trimmed) is the **comment text**. The input
has no block comments and no character literals.

1. **Magic numbers** (only if the code part does not contain the word `const` or `constexpr`): a number is
   a maximal run of letters, digits, `.` and `'` that starts with a digit and is not preceded by a letter,
   digit or `_`. Numbers inside string literals don't count. Every number whose text is not `0`, `1` or `2`
   is reported as `L: magic number TEXT`, in order of appearance.
2. **TODO without owner:** the comment text starts with `TODO` but not with `TODO(`:
   `L: TODO without owner`.
3. **Commented-out code:** the comment text ends with `;`, `{` or `}`: `L: commented-out code`.

Lines are numbered from 1. Findings for one line come in the order above. Finally print `N finding(s)` or
`clean`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "clean\n";
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <regex>
#include <string>

namespace {

bool is_ident_char(char c) {
    return std::isalnum(static_cast<unsigned char>(c)) != 0 || c == '_';
}

std::string trim(const std::string& s) {
    const auto first = s.find_first_not_of(" \t");
    if (first == std::string::npos) return "";
    const auto last = s.find_last_not_of(" \t");
    return s.substr(first, last - first + 1);
}

struct SplitLine {
    std::string code;          // with string literal contents blanked out
    std::string comment;       // trimmed, empty if none
    bool has_comment = false;
};

SplitLine split_line(const std::string& line) {
    SplitLine result;
    bool in_string = false;
    for (std::size_t i = 0; i < line.size(); ++i) {
        const char c = line[i];
        if (in_string) {
            if (c == '\\' && i + 1 < line.size()) {
                result.code += "  ";
                ++i;
            } else if (c == '"') {
                in_string = false;
                result.code += c;
            } else {
                result.code += ' ';
            }
            continue;
        }
        if (c == '"') {
            in_string = true;
            result.code += c;
        } else if (c == '/' && i + 1 < line.size() && line[i + 1] == '/') {
            result.has_comment = true;
            result.comment = trim(line.substr(i + 2));
            break;
        } else {
            result.code += c;
        }
    }
    return result;
}

bool is_number_char(char c) {
    return std::isalnum(static_cast<unsigned char>(c)) != 0 || c == '.' || c == '\'';
}

int audit_line(int number, const std::string& line) {
    const SplitLine parts = split_line(line);
    int findings = 0;
    static const std::regex kConstWord(R"(\b(const|constexpr)\b)");
    if (!std::regex_search(parts.code, kConstWord)) {
        const std::string& code = parts.code;
        for (std::size_t i = 0; i < code.size(); ++i) {
            if (!std::isdigit(static_cast<unsigned char>(code[i]))) continue;
            if (i > 0 && is_ident_char(code[i - 1])) {
                while (i < code.size() && is_number_char(code[i])) ++i;   // part of an identifier
                continue;
            }
            std::size_t end = i;
            while (end < code.size() && is_number_char(code[end])) ++end;
            const std::string text = code.substr(i, end - i);
            if (text != "0" && text != "1" && text != "2") {
                std::cout << number << ": magic number " << text << '\n';
                ++findings;
            }
            i = end;
        }
    }
    if (parts.has_comment) {
        const std::string& text = parts.comment;
        if (text.starts_with("TODO") && !text.starts_with("TODO(")) {
            std::cout << number << ": TODO without owner\n";
            ++findings;
        }
        if (!text.empty() && (text.back() == ';' || text.back() == '{' || text.back() == '}')) {
            std::cout << number << ": commented-out code\n";
            ++findings;
        }
    }
    return findings;
}

}  // namespace

int main() {
    std::string line;
    int number = 0;
    int findings = 0;
    while (std::getline(std::cin, line)) findings += audit_line(++number, line);
    if (findings == 0) std::cout << "clean\n";
    else std::cout << findings << " finding(s)\n";
}
```

```hint
Write one function that splits a line into "code with string contents blanked out" and "comment text".
Every rule then works on one of the two parts, and strings can no longer confuse you.
```

```hint
When you meet a digit, look at the previous character: if it is a letter, digit or `_`, the digit is part
of an identifier like `x86` or `utf8`, so skip the whole run.
```

```stdin
constexpr int kLimit = 100;
int buffer = 4096;  // TODO: shrink this
for (int i = 0; i < 2; ++i) {}
// int old = 7;
```

```expected
2: magic number 4096
2: TODO without owner
4: commented-out code
3 finding(s)
```

```stdin
int main() {
    return 0;
}
```

```expected
clean
```

```stdin
std::cout << "port 8080 // not a comment" << 443; // TODO(ana): remove {
auto v = x86 + utf8_len * 3.5f + 1'000'000;
const double rate = 0.075; // NOTE: TODO(bob) owns this
if (n > 0x1F) { // close }
s = "\"7\"" + 9;
```

```expected hidden
1: magic number 443
1: commented-out code
2: magic number 3.5f
2: magic number 1'000'000
4: magic number 0x1F
4: commented-out code
5: magic number 9
7 finding(s)
```
:::

:::exercise Function size reporter {hard}
Long functions with many parameters are a smell (F.2, F.3, and Google's "prefer small and focused
functions"). Write a reporter for simplified C++ source.

**Brace counting.** Track the brace depth while reading the source, counting `{` and `}` except inside
string literals (`"..."`, where `\"` does not end the string) and after a `//` on that line.

**Function definitions.** A line read at depth 0 starts a function definition if, after trimming spaces,
it contains `(` and ends with `{`. The function's name is the identifier (letters, digits, `_`) right
before the first `(` on that line, ignoring spaces between them. The definition ends on the line where
the depth returns to 0. Its **length** counts lines from the header line to the closing line, inclusive.
Its **parameter count** is 0 if the text between the first `(` and its matching `)` is empty or `void`
(after trimming); otherwise 1 plus the number of commas in that text that are not nested inside `()`,
`<>`, `[]` or `{}`. Other blocks at depth 0 (like `struct X {`) are not functions; nothing nested inside
any block is reported.

**Input:** `max_lines max_params` on the first line, then the source.
**Output:** for each function in order, `NAME: L lines, P params`, followed by ` [too long]` if
`L > max_lines` and ` [too many params]` if `P > max_params` (both if both). Then
`F function(s), X flagged`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    int max_lines = 0, max_params = 0;
    std::cin >> max_lines >> max_params;
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <string>
#include <vector>

namespace {

std::string trim(const std::string& s) {
    const auto first = s.find_first_not_of(" \t");
    if (first == std::string::npos) return "";
    const auto last = s.find_last_not_of(" \t");
    return s.substr(first, last - first + 1);
}

bool is_ident_char(char c) {
    return std::isalnum(static_cast<unsigned char>(c)) != 0 || c == '_';
}

// Net change in brace depth for one line, ignoring strings and // comments.
int brace_delta(const std::string& line) {
    int delta = 0;
    bool in_string = false;
    for (std::size_t i = 0; i < line.size(); ++i) {
        const char c = line[i];
        if (in_string) {
            if (c == '\\') ++i;
            else if (c == '"') in_string = false;
            continue;
        }
        if (c == '"') in_string = true;
        else if (c == '/' && i + 1 < line.size() && line[i + 1] == '/') break;
        else if (c == '{') ++delta;
        else if (c == '}') --delta;
    }
    return delta;
}

std::string function_name(const std::string& header) {
    std::size_t end = header.find('(');
    while (end > 0 && header[end - 1] == ' ') --end;
    std::size_t begin = end;
    while (begin > 0 && is_ident_char(header[begin - 1])) --begin;
    return header.substr(begin, end - begin);
}

int parameter_count(const std::string& header) {
    const std::size_t open = header.find('(');
    int depth = 0;
    int commas = 0;
    std::string text;
    for (std::size_t i = open + 1; i < header.size(); ++i) {
        const char c = header[i];
        if (c == ')' && depth == 0) break;
        if (c == '(' || c == '<' || c == '[' || c == '{') ++depth;
        if (c == ')' || c == '>' || c == ']' || c == '}') --depth;
        if (c == ',' && depth == 0) ++commas;
        text += c;
    }
    const std::string params = trim(text);
    if (params.empty() || params == "void") return 0;
    return commas + 1;
}

struct FunctionInfo {
    std::string name;
    int lines = 0;
    int params = 0;
};

}  // namespace

int main() {
    int max_lines = 0;
    int max_params = 0;
    std::cin >> max_lines >> max_params;
    std::string line;
    std::getline(std::cin, line);

    std::vector<FunctionInfo> functions;
    int depth = 0;
    bool in_function = false;
    while (std::getline(std::cin, line)) {
        const std::string trimmed = trim(line);
        if (depth == 0 && trimmed.find('(') != std::string::npos && !trimmed.empty() &&
            trimmed.back() == '{') {
            functions.push_back({function_name(trimmed), 0, parameter_count(trimmed)});
            in_function = true;
        }
        if (in_function) ++functions.back().lines;
        depth += brace_delta(line);
        if (depth <= 0) {
            depth = 0;
            in_function = false;
        }
    }

    int flagged = 0;
    for (const auto& f : functions) {
        std::cout << f.name << ": " << f.lines << " lines, " << f.params << " params";
        const bool too_long = f.lines > max_lines;
        const bool too_many = f.params > max_params;
        if (too_long) std::cout << " [too long]";
        if (too_many) std::cout << " [too many params]";
        std::cout << '\n';
        if (too_long || too_many) ++flagged;
    }
    std::cout << functions.size() << " function(s), " << flagged << " flagged\n";
}
```

```hint
Process the source line by line with one `depth` variable. Decide whether a line starts a function
**before** applying that line's braces; decide whether the function ended **after**.
```

```hint
For parameters, walk from the first `(` with a nesting counter; a comma counts only at nesting 0, and
the `)` at nesting 0 ends the list. `std::map<int, int> m` then has one parameter, not two.
```

```stdin
5 3
#include <iostream>

int add(int a, int b) {
    return a + b;
}

void run(void) {
    std::cout << "{";
    for (int i = 0; i < 3; ++i) {
        std::cout << i;
    }
    std::cout << "}";
}
```

```expected
add: 3 lines, 2 params
run: 7 lines, 0 params [too long]
2 function(s), 1 flagged
```

```stdin
10 2
struct Point {
    int x, y;
    int sum() const {
        return x + y;
    }
};
std::map<int, int> build(std::map<int, int> base, std::function<void(int, int)> cb, int n) {
    return base; // }
}
int main () {
}
```

```expected
build: 3 lines, 3 params [too many params]
main: 2 lines, 0 params
2 function(s), 1 flagged
```

```stdin
3 0
static int f() { return 1; }
int g(int x) {
  if (x) { return 1; } else {
    return 2;
  }
}
```

```expected hidden
g: 5 lines, 1 params [too long] [too many params]
1 function(s), 1 flagged
```
:::

:::exercise Re-indenter {hard}
Write a tiny formatter in the spirit of clang-format: it fixes indentation and blank lines, nothing else.

- Each line is stripped of leading and trailing spaces and tabs.
- The **depth** at the start of a line is the number of `{` minus the number of `}` on all previous lines,
  ignoring braces inside string literals (`"..."`, where `\"` does not end the string) and after `//` on
  each line. The depth never goes below 0.
- A non-empty line is indented with 4 spaces per level of its **indent**: the depth at its start, minus 1
  if the stripped line starts with `}`, and also minus 1 if the stripped line is exactly `public:`,
  `private:` or `protected:` (never below 0).
- Blank lines: at most one blank line in a row is kept, and blank lines at the very start and very end of
  the output are removed.

**Input:** source lines until the end of input.
**Output:** the re-formatted source.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << line << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

namespace {

constexpr int kIndentWidth = 4;

std::string strip(const std::string& s) {
    const auto first = s.find_first_not_of(" \t");
    if (first == std::string::npos) return "";
    const auto last = s.find_last_not_of(" \t");
    return s.substr(first, last - first + 1);
}

int brace_delta(const std::string& line) {
    int delta = 0;
    bool in_string = false;
    for (std::size_t i = 0; i < line.size(); ++i) {
        const char c = line[i];
        if (in_string) {
            if (c == '\\') ++i;
            else if (c == '"') in_string = false;
            continue;
        }
        if (c == '"') in_string = true;
        else if (c == '/' && i + 1 < line.size() && line[i + 1] == '/') break;
        else if (c == '{') ++delta;
        else if (c == '}') --delta;
    }
    return delta;
}

bool is_access_specifier(const std::string& s) {
    return s == "public:" || s == "private:" || s == "protected:";
}

}  // namespace

int main() {
    std::vector<std::string> output;
    int depth = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        const std::string text = strip(line);
        if (text.empty()) {
            if (!output.empty() && !output.back().empty()) output.push_back("");
        } else {
            int indent = depth;
            if (text.front() == '}') --indent;
            if (is_access_specifier(text)) --indent;
            if (indent < 0) indent = 0;
            output.push_back(std::string(static_cast<std::size_t>(indent * kIndentWidth), ' ') + text);
        }
        depth += brace_delta(text);
        if (depth < 0) depth = 0;
    }
    while (!output.empty() && output.back().empty()) output.pop_back();
    for (const auto& out : output) std::cout << out << '\n';
}
```

```hint
Keep the output lines in a `std::vector<std::string>`: then "at most one blank line in a row" means
"don't push an empty line if the last pushed line is empty", and trailing blank lines are popped at the end.
```

```stdin
int main() {
if (true) {
return 1;
}
}
```

```expected
int main() {
    if (true) {
        return 1;
    }
}
```

```stdin


class Widget {
  public:
        Widget() {}
private:
   int x_ = 0;



};


```

```expected
class Widget {
public:
    Widget() {}
private:
    int x_ = 0;

};
```

```stdin
void f() {
	std::cout << "}}}"; // {{
	if (a) {
	b();
	} else {
	c("\"{");
	}
}
}
x();
```

```expected hidden
void f() {
    std::cout << "}}}"; // {{
    if (a) {
        b();
    } else {
        c("\"{");
    }
}
}
x();
```
:::
