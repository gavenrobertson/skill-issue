---
title: "Code Review and Refactoring: Challenges"
summary: Hard problems from real code review and modernization work - a complete legacy-to-modern refactor of a C-style inventory program with strict checks, a cyclomatic complexity analyzer, a token-aware rename tool, a review bot that scans unified diffs, and a bug hunt with several planted defects.
---

These problems are the daily work of a code reviewer and of whoever inherits a legacy codebase. Two of them
are about **changing code**: a full modernization where the output must stay byte-for-byte identical while
strict checks forbid every C idiom, and a bug hunt where the specification is right and the code isn't.
The other three **build review tools**: the kind of scripts that run in CI and comment on pull requests.

## Warm-up: predict the output

:::quiz
What does this print?

```cpp
#define DOUBLE(x) x + x
std::cout << 3 * DOUBLE(2) << ' ' << DOUBLE(1) * 10;
```

- [ ] `12 20`
- [x] `8 11`
- [ ] `8 20`
- [ ] `12 11`

`3 * DOUBLE(2)` expands to `3 * 2 + 2` = 8, and `DOUBLE(1) * 10` to `1 + 1 * 10` = 11. A
`constexpr int twice(int x) { return x + x; }` gives `12 20`.
:::

:::quiz
A reviewer sees this code. What does it print?

```cpp
std::vector<int> prices{10, 20, 30};
for (auto p : prices) p *= 2;
int total = 0;
for (const auto& p : prices) total += p;
std::cout << total;
```

- [ ] `120`
- [x] `60`
- [ ] It doesn't compile: `p` is a copy
- [ ] Undefined behavior

`auto p` is a copy of each element, so doubling it changes nothing in the vector. It needs `auto& p`. This
is one of the most common review findings in C++ code.
:::

## Problems

:::exercise Modernize the inventory report {hard}
This inventory program is written in C style: `malloc`, fixed-size `char` buffers, `strcpy`-family
functions, `scanf`/`printf`, `#define`, `typedef`, a plain `enum`, `NULL`, C casts, `qsort` and error codes
written through output parameters. It also has **limits** nobody asked for: at most 8 items, and names
truncated to 11 characters.

Rewrite it in modern C++. The output must stay **exactly** the same for every input the old program
handled correctly, and the limits must go: any number of items, names of any length.

**Input:** commands separated by whitespace, until the end of input:

| Command | Effect and output |
| --- | --- |
| `add NAME CATEGORY QTY PRICE` | adds an item (`PRICE` in cents; `CATEGORY` is `tools`, `parts`, or anything else meaning `other`) and prints `added NAME`; if `NAME` exists, adds `QTY` to its stock, replaces its price and its category stays, printing `updated NAME` |
| `remove NAME QTY` | `error: no item NAME` if unknown; `error: only N NAME left` if `QTY` is more than the stock `N`; otherwise reduces the stock and prints `removed QTY NAME, N left` |
| `report` | prints the report described below |

**Report** (an example):

```text
== inventory ==
hammer       tools      3     $59.97
saw          tools     10    $250.00
bolt         parts    120     $18.00
tape         other      2      $9.00
tools: 2 items, $309.97
parts: 1 items, $18.00
other: 1 items, $9.00
low stock: hammer, tape
total value: $336.97
```

Items are listed by category (tools, parts, other), then by name. Each item line is the name left-aligned
in 12 characters, a space, the category left-aligned in 6, a space, the stock right-aligned in 5, a space,
and the value (stock times price) right-aligned in 10. Money is `$`, dollars, `.`, two digits of cents.
Longer names simply make the line longer. Then one line `CATEGORY: N items, $X` per category that has
items (in the order tools, parts, other), `low stock: ` followed by the items with stock below 5 in report
order separated by `, ` (or `none`), and `total value: $X`.

```cpp starter
#include <cstdio>
#include <cstdlib>
#include <cstring>

#define MAX_ITEMS 8
#define NAME_LEN 12
#define LOW_STOCK 5

typedef enum { TOOLS, PARTS, OTHER } Category;

typedef struct {
    char name[NAME_LEN];
    Category category;
    int qty;
    long price;
} Item;

static Item* items = NULL;
static int item_count = 0;

Category parse_category(const char* s) {
    if (strcmp(s, "tools") == 0) return TOOLS;
    if (strcmp(s, "parts") == 0) return PARTS;
    return OTHER;
}

const char* category_name(int c) {
    if (c == TOOLS) return "tools";
    if (c == PARTS) return "parts";
    return "other";
}

void format_money(char* out, long cents) {
    sprintf(out, "$%ld.%02ld", cents / 100, cents % 100);
}

Item* find_item(const char* name) {
    for (int i = 0; i < item_count; i++)
        if (strcmp(items[i].name, name) == 0) return &items[i];
    return NULL;
}

/* returns 0 if added, 1 if updated, -1 if the inventory is full */
int add_item(const char* name, const char* cat, int qty, long price) {
    Item* it = find_item(name);
    if (it != NULL) {
        it->qty += qty;
        it->price = price;
        return 1;
    }
    if (item_count >= MAX_ITEMS) return -1;
    strncpy(items[item_count].name, name, NAME_LEN - 1);
    items[item_count].name[NAME_LEN - 1] = '\0';
    items[item_count].category = parse_category(cat);
    items[item_count].qty = qty;
    items[item_count].price = price;
    item_count++;
    return 0;
}

/* returns 0 on success, -1 if unknown, -2 if not enough stock; *left = stock afterwards */
int remove_item(const char* name, int qty, int* left) {
    Item* it = find_item(name);
    if (it == NULL) return -1;
    if (qty > it->qty) {
        *left = it->qty;
        return -2;
    }
    it->qty -= qty;
    *left = it->qty;
    return 0;
}

int compare_items(const void* a, const void* b) {
    const Item* x = (const Item*)a;
    const Item* y = (const Item*)b;
    if (x->category != y->category) return (int)x->category - (int)y->category;
    return strcmp(x->name, y->name);
}

void report(void) {
    Item* sorted = (Item*)malloc((item_count + 1) * sizeof(Item));
    memcpy(sorted, items, item_count * sizeof(Item));
    qsort(sorted, item_count, sizeof(Item), compare_items);
    char money[32];
    long cat_value[3] = {0, 0, 0};
    int cat_items[3] = {0, 0, 0};
    long total = 0;
    printf("== inventory ==\n");
    for (int i = 0; i < item_count; i++) {
        long value = sorted[i].qty * sorted[i].price;
        format_money(money, value);
        printf("%-12s %-6s %5d %10s\n", sorted[i].name, category_name(sorted[i].category), sorted[i].qty, money);
        cat_value[sorted[i].category] += value;
        cat_items[sorted[i].category]++;
        total += value;
    }
    for (int c = 0; c < 3; c++) {
        if (cat_items[c] == 0) continue;
        format_money(money, cat_value[c]);
        printf("%s: %d items, %s\n", category_name(c), cat_items[c], money);
    }
    printf("low stock:");
    int any = 0;
    for (int i = 0; i < item_count; i++) {
        if (sorted[i].qty < LOW_STOCK) {
            printf(any ? ", %s" : " %s", sorted[i].name);
            any = 1;
        }
    }
    if (!any) printf(" none");
    printf("\n");
    format_money(money, total);
    printf("total value: %s\n", money);
    free(sorted);
}

int main(void) {
    items = (Item*)malloc(MAX_ITEMS * sizeof(Item));
    char cmd[16], name[32], cat[16];
    int qty;
    long price;
    while (scanf("%15s", cmd) == 1) {
        if (strcmp(cmd, "add") == 0) {
            if (scanf("%31s %15s %d %ld", name, cat, &qty, &price) != 4) break;
            int rc = add_item(name, cat, qty, price);
            if (rc == -1) printf("error: inventory full\n");
            else if (rc == 1) printf("updated %s\n", name);
            else printf("added %s\n", name);
        } else if (strcmp(cmd, "remove") == 0) {
            int left = 0;
            if (scanf("%31s %d", name, &qty) != 2) break;
            int rc = remove_item(name, qty, &left);
            if (rc == -1) printf("error: no item %s\n", name);
            else if (rc == -2) printf("error: only %d %s left\n", left, name);
            else printf("removed %d %s, %d left\n", qty, name, left);
        } else if (strcmp(cmd, "report") == 0) {
            report();
        }
    }
    free(items);
    return 0;
}
```

```cpp solution
#include <algorithm>
#include <array>
#include <iomanip>
#include <iostream>
#include <map>
#include <string>
#include <string_view>
#include <vector>

constexpr int LowStock = 5;

enum class Category { Tools, Parts, Other };
constexpr std::array<Category, 3> AllCategories{Category::Tools, Category::Parts, Category::Other};

struct Item {
    std::string name;
    Category category;
    long long quantity;
    long long price;   // cents
};

Category parseCategory(std::string_view s) {
    if (s == "tools") return Category::Tools;
    if (s == "parts") return Category::Parts;
    return Category::Other;
}

std::string_view categoryName(Category c) {
    switch (c) {
        case Category::Tools: return "tools";
        case Category::Parts: return "parts";
        case Category::Other: return "other";
    }
    return "other";
}

std::string money(long long cents) {
    std::string c = std::to_string(cents % 100);
    if (c.size() < 2) c.insert(0, "0");
    return "$" + std::to_string(cents / 100) + "." + c;
}

class Inventory {
public:
    // true if the item already existed
    bool add(const std::string& name, Category category, long long quantity, long long price) {
        auto it = items_.find(name);
        if (it != items_.end()) {
            it->second.quantity += quantity;
            it->second.price = price;
            return true;
        }
        items_.emplace(name, Item{name, category, quantity, price});
        return false;
    }

    const Item* find(const std::string& name) const {
        auto it = items_.find(name);
        return it == items_.end() ? nullptr : &it->second;
    }

    void remove(const std::string& name, long long quantity) { items_.at(name).quantity -= quantity; }

    void report(std::ostream& out) const {
        std::vector<Item> sorted;
        for (const auto& [name, item] : items_) sorted.push_back(item);
        std::ranges::stable_sort(sorted, {}, [](const Item& i) { return static_cast<int>(i.category); });

        std::map<Category, std::pair<int, long long>> perCategory;   // items, value
        long long total = 0;
        out << "== inventory ==\n";
        for (const Item& i : sorted) {
            long long value = i.quantity * i.price;
            out << std::left << std::setw(12) << i.name << ' ' << std::setw(6) << categoryName(i.category) << ' '
                << std::right << std::setw(5) << i.quantity << ' ' << std::setw(10) << money(value) << '\n';
            auto& [count, sum] = perCategory[i.category];
            ++count;
            sum += value;
            total += value;
        }
        for (Category c : AllCategories) {
            auto it = perCategory.find(c);
            if (it == perCategory.end()) continue;
            out << categoryName(c) << ": " << it->second.first << " items, " << money(it->second.second) << '\n';
        }
        out << "low stock:";
        bool any = false;
        for (const Item& i : sorted) {
            if (i.quantity >= LowStock) continue;
            out << (any ? ", " : " ") << i.name;
            any = true;
        }
        if (!any) out << " none";
        out << "\ntotal value: " << money(total) << '\n';
    }

private:
    std::map<std::string, Item> items_;
};

int main() {
    Inventory inventory;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "add") {
            std::string name, category;
            long long quantity, price;
            if (!(std::cin >> name >> category >> quantity >> price)) break;
            bool existed = inventory.add(name, parseCategory(category), quantity, price);
            std::cout << (existed ? "updated " : "added ") << name << '\n';
        } else if (cmd == "remove") {
            std::string name;
            long long quantity;
            if (!(std::cin >> name >> quantity)) break;
            const Item* item = inventory.find(name);
            if (item == nullptr) {
                std::cout << "error: no item " << name << '\n';
            } else if (quantity > item->quantity) {
                std::cout << "error: only " << item->quantity << ' ' << name << " left\n";
            } else {
                inventory.remove(name, quantity);
                std::cout << "removed " << quantity << ' ' << name << ", " << item->quantity << " left\n";
            }
        } else if (cmd == "report") {
            inventory.report(std::cout);
        }
    }
}
```

```hint
Characterize first: run the starter on a few inputs and keep the outputs as your golden master. Then
replace one thing at a time (the item storage, then the strings, then the I/O), checking the output after
each step.
```

```hint
`printf("%-12s %-6s %5d %10s")` becomes `std::left << std::setw(12) << name << ' ' << std::setw(6) << cat
<< ' ' << std::right << std::setw(5) << qty << ' ' << std::setw(10) << money` (or `std::format` with
`{:<12} {:<6} {:>5} {:>10}`).
```

```hint
A `std::map<std::string, Item>` keyed by name finds items and keeps them sorted by name; a
`std::stable_sort` by category on a copy then gives the report order.
```

```stdin
add hammer tools 3 1999
add bolt parts 120 15
add tape other 2 450
add saw tools 10 2500
report
remove bolt 20
remove saw 11
remove drill 1
add tape other 5 400
report
```

```expected
added hammer
added bolt
added tape
added saw
== inventory ==
hammer       tools      3     $59.97
saw          tools     10    $250.00
bolt         parts    120     $18.00
tape         other      2      $9.00
tools: 2 items, $309.97
parts: 1 items, $18.00
other: 1 items, $9.00
low stock: hammer, tape
total value: $336.97
removed 20 bolt, 100 left
error: only 10 saw left
error: no item drill
updated tape
== inventory ==
hammer       tools      3     $59.97
saw          tools     10    $250.00
bolt         parts    100     $15.00
tape         other      7     $28.00
tools: 2 items, $309.97
parts: 1 items, $15.00
other: 1 items, $28.00
low stock: hammer
total value: $352.97
```

```stdin
add file tools 4 899
add glue other 1 350
remove file 4
remove glue 2
report
remove file 1
```

```expected
added file
added glue
removed 4 file, 0 left
error: only 1 glue left
== inventory ==
file         tools      0      $0.00
glue         other      1      $3.50
tools: 1 items, $0.00
other: 1 items, $3.50
low stock: file, glue
total value: $3.50
error: only 0 file left
```

```stdin
report
add a parts 1 1
add b parts 1 1
add c parts 1 1
add d parts 1 1
add e parts 1 1
add f parts 1 1
add g parts 1 1
add h parts 1 1
add i parts 1 1
add adjustable-wrench-large tools 4 3150
report
```

```expected hidden
== inventory ==
low stock: none
total value: $0.00
added a
added b
added c
added d
added e
added f
added g
added h
added i
added adjustable-wrench-large
== inventory ==
adjustable-wrench-large tools      4    $126.00
a            parts      1      $0.01
b            parts      1      $0.01
c            parts      1      $0.01
d            parts      1      $0.01
e            parts      1      $0.01
f            parts      1      $0.01
g            parts      1      $0.01
h            parts      1      $0.01
i            parts      1      $0.01
tools: 1 items, $126.00
parts: 9 items, $0.09
low stock: adjustable-wrench-large, a, b, c, d, e, f, g, h, i
total value: $126.09
```

```stdin
add very-long-screwdriver tools 7 1250
add very-long-screwdriver-set tools 2 4999
report
remove very-long-screwdriver-set 2
report
```

```expected hidden
added very-long-screwdriver
added very-long-screwdriver-set
== inventory ==
very-long-screwdriver tools      7     $87.50
very-long-screwdriver-set tools      2     $99.98
tools: 2 items, $187.48
low stock: very-long-screwdriver-set
total value: $187.48
removed 2 very-long-screwdriver-set, 0 left
== inventory ==
very-long-screwdriver tools      7     $87.50
very-long-screwdriver-set tools      0      $0.00
tools: 2 items, $87.50
low stock: very-long-screwdriver-set
total value: $87.50
```

```checks
mustnot \b(malloc|calloc|realloc|free|memcpy)\s*\( :: Manage memory with containers, not malloc/free/memcpy.
mustnot \b(strcpy|strncpy|strcmp|strcat|sprintf|snprintf)\b :: Use std::string instead of the C string functions.
mustnot \b(scanf|printf)\b :: Use streams (or std::format) instead of scanf/printf.
mustnot \bqsort\b :: Use std::sort / std::ranges::sort instead of qsort.
mustnot #\s*define :: Replace the macros with constexpr constants.
mustnot \bNULL\b :: Use nullptr.
mustnot \btypedef\b :: No typedef: plain struct declarations or using.
mustnot \benum\s+(?!class\b) :: Use enum class.
mustnot \(\s*(const\s+)?(unsigned\s+)?(int|long|double|char|float|Item)\s*\*?\s*\) :: No C-style casts.
mustnot \bchar\s+\w+\s*\[ :: No fixed-size char buffers.
mustnot \b(new|delete)\b :: No manual new/delete.
```
:::

:::exercise Cyclomatic complexity {hard}
**Cyclomatic complexity** (McCabe) counts the independent paths through a function: 1 plus the number of
decision points. Review tools flag functions above a threshold because they are hard to test and to
understand. Compute it for every top-level function of a source file.

**Input:** the first line is `threshold T`. The remaining lines are C++ source code.

**Cleaning:** before anything else, remove from each line the contents of string literals (`"..."`) and
character literals (`'...'`) including their quotes (a `\` escapes the next character), and everything
from `//` to the end of the line (outside literals). There are no block comments and literals don't span
lines.

**Functions** (on cleaned lines): a function starts on a line where the brace depth is 0 at the start of
the line, the line contains `(`, and its last non-space character is `{`. Its name is the identifier
directly before the first `(` (spaces between them allowed; identifier characters are letters, digits,
`_`, `:` and `~`). It ends on the line where the depth returns to 0. Lines outside functions are ignored.

**Complexity** of a function = 1 + the number of decision points on its lines (header line included):
each **word** `if`, `for`, `while`, `case` or `catch` (whole identifiers only, so `ifdef` or `for_each` don't
count), each `&&`, each `||`, and each `?`.

**Output:** one line per function, in order: `NAME: complexity C`, plus ` [too complex]` if `C > T`. Then
`functions N, average A, max M (NAME)`, where `A` is the average complexity with one decimal, computed as
`tenths = (10 * sum + N / 2) / N` and printed as `tenths / 10`, `.`, `tenths % 10`, and `M`/`NAME` belong to
the first function with the highest complexity. If there are no functions, print `no functions` instead.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
    }
    std::cout << "no functions\n";
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <string>

std::string clean(const std::string& line) {
    std::string out;
    for (std::size_t i = 0; i < line.size(); ++i) {
        char c = line[i];
        if (c == '"' || c == '\'') {
            ++i;
            while (i < line.size() && line[i] != c) i += (line[i] == '\\') ? 2 : 1;
            out += ' ';
            continue;
        }
        if (c == '/' && i + 1 < line.size() && line[i + 1] == '/') break;
        out += c;
    }
    return out;
}

bool isIdentChar(char c) { return std::isalnum(static_cast<unsigned char>(c)) || c == '_'; }
bool isNameChar(char c) { return isIdentChar(c) || c == ':' || c == '~'; }

int decisionPoints(const std::string& s) {
    int count = 0;
    for (std::size_t i = 0; i < s.size();) {
        if (isIdentChar(s[i])) {
            std::size_t start = i;
            while (i < s.size() && isIdentChar(s[i])) ++i;
            std::string word = s.substr(start, i - start);
            if (word == "if" || word == "for" || word == "while" || word == "case" || word == "catch") ++count;
        } else if (i + 1 < s.size() && ((s[i] == '&' && s[i + 1] == '&') || (s[i] == '|' && s[i + 1] == '|'))) {
            ++count;
            i += 2;
        } else {
            if (s[i] == '?') ++count;
            ++i;
        }
    }
    return count;
}

int main() {
    std::string line;
    std::getline(std::cin, line);
    int threshold = std::stoi(line.substr(line.find(' ') + 1));

    int depth = 0, functions = 0, complexity = 0, sum = 0, best = -1;
    bool inFunction = false;
    std::string name, bestName;
    while (std::getline(std::cin, line)) {
        std::string s = clean(line);
        if (!inFunction && depth == 0) {
            std::size_t paren = s.find('(');
            std::size_t last = s.find_last_not_of(" \t");
            if (paren != std::string::npos && last != std::string::npos && s[last] == '{') {
                std::size_t end = paren;
                while (end > 0 && s[end - 1] == ' ') --end;
                std::size_t begin = end;
                while (begin > 0 && isNameChar(s[begin - 1])) --begin;
                name = s.substr(begin, end - begin);
                inFunction = true;
                complexity = 1;
            }
        }
        if (inFunction) complexity += decisionPoints(s);
        for (char c : s) {
            if (c == '{') ++depth;
            else if (c == '}') --depth;
        }
        if (inFunction && depth == 0) {
            std::cout << name << ": complexity " << complexity << (complexity > threshold ? " [too complex]" : "") << '\n';
            ++functions;
            sum += complexity;
            if (complexity > best) {
                best = complexity;
                bestName = name;
            }
            inFunction = false;
        }
    }
    if (functions == 0) {
        std::cout << "no functions\n";
        return 0;
    }
    int tenths = (10 * sum + functions / 2) / functions;
    std::cout << "functions " << functions << ", average " << tenths / 10 << '.' << tenths % 10 << ", max " << best
              << " (" << bestName << ")\n";
}
```

```hint
Clean each line first; after that, braces, keywords and operators inside strings and comments are gone,
and the rest of the program can work on plain text.
```

```hint
Count words by reading whole identifiers (`for_each` is one identifier, not `for` followed by `_each`).
Read `&&` and `||` as two-character tokens; each `?` of a conditional expression counts once.
```

```stdin
threshold 3
int clamp(int v, int lo, int hi) {
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

int classify(const std::string& s) {
    for (char c : s) {
        if (c == '?' || c == '&') return 1;   // the literals don't count, nor "if" here
        while (false) {}
    }
    return s.empty() ? 0 : 2;
}
```

```expected
clamp: complexity 3
classify: complexity 6 [too complex]
functions 2, average 4.5, max 6 (classify)
```

```stdin
threshold 10
struct Parser {
    int depth() const { if (x) return 1; return 0; }
    int x = 0;
};
void Parser::run() {
    switch (mode) {
        case 1: step(); break;
        case 2: if (ready && !done) step(); break;
        default: break;
    }
    try { go(); } catch (const std::exception& e) { log(e.what()); }
    std::for_each(v.begin(), v.end(), f);
    bool ifdef = a || b || c;
}
Parser::~Parser() {
}
```

```expected
Parser::run: complexity 8
Parser::~Parser: complexity 1
functions 2, average 4.5, max 8 (Parser::run)
```

```stdin
threshold 1
namespace {
const char* s = "int fake() {";
}
```

```expected hidden
no functions
```

```stdin
threshold 2
int a() {
    return x ? y ? 1 : 2 : 3;
}
int b() {
    return 0;
}
int c() {
    if (p) { if (q) { if (r) {} } }
    return "}" == nullptr;
}
```

```expected hidden
a: complexity 3 [too complex]
b: complexity 1
c: complexity 4 [too complex]
functions 3, average 2.7, max 4 (c)
```
:::

:::exercise Rename refactoring {hard}
IDEs rename an identifier safely because they understand the code: they don't touch strings, comments or
unrelated members with the same name. Build a simplified, token-aware rename.

**Input:** the first line is `rename OLD NEW`. The remaining lines are C++ code (numbered from 1).

**Tokens:** an **identifier** is a maximal run of letters, digits and underscores that doesn't start with a
digit (a run starting with a digit, like `2nd`, is a number and contains no identifiers). Text inside string
literals (`"..."`), character literals (`'...'`) (a `\` escapes the next character) and after `//` (outside
literals) is ignored. There are no block comments.

**Rules**, checked in this order:
1. If `NEW` is not a valid identifier (letters, digits, underscores, not starting with a digit), print
   `error: invalid identifier NEW` and stop.
2. If `NEW` already occurs as an identifier anywhere in the code, print
   `error: NEW is already used on line L` (the first such line) and stop.
3. Every identifier equal to `OLD` is renamed, **except** when it is immediately preceded by `.` or `->`
   (a member of something else).
4. If nothing was renamed, print `error: OLD not found` and stop.

**Output:** each changed line as `L: NEW TEXT` (in order), then
`renamed K occurrences on M lines`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string word, oldName, newName;
    std::cin >> word >> oldName >> newName;
    std::string line;
    std::getline(std::cin, line);
    std::vector<std::string> code;
    while (std::getline(std::cin, line)) code.push_back(line);
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <string>
#include <vector>

struct Token {
    std::size_t pos;
    std::string text;
};

bool isIdentChar(char c) { return std::isalnum(static_cast<unsigned char>(c)) || c == '_'; }

// Identifier tokens of a line, skipping literals, comments and numbers.
std::vector<Token> identifiers(const std::string& line) {
    std::vector<Token> out;
    for (std::size_t i = 0; i < line.size();) {
        char c = line[i];
        if (c == '"' || c == '\'') {
            ++i;
            while (i < line.size() && line[i] != c) i += (line[i] == '\\') ? 2 : 1;
            ++i;
        } else if (c == '/' && i + 1 < line.size() && line[i + 1] == '/') {
            break;
        } else if (isIdentChar(c)) {
            std::size_t start = i;
            while (i < line.size() && isIdentChar(line[i])) ++i;
            if (!std::isdigit(static_cast<unsigned char>(line[start]))) out.push_back({start, line.substr(start, i - start)});
        } else {
            ++i;
        }
    }
    return out;
}

bool validIdentifier(const std::string& s) {
    if (s.empty() || std::isdigit(static_cast<unsigned char>(s[0]))) return false;
    for (char c : s)
        if (!isIdentChar(c)) return false;
    return true;
}

int main() {
    std::string word, oldName, newName;
    std::cin >> word >> oldName >> newName;
    std::string line;
    std::getline(std::cin, line);
    std::vector<std::string> code;
    while (std::getline(std::cin, line)) code.push_back(line);

    if (!validIdentifier(newName)) {
        std::cout << "error: invalid identifier " << newName << '\n';
        return 0;
    }
    for (std::size_t n = 0; n < code.size(); ++n) {
        for (const auto& t : identifiers(code[n])) {
            if (t.text == newName) {
                std::cout << "error: " << newName << " is already used on line " << n + 1 << '\n';
                return 0;
            }
        }
    }
    int renamed = 0;
    std::vector<std::string> changed;
    for (std::size_t n = 0; n < code.size(); ++n) {
        const std::string& text = code[n];
        std::string result;
        std::size_t copied = 0;
        int here = 0;
        for (const auto& t : identifiers(text)) {
            if (t.text != oldName) continue;
            bool member = (t.pos >= 1 && text[t.pos - 1] == '.') ||
                          (t.pos >= 2 && text[t.pos - 2] == '-' && text[t.pos - 1] == '>');
            if (member) continue;
            result += text.substr(copied, t.pos - copied) + newName;
            copied = t.pos + oldName.size();
            ++here;
        }
        if (here == 0) continue;
        result += text.substr(copied);
        renamed += here;
        changed.push_back(std::to_string(n + 1) + ": " + result);
    }
    if (renamed == 0) {
        std::cout << "error: " << oldName << " not found\n";
        return 0;
    }
    for (const auto& c : changed) std::cout << c << '\n';
    std::cout << "renamed " << renamed << " occurrences on " << changed.size() << " lines\n";
}
```

```hint
Write one tokenizer that returns the identifiers of a line with their positions, skipping literals,
comments and numbers. Both the conflict check and the renaming use it, so they agree on what counts.
```

```hint
Rebuild each line from pieces: the text between renamed tokens is copied unchanged, so spacing, strings
and comments stay exactly as they were.
```

```stdin
rename total sum
int total = 0;
for (int x : values) total += x;   // add to total
std::cout << "total: " << total << '\n';
order.total = total * 2;
p->total++;
int subtotal = total_count;
```

```expected
1: int sum = 0;
2: for (int x : values) sum += x;   // add to total
3: std::cout << "total: " << sum << '\n';
4: order.total = sum * 2;
renamed 4 occurrences on 4 lines
```

```stdin
rename count size
int count = items.count(); // count() is a member
log("count");
if (count > 0) print(count);
```

```expected
1: int size = items.count(); // count() is a member
3: if (size > 0) print(size);
renamed 3 occurrences on 2 lines
```

```stdin
rename x y
int x = 1;
int y = 2;
```

```expected hidden
error: y is already used on line 2
```

```stdin
rename value 2value
int value = 0;
```

```expected hidden
error: invalid identifier 2value
```

```stdin
rename speed velocity
obj.speed = 3;
const char* s = "speed";
int v2speed = 1; char c = 's';
```

```expected hidden
error: speed not found
```

```stdin
rename ab xy
int ab = 2ab + 'ab' + ab;
auto q = a->ab + ::ab;
```

```expected hidden
1: int xy = 2ab + 'ab' + xy;
2: auto q = a->ab + ::xy;
renamed 3 occurrences on 2 lines
```
:::

:::exercise Review bot {hard}
Write a bot that reads a pull request's **unified diff** and comments on legacy C++ idioms in the lines the
change **adds**, with the line numbers of the new file.

**Input:** a unified diff, until the end of input:
- `+++ b/PATH` starts a file (the path is everything after `b/`); `+++ /dev/null` starts a deleted file,
  whose lines are skipped. `--- ...` and `diff ...`/`index ...` lines are ignored.
- `@@ -A,B +C,D @@ ...` starts a hunk; the next new-file line number is `C` (`,B` and `,D` may be absent).
- In a hunk, a line starting with a space is context (advances the new line number), `+` is added
  (checked, then advances it), `-` is removed (doesn't advance), `\` (`\ No newline at end of file`) is
  ignored.

**Checks** on an added line's text (without the leading `+`). First **clean** it: remove string and character
literals including their quotes (with `\` escapes) and everything from `//` on. A line whose first non-space
character is `#` is only checked by rule 7; other lines by rules 1-6 and 8. Rules, in this order:

| # | Fires when the cleaned line contains | Message |
| --- | --- | --- |
| 1 | the word `NULL` | `use nullptr instead of NULL` |
| 2 | the word `malloc`, `calloc`, `realloc` or `free` followed by optional spaces and `(` | `manual memory management: use a container or smart pointer` |
| 3 | the word `new` | `raw new: use std::make_unique or a container` |
| 4 | the word `delete`, and **no** `=` followed by optional spaces and `delete` | `raw delete: let an owner free it` |
| 5 | the word `strcpy`, `strcat`, `sprintf` or `gets` | `unbounded C string function` |
| 6 | `(`, then `int`, `long`, `short`, `char`, `float`, `double`, `unsigned` or `size_t`, optional spaces, an optional `*`, `)`, optional spaces, then a letter, `_` or `(` | `C-style cast: use a named cast` |
| 7 | `#define`, spaces, an identifier, spaces, then a digit or `-` | `#define constant: use constexpr` |
| 8 | `using namespace`, and the file's path ends in `.h` or `.hpp` | `using-directive in a header` |

A **word** is a whole identifier (letters, digits, `_`).

**Output:** one line per finding, `PATH:LINE: MESSAGE`, in diff order (rules in table order for the same
line). Then `N findings in M files` (files with at least one finding), or `no findings`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "no findings\n";
}
```

```cpp solution
#include <iostream>
#include <regex>
#include <set>
#include <string>
#include <vector>

std::string clean(const std::string& line) {
    std::string out;
    for (std::size_t i = 0; i < line.size(); ++i) {
        char c = line[i];
        if (c == '"' || c == '\'') {
            ++i;
            while (i < line.size() && line[i] != c) i += (line[i] == '\\') ? 2 : 1;
            continue;
        }
        if (c == '/' && i + 1 < line.size() && line[i + 1] == '/') break;
        out += c;
    }
    return out;
}

bool endsWith(const std::string& s, const std::string& suffix) {
    return s.size() >= suffix.size() && s.compare(s.size() - suffix.size(), suffix.size(), suffix) == 0;
}

int main() {
    const std::regex nullWord(R"(\bNULL\b)");
    const std::regex cAlloc(R"(\b(malloc|calloc|realloc|free)\s*\()");
    const std::regex newWord(R"(\bnew\b)");
    const std::regex deleteWord(R"(\bdelete\b)");
    const std::regex deletedFunction(R"(=\s*delete\b)");
    const std::regex cString(R"(\b(strcpy|strcat|sprintf|gets)\b)");
    const std::regex cCast(R"(\((int|long|short|char|float|double|unsigned|size_t)\s*\*?\)\s*[A-Za-z_(])");
    const std::regex defineConstant(R"(#define\s+[A-Za-z_][A-Za-z0-9_]*\s+[-0-9])");
    const std::regex usingNamespace(R"(using namespace)");

    std::string path, line;
    bool skipFile = true;
    long long newLine = 0;
    int findings = 0;
    std::set<std::string> filesWithFindings;
    auto report = [&](const std::string& message) {
        std::cout << path << ':' << newLine << ": " << message << '\n';
        ++findings;
        filesWithFindings.insert(path);
    };

    while (std::getline(std::cin, line)) {
        if (line.rfind("+++ ", 0) == 0) {
            std::string target = line.substr(4);
            skipFile = (target == "/dev/null");
            path = (target.rfind("b/", 0) == 0) ? target.substr(2) : target;
            continue;
        }
        if (line.rfind("--- ", 0) == 0 || line.rfind("diff ", 0) == 0 || line.rfind("index ", 0) == 0) continue;
        if (line.rfind("@@", 0) == 0) {
            std::size_t plus = line.find('+');
            newLine = std::stoll(line.substr(plus + 1));
            continue;
        }
        if (line.empty() || skipFile) continue;
        if (line[0] == ' ') {
            ++newLine;
        } else if (line[0] == '+') {
            std::string code = clean(line.substr(1));
            std::size_t first = code.find_first_not_of(" \t");
            bool preprocessor = first != std::string::npos && code[first] == '#';
            if (preprocessor) {
                if (std::regex_search(code, defineConstant)) report("#define constant: use constexpr");
            } else {
                if (std::regex_search(code, nullWord)) report("use nullptr instead of NULL");
                if (std::regex_search(code, cAlloc)) report("manual memory management: use a container or smart pointer");
                if (std::regex_search(code, newWord)) report("raw new: use std::make_unique or a container");
                if (std::regex_search(code, deleteWord) && !std::regex_search(code, deletedFunction))
                    report("raw delete: let an owner free it");
                if (std::regex_search(code, cString)) report("unbounded C string function");
                if (std::regex_search(code, cCast)) report("C-style cast: use a named cast");
                if (std::regex_search(code, usingNamespace) && (endsWith(path, ".h") || endsWith(path, ".hpp")))
                    report("using-directive in a header");
            }
            ++newLine;
        }
    }
    if (findings == 0) std::cout << "no findings\n";
    else std::cout << findings << " findings in " << filesWithFindings.size() << " files\n";
}
```

```hint
Track three things while reading: the current file path (and whether it's deleted), and the next new-file
line number, which the hunk header sets and context and added lines advance.
```

```hint
`std::regex` with the default ECMAScript grammar supports `\b` word boundaries, which makes "the word
`new`" a one-liner: `std::regex_search(code, std::regex(R"(\bnew\b)"))`. Build the regexes once, outside the
loop: constructing a `std::regex` is slow.
```

```stdin
diff --git a/src/buffer.cpp b/src/buffer.cpp
index 3b18e51..a9c2f04 100644
--- a/src/buffer.cpp
+++ b/src/buffer.cpp
@@ -10,6 +10,9 @@ Buffer::Buffer(std::size_t n) {
 void Buffer::fill(const char* text) {
-    std::memcpy(data_, text, size_);
+    if (text == NULL) return;
+    char* tmp = (char*)malloc(size_);
+    strcpy(tmp, text); // copy "new" data
     process(tmp);
+    free(tmp);
 }
```

```expected
src/buffer.cpp:11: use nullptr instead of NULL
src/buffer.cpp:12: manual memory management: use a container or smart pointer
src/buffer.cpp:12: C-style cast: use a named cast
src/buffer.cpp:13: unbounded C string function
src/buffer.cpp:15: manual memory management: use a container or smart pointer
5 findings in 1 files
```

```stdin
diff --git a/include/util.h b/include/util.h
--- a/include/util.h
+++ b/include/util.h
@@ -1,3 +1,5 @@
 #pragma once
+#define MAX_RETRIES 3
+#define LOG(x) log_impl(x)
+using namespace std;
 #include <string>
diff --git a/src/widget.cpp b/src/widget.cpp
--- a/src/widget.cpp
+++ b/src/widget.cpp
@@ -40 +40,4 @@
-Widget* w = new Widget;
+auto w = std::make_unique<Widget>();
+Widget(const Widget&) = delete;
+delete old;
+double r = (double) hits / total;
```

```expected
include/util.h:2: #define constant: use constexpr
include/util.h:4: using-directive in a header
src/widget.cpp:42: raw delete: let an owner free it
src/widget.cpp:43: C-style cast: use a named cast
4 findings in 2 files
```

```stdin
diff --git a/src/old.cpp b/src/old.cpp
deleted file mode 100644
--- a/src/old.cpp
+++ /dev/null
@@ -1,2 +0,0 @@
-int* p = NULL;
-free(p);
diff --git a/src/new.cpp b/src/new.cpp
--- a/src/new.cpp
+++ b/src/new.cpp
@@ -0,0 +1,3 @@
+#include <new>
+int renewal = f(int_value);
+auto s = "NULL is (int)0";
\ No newline at end of file
```

```expected hidden
no findings
```

```stdin
--- a/lib/api.hpp
+++ b/lib/api.hpp
@@ -5,4 +5,6 @@
 namespace api {
-int old();
+int next(); // using namespace in a comment
 void f();
+  using namespace detail;
+#define LIMIT -1
 }
```

```expected hidden
lib/api.hpp:8: using-directive in a header
lib/api.hpp:9: #define constant: use constexpr
2 findings in 1 files
```
:::

:::exercise Bug hunt: the leaderboard {hard}
The specification below is correct; the code is not. It contains several bugs (at least four). Find them with
small inputs, fix them, and don't rewrite more than you need to.

**Input:** commands, one per line, until the end of input:

| Command | Behavior |
| --- | --- |
| `score NAME P` | `P` must be from 1 to 1000, otherwise print `error: invalid points P`. Adds `P` to `NAME`'s total (new players start at 0) and prints `NAME: TOTAL`. |
| `remove NAME` | removes the player and prints `removed NAME`, or `error: unknown player NAME` |
| `top K` | prints the best `K` players (`K >= 1`; fewer if there aren't that many), sorted by total (highest first), then name (alphabetically), as `RANK. NAME TOTAL`; `(empty)` if there are no players |

Ranks use **competition ranking**: players with equal totals share a rank, and the next rank skips
accordingly (`1, 2, 2, 4`).

```cpp starter
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Player {
    std::string name;
    long long total;
};

int main() {
    std::map<std::string, long long> totals;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "score") {
            std::string name;
            long long points;
            std::cin >> name >> points;
            totals[name] += points;
            std::cout << name << ": " << totals[name] << '\n';
        } else if (cmd == "remove") {
            std::string name;
            std::cin >> name;
            totals.erase(name);
            std::cout << "removed " << name << '\n';
        } else if (cmd == "top") {
            std::size_t k;
            std::cin >> k;
            std::vector<Player> players;
            for (const auto& [name, total] : totals) players.push_back({name, total});
            std::sort(players.begin(), players.end(), [](const Player& a, const Player& b) {
                if (a.total != b.total) return a.total > b.total;
                return a.name > b.name;
            });
            if (players.empty()) std::cout << "(empty)\n";
            for (std::size_t i = 0; i < k && !players.empty(); ++i)
                std::cout << i + 1 << ". " << players.at(i).name << ' ' << players.at(i).total << '\n';
        }
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <map>
#include <string>
#include <vector>

struct Player {
    std::string name;
    long long total;
};

int main() {
    std::map<std::string, long long> totals;
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "score") {
            std::string name;
            long long points;
            std::cin >> name >> points;
            if (points < 1 || points > 1000) {
                std::cout << "error: invalid points " << points << '\n';
                continue;
            }
            totals[name] += points;
            std::cout << name << ": " << totals[name] << '\n';
        } else if (cmd == "remove") {
            std::string name;
            std::cin >> name;
            if (totals.erase(name) == 0) std::cout << "error: unknown player " << name << '\n';
            else std::cout << "removed " << name << '\n';
        } else if (cmd == "top") {
            std::size_t k;
            std::cin >> k;
            std::vector<Player> players;
            for (const auto& [name, total] : totals) players.push_back({name, total});
            std::sort(players.begin(), players.end(), [](const Player& a, const Player& b) {
                if (a.total != b.total) return a.total > b.total;
                return a.name < b.name;
            });
            if (players.empty()) std::cout << "(empty)\n";
            std::size_t rank = 1;
            for (std::size_t i = 0; i < k && i < players.size(); ++i) {
                if (i > 0 && players[i].total != players[i - 1].total) rank = i + 1;
                std::cout << rank << ". " << players[i].name << ' ' << players[i].total << '\n';
            }
        }
    }
}
```

```hint
Go through the specification line by line and write a tiny input for each sentence: invalid points,
removing an unknown player, two players with the same total, `top 5` with two players.
```

```hint
Competition ranking: the rank of position `i` is `i + 1`, unless the total equals the previous player's
total, in which case it keeps the previous rank.
```

```stdin
score ann 50
score bob 70
score cat 50
top 3
```

```expected
ann: 50
bob: 70
cat: 50
1. bob 70
2. ann 50
2. cat 50
```

```stdin
score ann 0
score bob 1001
score bob 1000
remove ann
top 5
```

```expected
error: invalid points 0
error: invalid points 1001
bob: 1000
error: unknown player ann
1. bob 1000
```

```stdin
top 1
score zed 10
score amy 10
score kim 10
score lou 20
top 4
remove amy
top 2
```

```expected hidden
(empty)
zed: 10
amy: 10
kim: 10
lou: 20
1. lou 20
2. amy 10
2. kim 10
2. zed 10
removed amy
1. lou 20
2. kim 10
```

```stdin
score a 5
score b -5
score a 1000
remove b
top 10
```

```expected hidden
a: 5
error: invalid points -5
a: 1005
error: unknown player b
1. a 1005
```
:::
