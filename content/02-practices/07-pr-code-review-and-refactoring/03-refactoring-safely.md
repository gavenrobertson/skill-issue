---
title: Refactoring Safely
summary: Changing structure without changing behavior - characterization (golden master) tests to pin down what legacy code does today, seams for getting untested code under test, working in small verified steps, separating refactoring from behavior changes, and a catalog of everyday refactorings.
---

**Refactoring** means changing the structure of code **without changing its behavior**: renaming,
extracting functions, replacing conditionals with tables, introducing types. The goal is code that's easier
to change next. The danger is obvious: if behavior *does* change by accident, you've introduced a bug while
"cleaning up". Professionals refactor in a way that makes that very unlikely.

## Rule 1: tests first

You can only claim behavior didn't change if something checks the behavior. For legacy code, that's usually
the problem: there are no tests, and nobody knows exactly what the code is supposed to do.

### Characterization tests

A **characterization test** (or **golden master** test) doesn't check what the code *should* do. It
records what it *does* do, today, for many inputs, and fails if that ever changes. You run the legacy code
over a broad set of inputs, save the output as the "golden" file, and compare after every refactoring step.

```cpp run
#include <iostream>
#include <string>

// Legacy code: nobody remembers the rules, and it may have bugs. We pin it down before touching it.
std::string shippingLabel(int weightGrams, bool express, bool international) {
    std::string label;
    if (international) {
        if (weightGrams > 2000) label = "INTL-HEAVY";
        else label = "INTL";
    } else {
        if (weightGrams >= 2000) label = "HEAVY";
        else label = "STD";
    }
    if (express && !international) label += "+EXP";
    return label;
}

// The characterization "test": a table of inputs and outputs, saved as the golden master.
int main() {
    for (int weight : {0, 1999, 2000, 2001})
        for (bool express : {false, true})
            for (bool international : {false, true})
                std::cout << weight << ' ' << express << ' ' << international << " -> "
                          << shippingLabel(weight, express, international) << '\n';
}
```

```output
0 0 0 -> STD
0 0 1 -> INTL
0 1 0 -> STD+EXP
0 1 1 -> INTL
1999 0 0 -> STD
1999 0 1 -> INTL
1999 1 0 -> STD+EXP
1999 1 1 -> INTL
2000 0 0 -> HEAVY
2000 0 1 -> INTL
2000 1 0 -> HEAVY+EXP
2000 1 1 -> INTL
2001 0 0 -> HEAVY
2001 0 1 -> INTL-HEAVY
2001 1 0 -> HEAVY+EXP
2001 1 1 -> INTL-HEAVY
```

Notice what the table reveals: domestic parcels are heavy from 2000 g, international ones only above 2000 g,
and express is silently ignored for international parcels. Bugs or business rules? You don't know yet,
and **that's the point**: a refactoring must keep them exactly as they are. Fixing them is a separate,
deliberate behavior change, in its own commit, after asking someone who knows.

Tips for golden masters:

- Choose inputs around the **boundaries** (`1999`, `2000`, `2001`), not just random ones. Coverage tools
  show which branches your inputs miss.
- Make the output deterministic (no timestamps, no addresses, sorted maps).
- Keep them even after the refactoring, or replace them with proper unit tests as you learn the rules (the
  "Testing C++" module covers golden tests and unit tests).

### Seams

Legacy code is often hard to test because it talks to the outside world directly: it reads the clock,
opens files, calls a database. A **seam** (Michael Feathers, *Working Effectively with Legacy Code*) is a
place where you can change what the code does without editing it there:

- **Parameter seam**: pass the dependency in (`std::ostream&` instead of `std::cout`, a clock function
  instead of `std::time`).
- **Object seam**: depend on an interface; tests pass a fake implementation.
- **Link seam**: link the test binary against a fake implementation of a function.

The smallest useful step is often just "make the function take its input as a parameter and return its
output", so it can be called from a test.

## Rule 2: small steps

Each step is one small, mechanical transformation, after which the code compiles and all tests pass:

1. Make one change (rename a variable, extract one function).
2. Compile and run the tests.
3. Commit (locally). If something breaks, you know exactly which change did it, and you can revert just that
   one.

Ten small steps that each take a minute are faster than one big rewrite that takes a day to debug. IDEs and
clang-tidy automate many of the mechanical refactorings (rename, extract function, `modernize-*` fix-its);
let them.

## Rule 3: don't mix refactoring with behavior changes

When a change both restructures code and changes what it does, neither the reviewer nor the tests can tell
which differences were intended. Keep them apart: "refactor: extract tax calculation" (tests unchanged and
green), then "fix: apply reduced VAT rate to books" (with a new test). Kent Beck's version: "make the change
easy (warning: this may be hard), then make the easy change."

For large legacy systems, don't rewrite from scratch: the old code contains years of bug fixes nobody
documented. Replace it piece by piece behind a stable interface (the **strangler fig** pattern), with the
characterization tests as the safety net.

## A refactoring catalog

| Refactoring | When |
| --- | --- |
| Rename | the name doesn't say what it is |
| Extract function | a block of code has a purpose you can name; duplicated code |
| Inline function | a function adds nothing over its body |
| Introduce parameter object | the same group of parameters travels together |
| Replace conditional with table | an `if`/`else if` chain maps keys to values |
| Replace conditional with polymorphism (or `std::variant`) | the same `switch` on a type code appears in many places |
| Replace magic number with constant | a literal has a meaning |
| Split loop | one loop does two unrelated things |
| Separate query from modifier | a function both returns a value and changes state |
| Encapsulate field | public data with an invariant |
| Sprout function/class | new behavior is needed inside untestable legacy code: write it as a new, tested function and call it from there |

## Common mistakes

- Refactoring without tests ("it's just a rename") and discovering the macro, the reflection-style string
  lookup or the overload that made it not just a rename.
- "Fixing" odd behavior during a refactoring.
- Big-bang rewrites.
- Refactoring code nobody needs to change: the value of refactoring comes from making the *next* change
  cheaper.

:::quiz
While refactoring a legacy function behind characterization tests, you notice it computes a discount
wrongly for orders of exactly 100 items. What do you do?

- [ ] Fix it as part of the refactoring, since you're editing that code anyway
- [x] Finish the refactoring with the behavior unchanged, then raise the issue and fix it as a separate change with its own test
- [ ] Delete the characterization test that covers it
- [ ] Ignore it: legacy code is legacy

A refactoring must not change behavior, and the "bug" may be a business rule someone relies on. Fixing it
separately keeps both changes reviewable and revertible.
:::

:::quiz
What does a characterization test assert?

- [ ] That the code meets its specification
- [x] That the code still produces the same outputs it produced when the test was recorded
- [ ] That the code has no undefined behavior
- [ ] That every line was executed

It's a change detector: it pins down current behavior, right or wrong, so refactorings can be checked
against it.
:::

:::exercise Golden master diff {easy}
Write the comparison step of a golden-master test.

**Input:** the golden (expected) output lines, then a line that is exactly `--- actual ---`, then the actual
output lines, until the end of input.

**Output:** compare line by line, up to the longer of the two. If all lines are equal, print
`identical (N lines)`. Otherwise print, for each line number `i` (from 1) where they differ:
`line i: expected 'E', got 'A'`, where a missing line is written `<missing>` (without quotes); then
`D of N lines differ`, where `N` is the length of the longer output.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> expected, actual;
    std::string line;
    while (std::getline(std::cin, line) && line != "--- actual ---") expected.push_back(line);
    while (std::getline(std::cin, line)) actual.push_back(line);
    std::cout << "identical (" << expected.size() << " lines)\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <string>
#include <vector>

std::string show(const std::vector<std::string>& lines, std::size_t i) {
    return i < lines.size() ? "'" + lines[i] + "'" : "<missing>";
}

int main() {
    std::vector<std::string> expected, actual;
    std::string line;
    while (std::getline(std::cin, line) && line != "--- actual ---") expected.push_back(line);
    while (std::getline(std::cin, line)) actual.push_back(line);

    std::size_t n = std::max(expected.size(), actual.size());
    std::size_t differ = 0;
    for (std::size_t i = 0; i < n; ++i) {
        bool same = i < expected.size() && i < actual.size() && expected[i] == actual[i];
        if (same) continue;
        ++differ;
        std::cout << "line " << i + 1 << ": expected " << show(expected, i) << ", got " << show(actual, i) << '\n';
    }
    if (differ == 0) std::cout << "identical (" << n << " lines)\n";
    else std::cout << differ << " of " << n << " lines differ\n";
}
```

```hint
Loop up to the longer length; a line is "the same" only if both outputs have it and the texts are equal.
Write a small helper that formats a line or `<missing>`.
```

```stdin
0 0 0 -> STD
0 0 1 -> INTL
--- actual ---
0 0 0 -> STD
0 0 1 -> INTL
```

```expected
identical (2 lines)
```

```stdin
2000 0 0 -> HEAVY
2000 0 1 -> INTL
2000 1 0 -> HEAVY+EXP
--- actual ---
2000 0 0 -> HEAVY
2000 0 1 -> INTL-HEAVY
2000 1 0 -> HEAVY+EXP
extra line
```

```expected
line 2: expected '2000 0 1 -> INTL', got '2000 0 1 -> INTL-HEAVY'
line 4: expected <missing>, got 'extra line'
2 of 4 lines differ
```

```stdin
a
b
--- actual ---
a
```

```expected hidden
line 2: expected 'b', got <missing>
1 of 2 lines differ
```

```stdin
--- actual ---
```

```expected hidden
identical (0 lines)
```
:::

:::exercise Replace the conditional with a table {medium}
VAT rates live in a chain of `if`/`else if`, duplicated for the country names. Product wants Austria added
and a `list` command. Replace the chains with a single table, then add the features.

**Input:** commands, one per line, until the end of input:
- `price CODE CENTS`: print `CODE (NAME): net $N vat $V gross $G`, where `vat = CENTS * RATE / 100`
  (integer division) and `gross = CENTS + vat`; or `unknown country CODE`.
- `list`: print every country as `CODE NAME RATE%`, sorted by code.

| Code | Name | Rate |
| --- | --- | --- |
| `AT` | Austria | 20 |
| `DE` | Germany | 19 |
| `ES` | Spain | 21 |
| `FR` | France | 20 |
| `IT` | Italy | 22 |
| `NL` | Netherlands | 21 |

Money is printed as dollars, a dot and two digits.

```cpp starter
#include <iostream>
#include <string>

int vatRate(const std::string& code) {
    if (code == "DE") return 19;
    else if (code == "FR") return 20;
    else if (code == "IT") return 22;
    else if (code == "ES") return 21;
    else if (code == "NL") return 21;
    else return -1;
}

std::string countryName(const std::string& code) {
    if (code == "DE") return "Germany";
    else if (code == "FR") return "France";
    else if (code == "IT") return "Italy";
    else if (code == "ES") return "Spain";
    else if (code == "NL") return "Netherlands";
    else return "";
}

std::string money(long long cents) {
    std::string c = std::to_string(cents % 100);
    if (c.size() < 2) c = "0" + c;
    return "$" + std::to_string(cents / 100) + "." + c;
}

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "price") {
            std::string code;
            long long cents;
            std::cin >> code >> cents;
            int rate = vatRate(code);
            if (rate < 0) {
                std::cout << "unknown country " << code << '\n';
                continue;
            }
            long long vat = cents * rate / 100;
            std::cout << code << " (" << countryName(code) << "): net " << money(cents) << " vat " << money(vat)
                      << " gross " << money(cents + vat) << '\n';
        }
        // TODO: list
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <string>

struct Country {
    std::string name;
    int vatPercent;
};

const std::map<std::string, Country>& countries() {
    static const std::map<std::string, Country> table{
        {"AT", {"Austria", 20}}, {"DE", {"Germany", 19}}, {"ES", {"Spain", 21}},
        {"FR", {"France", 20}},  {"IT", {"Italy", 22}},   {"NL", {"Netherlands", 21}},
    };
    return table;
}

std::string money(long long cents) {
    std::string c = std::to_string(cents % 100);
    if (c.size() < 2) c = "0" + c;
    return "$" + std::to_string(cents / 100) + "." + c;
}

int main() {
    std::string cmd;
    while (std::cin >> cmd) {
        if (cmd == "price") {
            std::string code;
            long long cents;
            std::cin >> code >> cents;
            auto it = countries().find(code);
            if (it == countries().end()) {
                std::cout << "unknown country " << code << '\n';
                continue;
            }
            const Country& c = it->second;
            long long vat = cents * c.vatPercent / 100;
            std::cout << code << " (" << c.name << "): net " << money(cents) << " vat " << money(vat) << " gross "
                      << money(cents + vat) << '\n';
        } else if (cmd == "list") {
            for (const auto& [code, c] : countries()) std::cout << code << ' ' << c.name << ' ' << c.vatPercent << "%\n";
        }
    }
}
```

```hint
One `struct Country { std::string name; int vatPercent; };` and one `std::map<std::string, Country>` replace
both chains. A `std::map` also gives you `list` sorted by code for free.
```

```stdin
price DE 10000
price FR 1999
price XX 100
```

```expected
DE (Germany): net $100.00 vat $19.00 gross $119.00
FR (France): net $19.99 vat $3.99 gross $23.98
unknown country XX
```

```stdin
list
price AT 4999
price IT 1
```

```expected
AT Austria 20%
DE Germany 19%
ES Spain 21%
FR France 20%
IT Italy 22%
NL Netherlands 21%
AT (Austria): net $49.99 vat $9.99 gross $59.98
IT (Italy): net $0.01 vat $0.00 gross $0.01
```

```stdin
price NL 0
list
price ES 333
```

```expected hidden
NL (Netherlands): net $0.00 vat $0.00 gross $0.00
AT Austria 20%
DE Germany 19%
ES Spain 21%
FR France 20%
IT Italy 22%
NL Netherlands 21%
ES (Spain): net $3.33 vat $0.69 gross $4.02
```

```checks
mustnot (else\s+if[\s\S]*){3} :: Replace the else-if chains with a table.
mustnot \bswitch\b :: Use a table (for example a std::map), not a switch.
mustnot (==\s*""[\s\S]*){3} :: Don't compare the country code against string literals one by one.
```
:::

:::exercise Extract the column summary {medium}
The statistics code for each column is copy-pasted, and it only handles two columns. Extract a function
`summarize` that returns a `struct ColumnStats`, and make the program handle any number of columns.

**Input:** a header line with column names separated by spaces, then rows with one integer per column,
until the end of input. There is at least one row.

**Output:** for each column, in header order: `NAME: min X max Y mean M`, with the mean printed with two
decimals.

```cpp starter
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

int main() {
    std::string header;
    std::getline(std::cin, header);
    std::istringstream h(header);
    std::string name1, name2;
    h >> name1 >> name2;

    std::vector<int> col1, col2;
    int a, b;
    while (std::cin >> a >> b) {
        col1.push_back(a);
        col2.push_back(b);
    }

    int min1 = col1[0], max1 = col1[0];
    long long sum1 = 0;
    for (int v : col1) {
        if (v < min1) min1 = v;
        if (v > max1) max1 = v;
        sum1 += v;
    }
    std::cout << name1 << ": min " << min1 << " max " << max1 << " mean " << std::fixed << std::setprecision(2)
              << static_cast<double>(sum1) / col1.size() << '\n';

    int min2 = col2[0], max2 = col2[0];
    long long sum2 = 0;
    for (int v : col2) {
        if (v < min2) min2 = v;
        if (v > max2) max2 = v;
        sum2 += v;
    }
    std::cout << name2 << ": min " << min2 << " max " << max2 << " mean " << std::fixed << std::setprecision(2)
              << static_cast<double>(sum2) / col2.size() << '\n';
}
```

```cpp solution
#include <algorithm>
#include <iomanip>
#include <iostream>
#include <numeric>
#include <sstream>
#include <string>
#include <vector>

struct ColumnStats {
    int min;
    int max;
    double mean;
};

ColumnStats summarize(const std::vector<int>& values) {
    auto [lo, hi] = std::minmax_element(values.begin(), values.end());
    long long sum = std::accumulate(values.begin(), values.end(), 0LL);
    return {*lo, *hi, static_cast<double>(sum) / static_cast<double>(values.size())};
}

int main() {
    std::string header;
    std::getline(std::cin, header);
    std::istringstream h(header);
    std::vector<std::string> names;
    for (std::string name; h >> name;) names.push_back(name);

    std::vector<std::vector<int>> columns(names.size());
    int value;
    for (std::size_t i = 0; std::cin >> value; i = (i + 1) % names.size()) columns[i].push_back(value);

    for (std::size_t c = 0; c < names.size(); ++c) {
        ColumnStats s = summarize(columns[c]);
        std::cout << names[c] << ": min " << s.min << " max " << s.max << " mean " << std::fixed
                  << std::setprecision(2) << s.mean << '\n';
    }
}
```

```hint
First extract `summarize` for the two existing columns and check the output is unchanged (that's the
refactoring step). Only then generalize the reading code to any number of columns (that's the feature).
```

```hint
To read N columns, keep a `std::vector<std::vector<int>>` and a column index that wraps around:
`i = (i + 1) % names.size()`.
```

```stdin
temp humidity
21 40
25 35
19 50
```

```expected
temp: min 19 max 25 mean 21.67
humidity: min 35 max 50 mean 41.67
```

```stdin
a b c
1 2 3
-4 5 6
7 8 -9
```

```expected
a: min -4 max 7 mean 1.33
b: min 2 max 8 mean 5.00
c: min -9 max 6 mean 0.00
```

```stdin
w x y z
1 2 3 4
```

```expected hidden
w: min 1 max 1 mean 1.00
x: min 2 max 2 mean 2.00
y: min 3 max 3 mean 3.00
z: min 4 max 4 mean 4.00
```

```checks
must \bstruct\s+ColumnStats\b :: Return the results in a struct ColumnStats.
must \bsummarize\s*\( :: Extract a function named summarize.
```
:::
