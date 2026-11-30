---
title: A Catalog of C++ Code Smells
summary: The patterns that make experienced reviewers slow down - long functions and deep nesting, boolean parameters, magic numbers, primitive obsession, duplication, output parameters, manual resource management, C idioms in C++, god classes and more - with what each one costs and the usual fix.
---

A **code smell** is a surface pattern that *suggests* a deeper problem. It isn't a bug, and it isn't always
wrong, but it's worth a second look. Naming smells gives reviewers a shared vocabulary ("this has a boolean
trap", "primitive obsession here") and points to a known refactoring. This lesson is a catalog; the next
lessons show how to remove smells safely.

## The catalog

| Smell | Looks like | Why it hurts | Usual fix |
| --- | --- | --- | --- |
| Long function | 150 lines doing parsing, validation, computation and output | hard to understand, test and reuse | extract functions with good names |
| Deep nesting ("arrow code") | `if` in `for` in `if` in `if` ... | the reader keeps a stack of conditions in their head | guard clauses (return early), extract functions |
| Boolean parameters | `render(doc, true, false, true)` | call sites are unreadable, arguments easy to swap | `enum class`, or an options struct |
| Magic numbers | `if (age > 67)`, `price * 1.19` | meaning unknown, duplicated, changes are missed | named `constexpr` constants |
| Primitive obsession | `std::string` for everything, `int` for IDs, `double` for money | mixing up arguments compiles fine; invariants unchecked | small types (`UserId`, `Money`, `Email`), `enum class` |
| Duplicated code | the same 10 lines in three places | a bug fixed in one copy survives in the others | extract a function or a table |
| Long parameter list | `make_order(a, b, c, d, e, f, g)` | callers swap arguments | parameter object (a struct), builder |
| Output parameters | `bool parse(const char*, int* out)` | unclear which arguments are inputs; uninitialized outputs | return a value, a struct, `std::optional` or a `Result` |
| Manual resource management | `new`/`delete`, `malloc`/`free`, `fopen`/`fclose` pairs | leaks and double frees on every early return or exception | RAII: containers, `std::unique_ptr`, wrapper classes |
| C idioms | C arrays, `char*` + `strcpy`, C casts, `#define` constants, `NULL` | buffer overflows, no type safety | `std::array`/`std::vector`, `std::string`, named casts, `constexpr`, `nullptr` |
| God class | `class Manager` with 80 members that everything depends on | every change touches it; impossible to test | split by responsibility |
| Getter/setter for every field | `setBalance()` on an account | no invariants; logic leaks to the callers | operations that keep invariants (`deposit`, `withdraw`) |
| Inheritance for reuse | `class Stack : public std::vector<int>` | exposes everything of the base; fragile | composition: a member |
| Swallowed errors | `catch (...) {}`, unchecked return codes | failures become silent wrong results | handle, log with context, or let it propagate |
| Commented-out code | `// old_algorithm(x);` | noise; nobody knows if it matters | delete it (version control remembers) |
| `using namespace std;` in a header | in `utils.h` | pollutes every includer's namespace; ambiguities | qualify names in headers |
| Global mutable state | `static Config g_config;` written from everywhere | hidden dependencies, untestable, data races | pass dependencies explicitly |
| Stringly typed | `setMode("fast")`, `if (type == "circle")` | typos compile; no exhaustiveness checks | `enum class`, `std::variant` |

Two of them in detail.

### Deep nesting and guard clauses

Arrow-shaped code checks the error conditions on the way in and handles them at the far end, so the
reader has to match each `else` to its `if` across the whole function. **Guard clauses** handle each
problem immediately and return, leaving the main path at the left margin:

```cpp run
#include <iostream>
#include <string>

struct Request {
    bool authenticated;
    bool hasBody;
    std::size_t bodySize;
};

// Before: the actual work is four levels deep.
std::string handleNested(const Request& r) {
    if (r.authenticated) {
        if (r.hasBody) {
            if (r.bodySize <= 1024) {
                return "processed " + std::to_string(r.bodySize) + " bytes";
            } else {
                return "error: body too large";
            }
        } else {
            return "error: empty body";
        }
    } else {
        return "error: not authenticated";
    }
}

// After: guard clauses. Same behavior, flat structure.
std::string handle(const Request& r) {
    if (!r.authenticated) return "error: not authenticated";
    if (!r.hasBody) return "error: empty body";
    if (r.bodySize > 1024) return "error: body too large";
    return "processed " + std::to_string(r.bodySize) + " bytes";
}

int main() {
    for (const Request& r : {Request{true, true, 10}, Request{false, true, 10}, Request{true, false, 0},
                             Request{true, true, 5000}}) {
        std::cout << handleNested(r) << " | " << handle(r) << '\n';
    }
}
```

```output
processed 10 bytes | processed 10 bytes
error: not authenticated | error: not authenticated
error: empty body | error: empty body
error: body too large | error: body too large
```

### Boolean parameters

```cpp
export_report(data, true, false);             // what do true and false mean?

enum class Format { Csv, Json };
enum class Header { Include, Omit };
export_report(data, Format::Csv, Header::Omit);   // self-documenting, and impossible to swap
```

With several options, a struct with designated initializers (C++20) reads well:

```cpp
struct ExportOptions {
    Format format = Format::Csv;
    bool includeHeader = true;     // a bool *field* is fine: it has a name at the call site
    char separator = ',';
};
export_report(data, {.format = Format::Json, .includeHeader = false});
```

## Smells are hints, not rules

A 60-line function that is a flat sequence of steps can be perfectly readable; a "magic" `2` in
`n / 2` is not worth a constant; a getter is fine on a value type. Use smells to decide where to **look**,
then judge. Tools can measure some of them (clang-tidy's `readability-function-size`,
`readability-function-cognitive-complexity`, `readability-magic-numbers`), and thresholds in CI keep new
code from getting worse.

:::quiz
`void connect(const std::string& host, int port, bool secure, bool retry, int timeout);` Which smells
does this signature show? (Choose all that apply.)

- [x] Boolean parameters
- [x] Long parameter list
- [ ] Output parameters
- [x] Primitive obsession (an `int` timeout without a unit)

`connect("db", 5432, true, false, 30)` is unreadable, two `bool`s and two `int`s are easy to swap, and is 30
seconds or milliseconds? An options struct with `std::chrono::seconds timeout` fixes all three.
:::

:::quiz
Why is `class Stack : public std::vector<int>` considered a smell?

- [ ] `std::vector` can't be used as a base class at all
- [x] Every `vector` operation (insert in the middle, `operator[]`, ...) becomes part of `Stack`'s interface, so the stack invariant can't be enforced
- [ ] It's slower than composition
- [ ] It doesn't compile

Public inheritance means "is-a" and exposes the whole base interface. A `std::vector<int>` member, with
only `push`, `pop` and `top` in the public interface, gives a real stack (and `std::vector` has no virtual
destructor, so deleting through a base pointer would be undefined behavior).
:::

:::exercise Escape the boolean trap {easy}
`format(value, true, false)` is unreadable, and now a third style is needed. Replace the two `bool`
parameters with two `enum class` types, and add the new style.

**Input:** lines `STYLE ROUNDING VALUE` until the end of input. `STYLE` is `plain`, `percent` or `currency`;
`ROUNDING` is `exact` (two decimals) or `whole` (no decimals); `VALUE` is a non-negative number.

**Output:** one formatted value per line:
- `plain`: the number,
- `percent`: the number multiplied by 100, followed by `%`,
- `currency`: `$` followed by the number,

printed with `std::fixed` and 2 decimals for `exact`, 0 decimals for `whole`.

```cpp starter
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>

std::string format(double value, bool percent, bool round) {
    std::ostringstream out;
    if (percent) value *= 100;
    out << std::fixed << std::setprecision(round ? 0 : 2) << value;
    if (percent) out << '%';
    return out.str();
}

int main() {
    std::string style, rounding;
    double value;
    while (std::cin >> style >> rounding >> value) {
        bool percent = (style == "percent");
        bool round = (rounding == "whole");
        // TODO: the "currency" style
        std::cout << format(value, percent, round) << '\n';
    }
}
```

```cpp solution
#include <iomanip>
#include <iostream>
#include <sstream>
#include <string>

enum class Style { Plain, Percent, Currency };
enum class Rounding { Exact, Whole };

std::string format(double value, Style style, Rounding rounding) {
    std::ostringstream out;
    if (style == Style::Currency) out << '$';
    if (style == Style::Percent) value *= 100;
    out << std::fixed << std::setprecision(rounding == Rounding::Whole ? 0 : 2) << value;
    if (style == Style::Percent) out << '%';
    return out.str();
}

Style parseStyle(const std::string& s) {
    if (s == "percent") return Style::Percent;
    if (s == "currency") return Style::Currency;
    return Style::Plain;
}

int main() {
    std::string style, rounding;
    double value;
    while (std::cin >> style >> rounding >> value) {
        Rounding r = (rounding == "whole") ? Rounding::Whole : Rounding::Exact;
        std::cout << format(value, parseStyle(style), r) << '\n';
    }
}
```

```hint
Define `enum class Style { Plain, Percent, Currency };` and `enum class Rounding { Exact, Whole };`, change
`format`'s signature, and convert the input words to enum values once, at the edge of the program.
```

```stdin
plain exact 3.14159
percent exact 0.256
percent whole 0.256
plain whole 41.7
```

```expected
3.14
25.60%
26%
42
```

```stdin
currency exact 19.999
currency whole 1234.5678
plain exact 0
```

```expected
$20.00
$1235
0.00
```

```stdin
currency exact 0.1
percent whole 1
```

```expected hidden
$0.10
100%
```

```checks
mustnot \bbool\b :: Replace the bool parameters (and bool variables) with enum class types.
must \benum\s+class\b :: Use enum class for the style and the rounding.
```
:::

:::exercise Measure function size and nesting {medium}
Write the core of a "function size" check like clang-tidy's `readability-function-size`.

**Input:** the first line is `max-lines L max-depth D`. The remaining lines are C++ source code.

**Rules:**
- Track the **brace depth** through the file, counting `{` and `}` except inside string literals (`"..."`,
  with `\"` escapes), character literals (`'...'`, with `\'` escapes) and after `//` (outside literals).
  There are no block comments.
- A **function** starts on a line where the depth is 0 at the start of the line, the line contains `(`, and
  its last non-space character is `{`. Its **name** is the identifier directly before the first `(` on that
  line (ignoring spaces between them); identifiers may contain letters, digits, `_`, `:` and `~`. The
  function ends on the line where the depth returns to 0.
- Its **lines** are counted from the first to the last line, inclusive. Its **depth** is the maximum brace
  depth reached inside it (the function's own braces are depth 1).

**Output:** one line per function in source order: `NAME: N lines, depth K`, followed by ` [long]` if
`N > L` and ` [deep]` if `K > D`. Then `F of M functions flagged`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string word;
    int maxLines, maxDepth;
    std::cin >> word >> maxLines >> word >> maxDepth;
    std::string line;
    std::getline(std::cin, line);
    while (std::getline(std::cin, line)) {
    }
    std::cout << "0 of 0 functions flagged\n";
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <string>

bool isNameChar(char c) {
    return std::isalnum(static_cast<unsigned char>(c)) || c == '_' || c == ':' || c == '~';
}

int main() {
    std::string word;
    int maxLines, maxDepth;
    std::cin >> word >> maxLines >> word >> maxDepth;
    std::string line;
    std::getline(std::cin, line);

    int depth = 0;
    bool inFunction = false;
    std::string name;
    int startLine = 0, lineNo = 0, deepest = 0, functions = 0, flagged = 0;
    while (std::getline(std::cin, line)) {
        ++lineNo;
        if (!inFunction && depth == 0) {
            std::size_t paren = line.find('(');
            std::size_t last = line.find_last_not_of(" \t");
            if (paren != std::string::npos && last != std::string::npos && line[last] == '{') {
                std::size_t end = paren;
                while (end > 0 && line[end - 1] == ' ') --end;
                std::size_t begin = end;
                while (begin > 0 && isNameChar(line[begin - 1])) --begin;
                name = line.substr(begin, end - begin);
                inFunction = true;
                startLine = lineNo;
                deepest = 0;
            }
        }
        for (std::size_t i = 0; i < line.size(); ++i) {
            char c = line[i];
            if (c == '"' || c == '\'') {
                for (++i; i < line.size() && line[i] != c; ++i)
                    if (line[i] == '\\') ++i;
            } else if (c == '/' && i + 1 < line.size() && line[i + 1] == '/') {
                break;
            } else if (c == '{') {
                ++depth;
                if (inFunction && depth > deepest) deepest = depth;
            } else if (c == '}') {
                --depth;
            }
        }
        if (inFunction && depth == 0) {
            int lines = lineNo - startLine + 1;
            bool isLong = lines > maxLines, isDeep = deepest > maxDepth;
            std::cout << name << ": " << lines << " lines, depth " << deepest << (isLong ? " [long]" : "")
                      << (isDeep ? " [deep]" : "") << '\n';
            ++functions;
            if (isLong || isDeep) ++flagged;
            inFunction = false;
        }
    }
    std::cout << flagged << " of " << functions << " functions flagged\n";
}
```

```hint
Process the file line by line. First decide whether this line starts a function (depth is 0 *before*
counting this line's braces), then count the braces character by character, then check whether a function
just ended (depth back to 0 *after* counting).
```

```hint
To find the name, walk backwards from the first `(`: skip spaces, then take identifier characters.
```

```stdin
max-lines 10 max-depth 2
#include <vector>

int sum(const std::vector<int>& v) {
    int total = 0;
    for (int x : v) {
        total += x;
    }
    return total;
}

void report(int n) {
    if (n > 0) {
        for (int i = 0; i < n; ++i) {
            if (i % 2 == 0) {
                print("{even}");
            }
        }
    }
}
```

```expected
sum: 7 lines, depth 2
report: 9 lines, depth 4 [deep]
1 of 2 functions flagged
```

```stdin
max-lines 3 max-depth 3
struct Point {
    int x, y;
    int norm() const { return x * x + y * y; }
};
int Parser::parse (const char* s) { return s[0] == '{' ? 1 : 0; }
Parser::~Parser() {
    // a comment with a brace {
    cleanup();
}
```

```expected
Parser::~Parser: 4 lines, depth 1 [long]
1 of 1 functions flagged
```

```stdin
max-lines 100 max-depth 100
int main() {
    return 0;
}
```

```expected hidden
main: 3 lines, depth 1
0 of 1 functions flagged
```

```stdin
max-lines 4 max-depth 1
namespace util {
int hidden() {
    return 1;
}
}
auto lambda_user(int x) {
    auto f = [](int y) { return y * 2; };
    const char* s = "\"}\"";
    return f(x);
}
```

```expected hidden
lambda_user: 5 lines, depth 2 [long] [deep]
1 of 1 functions flagged
```
:::

:::exercise Name the magic numbers {medium}
The shipping calculator below is full of unexplained numbers, repeated in several places. Product now wants
an **express** option. Give every rate a named `constexpr` constant (and remove the duplication), then add
the feature.

**Input:** lines `SUBTOTAL GRAMS ZONE` or `SUBTOTAL GRAMS ZONE express`, until the end of input. `SUBTOTAL` is
in cents, `GRAMS` is the parcel weight, `ZONE` an integer.

**Rules** (all integer arithmetic, in cents):
- Shipping is a base fee of 499 plus a per-kilogram rate times `GRAMS / 1000` (integer division: whole
  kilograms). The rate is 125 for zone 1, 250 for zone 2 and 400 for zone 3.
- **Express** adds 999 to the shipping and doubles the per-kilogram rate.
- Orders with a subtotal of at least 5000 ship for free (express too).
- Tax is `SUBTOTAL * 8 / 100`.
- Any other zone prints `invalid zone ZONE` instead of a summary.

**Output** per line: `subtotal $S shipping $H tax $T total $X` (money as dollars, a dot and two digits).

```cpp starter
#include <iostream>
#include <string>

std::string money(long long cents) {
    std::string c = std::to_string(cents % 100);
    if (c.size() < 2) c = "0" + c;
    return "$" + std::to_string(cents / 100) + "." + c;
}

int main() {
    long long subtotal, grams;
    int zone;
    std::string line;
    while (std::cin >> subtotal >> grams >> zone) {
        long long shipping;
        if (zone == 1) {
            shipping = 499 + 125 * (grams / 1000);
        } else if (zone == 2) {
            shipping = 499 + 250 * (grams / 1000);
        } else if (zone == 3) {
            shipping = 499 + 400 * (grams / 1000);
        } else {
            std::cout << "invalid zone " << zone << '\n';
            continue;
        }
        if (subtotal >= 5000) shipping = 0;
        long long tax = subtotal * 8 / 100;
        std::cout << "subtotal " << money(subtotal) << " shipping " << money(shipping) << " tax " << money(tax)
                  << " total " << money(subtotal + shipping + tax) << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <optional>
#include <sstream>
#include <string>

constexpr long long BaseFee = 499;
constexpr long long ExpressFee = 999;
constexpr long long ExpressRateFactor = 2;
constexpr long long FreeShippingThreshold = 5000;
constexpr long long TaxPercent = 8;
constexpr long long GramsPerKilogram = 1000;

std::optional<long long> ratePerKilogram(int zone) {
    constexpr long long Zone1Rate = 125;
    constexpr long long Zone2Rate = 250;
    constexpr long long Zone3Rate = 400;
    switch (zone) {
        case 1: return Zone1Rate;
        case 2: return Zone2Rate;
        case 3: return Zone3Rate;
        default: return std::nullopt;
    }
}

std::string money(long long cents) {
    std::string c = std::to_string(cents % 100);
    if (c.size() < 2) c = "0" + c;
    return "$" + std::to_string(cents / 100) + "." + c;
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        long long subtotal, grams;
        int zone;
        if (!(in >> subtotal >> grams >> zone)) continue;
        std::string option;
        bool express = (in >> option) && option == "express";

        auto rate = ratePerKilogram(zone);
        if (!rate) {
            std::cout << "invalid zone " << zone << '\n';
            continue;
        }
        long long perKg = express ? *rate * ExpressRateFactor : *rate;
        long long shipping = BaseFee + perKg * (grams / GramsPerKilogram) + (express ? ExpressFee : 0);
        if (subtotal >= FreeShippingThreshold) shipping = 0;
        long long tax = subtotal * TaxPercent / 100;
        std::cout << "subtotal " << money(subtotal) << " shipping " << money(shipping) << " tax " << money(tax)
                  << " total " << money(subtotal + shipping + tax) << '\n';
    }
}
```

```hint
Read whole lines with `std::getline` and parse each with a `std::istringstream`, so the optional `express`
word can't be mistaken for the start of the next order.
```

```hint
The three branches differ only in the rate. Look the rate up first (a function, a table, or a `switch`
returning named constants), then compute the shipping once.
```

```stdin
1999 2500 1
4999 500 3
5000 9000 2
```

```expected
subtotal $19.99 shipping $7.49 tax $1.59 total $29.07
subtotal $49.99 shipping $4.99 tax $3.99 total $58.97
subtotal $50.00 shipping $0.00 tax $4.00 total $54.00
```

```stdin
1000 3200 2 express
6000 1000 1 express
250 999 3 express
1000 1000 7
```

```expected
subtotal $10.00 shipping $29.98 tax $0.80 total $40.78
subtotal $60.00 shipping $0.00 tax $4.80 total $64.80
subtotal $2.50 shipping $14.98 tax $0.20 total $17.68
invalid zone 7
```

```stdin
0 0 1
0 0 1 express
```

```expected hidden
subtotal $0.00 shipping $4.99 tax $0.00 total $4.99
subtotal $0.00 shipping $14.98 tax $0.00 total $14.98
```

```checks
must \bconstexpr\b :: Give the numbers names with constexpr constants.
mustnot ^(?!.*\bconstexpr\b).*\b(499|125|250|400|5000|999)\b :: The rates, fees and thresholds may only appear in constexpr definitions.
```
:::
