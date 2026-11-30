---
title: auto, Initialization, const and Error Messages
summary: The community's guidance on when auto helps and when it hurts, brace vs parentheses initialization (and the vector{n, v} trap), east const vs west const, and how to write consistent, useful error messages.
---

## When to use auto

`auto` lets the compiler deduce a variable's type from its initializer. The schools of thought:

- **"Almost always auto"** (Herb Sutter's AAA): `auto x = expr;` everywhere. You can never forget to
  initialize, never get an accidental conversion, and refactors that change types need fewer edits.
- **"Use it when it helps the reader"** (Google, LLVM): use `auto` when the type is obvious from the
  right-hand side or is noise, spell the type out when it carries information the reader needs.

Almost everyone agrees on these cases:

```cpp
auto it = names.find(key);                         // yes: the iterator type is noise
auto widget = std::make_unique<Widget>(42);        // yes: the type is already on the line
auto [name, score] = *best;                        // structured bindings need auto
for (const auto& [key, value] : table) { }         // yes, and note const auto& to avoid copies
auto callback = [](int x) { return x * 2; };       // lambdas have no spellable type

int count = parse_count(text);                     // spell it: the reader cares that it's an int
auto total = price * quantity;                     // unclear: double? int? Money?
```

Know what `auto` drops: it deduces a **value** type, so top-level `const` and references disappear.

```cpp
const std::string& ref = get_name();
auto copy = ref;            // std::string: a copy!
const auto& alias = ref;    // const std::string&: no copy
auto& also = ref;           // const std::string&: const is kept through auto&
```

## Braces or parentheses?

C++11 added **brace initialization** (`T x{args}`), also called uniform or list initialization. Its main
selling point: **braces reject narrowing conversions**.

```cpp run warns
#include <iostream>

int main() {
    double price = 19.99;
    int cents{price * 100};   // narrowing conversion from double to int: diagnosed
    std::cout << cents << '\n';
}
```

The standard says a narrowing conversion inside braces is **ill-formed**. Clang and MSVC reject it with an
error; GCC reports it as a warning (`-Wnarrowing`, on by default) and keeps going, which is one more reason
to build with `-Werror` (see the "Writing Safe Code" module). With `int cents = price * 100;` the compiler
silently truncates to `1998` (at best `-Wconversion` warns). The Core
Guidelines recommend **ES.23: Prefer the `{}`-initializer syntax**, and Google allows any form but warns
about the following trap.

### The initializer_list trap

If a class has a constructor taking `std::initializer_list`, braces **strongly prefer** it:

```cpp run
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<int> a(3, 7);   // 3 elements, each 7
    std::vector<int> b{3, 7};   // 2 elements: 3 and 7
    std::string s(3, 'x');      // "xxx"
    std::string t{3, 'x'};      // "\3x": two characters
    std::cout << a.size() << ' ' << b.size() << ' ' << s << ' ' << t.size() << '\n';
}
```

```output
3 2 xxx 2
```

A widely used compromise: **braces for values and aggregates** (`int n{0}`, `Point p{1, 2}`, `std::vector
v{1, 2, 3}`), **parentheses when you call a "count and value" or other non-list constructor** (`std::vector
v(n, 0)`). And `auto` with `=` and braces deduces an initializer list: `auto x = {1};` is
`std::initializer_list<int>`, while `auto y{1};` is `int`.

## East const vs west const

`const` applies to what is on its **left**, unless nothing is there, then it applies to the right. So
these pairs mean the same:

```cpp
const int a = 1;          int const a = 1;           // "west const"   vs  "east const"
const int* p;             int const* p;              // pointer to const int
int* const q = &x;        int* const q = &x;         // const pointer: only one way to write it
const char* const s = ""; char const* const s = "";  // both const
```

**East const** fans argue that "const applies to the thing on its left" is then the *only* rule, and that
declarations read right to left: `int const* const` is "const pointer to const int". **West const** is
what the standard library documentation, most books, Google, LLVM and the Core Guidelines use, so it is
the majority style. Pick one (clang-format's `QualifierAlignment: Left` or `Right` enforces it) and move on.

## Consistent error messages

Error messages are user interface. Users grep logs for them, scripts parse them, and on-call engineers
read them under stress. Pick **one format** for a program and use a single helper to print them:

```text
config.ini:12: error: invalid value for 'port': 'abc' (expected 1-65535)
```

Good messages, in the GNU/compiler tradition that most tools follow:

- say **where** (file, line, the item being processed) and **what** was wrong;
- **quote the offending value** so empty strings and stray spaces are visible: `'abc'`, `''`;
- say what was **expected**, if it helps the user fix it;
- start with the program or file name, then a severity (`error:`, `warning:`), in lowercase without a
  final period (GNU coding standards);
- go to **standard error**, so they don't corrupt the program's real output (the exercises here print to
  standard output only because the tests read it);
- are produced by **one function**, so the format can't drift.

```cpp
void report_error(int line, std::string_view message) {
    std::cerr << "config.ini:" << line << ": error: " << message << '\n';
}
```

:::quiz
What are the types of `a`, `b` and `c`?

```cpp
const std::string& get();
auto a = get();
auto b{1};
auto c = {1};
```

- [ ] `const std::string&`, `int`, `int`
- [x] `std::string`, `int`, `std::initializer_list<int>`
- [ ] `std::string`, `std::initializer_list<int>`, `std::initializer_list<int>`
- [ ] `const std::string`, `int`, `int`

Plain `auto` drops references and top-level `const`, so `a` is a copy. Since C++17 `auto b{1}` deduces
`int`, while `auto c = {1}` (with `=`) deduces `std::initializer_list<int>`.
:::

:::quiz
Which declarations make `p` a pointer to a **const int** (the int can't be changed through `p`, but `p`
can be re-pointed)?

- [x] `const int* p;`
- [x] `int const* p;`
- [ ] `int* const p = &x;`
- [ ] `int const* const p = &x;`

West const and east const spellings of the same type. `int* const` is a const pointer to a mutable int,
and the last one makes both const.
:::

## Exercises

:::exercise Braces catch the narrowing {easy}
This program totals prices in **cents** to avoid floating-point drift, but it converts with an implicit
`double` to `long` conversion, which truncates: `19.99 * 100` is `1998.9999...` and becomes `1998`.

Fix it: initialize the cents with **braces**, so the compiler diagnoses any implicit narrowing, and
round correctly with `std::llround` from `<cmath>`.

**Input:** prices (decimal numbers with at most two decimals) until the end of input.
**Output:** `total: C cents` where `C` is the sum of the prices in cents.

```cpp starter
#include <iostream>

int main() {
    long total_cents = 0;
    double price;
    while (std::cin >> price) {
        long cents = price * 100;
        total_cents += cents;
    }
    std::cout << "total: " << total_cents << " cents\n";
}
```

```cpp solution
#include <cmath>
#include <iostream>

int main() {
    long long total_cents{0};
    double price{0};
    while (std::cin >> price) {
        const long long cents{std::llround(price * 100)};
        total_cents += cents;
    }
    std::cout << "total: " << total_cents << " cents\n";
}
```

```hint
`long long cents{price * 100};` is rejected by Clang and gets a `-Wnarrowing` warning from GCC: that is the point. `long long cents{std::llround(price *
100)};` does, because `std::llround` already returns `long long`.
```

```stdin
19.99 0.29
```

```expected
total: 2028 cents
```

```stdin
1.10 2.20 3.30
```

```expected
total: 660 cents
```

```stdin
```

```expected hidden
total: 0 cents
```

```checks
must \bllround\b :: Round with std::llround.
must \{\s*std::llround :: Initialize the cents with braces: cents{std::llround(...)}.
mustnot \(\s*(int|long)\s*\) :: No C-style casts.
```
:::

:::exercise Parentheses or braces? {medium}
A cinema hall has `n` seats numbered `0` to `n - 1`, all free at the start. The program books seats and
prints the hall. Someone "modernized" the initialization to braces, and now the hall has the wrong size.
Find and fix the bug, and keep everything else as it is.

**Input:** `n`, then seat numbers to book until the end of input.
**Output:** for each booking, `booked K`, or `invalid seat K` if `K` is outside the hall, or `taken K` if
it was already booked. Then the hall as one line of `n` characters, `X` for booked and `.` for free.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n = 0;
    std::cin >> n;
    std::vector<int> seats{n, 0};
    int k;
    while (std::cin >> k) {
        if (k < 0 || k >= static_cast<int>(seats.size())) {
            std::cout << "invalid seat " << k << '\n';
        } else if (seats[static_cast<std::size_t>(k)] != 0) {
            std::cout << "taken " << k << '\n';
        } else {
            seats[static_cast<std::size_t>(k)] = 1;
            std::cout << "booked " << k << '\n';
        }
    }
    std::string hall;
    for (int s : seats) hall += s ? 'X' : '.';
    std::cout << hall << '\n';
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

int main() {
    int n = 0;
    std::cin >> n;
    std::vector<int> seats(static_cast<std::size_t>(n), 0);   // n seats, each 0
    int k;
    while (std::cin >> k) {
        if (k < 0 || k >= static_cast<int>(seats.size())) {
            std::cout << "invalid seat " << k << '\n';
        } else if (seats[static_cast<std::size_t>(k)] != 0) {
            std::cout << "taken " << k << '\n';
        } else {
            seats[static_cast<std::size_t>(k)] = 1;
            std::cout << "booked " << k << '\n';
        }
    }
    std::string hall;
    for (int s : seats) hall += s ? 'X' : '.';
    std::cout << hall << '\n';
}
```

```hint
Print `seats.size()` right after creating it. `std::vector<int>{n, 0}` is a list of two ints.
```

```stdin
5
1 3 3 7
```

```expected
booked 1
booked 3
taken 3
invalid seat 7
.X.X.
```

```stdin
3
0 1 2
```

```expected
booked 0
booked 1
booked 2
XXX
```

```stdin
1
-1 0 1
```

```expected hidden
invalid seat -1
booked 0
invalid seat 1
X
```

```checks
mustnot seats\s*\{ :: Use parentheses for the count-and-value constructor.
```
:::

:::exercise One voice for errors {medium}
This config validator reports problems in four different styles. Give it one voice: write a single
function `void report_error(int line, const std::string& message)` that prints

```text
config:LINE: error: MESSAGE
```

and use it for every error. Valid keys and the messages for each problem:

| Problem | Message |
| --- | --- |
| line has no `=` | `missing '='` |
| key is not `host`, `port` or `verbose` | `unknown key 'KEY'` |
| `host` is empty | `empty value for 'host'` |
| `port` is not an integer from 1 to 65535 | `invalid value for 'port': 'VALUE' (expected 1-65535)` |
| `verbose` is not `true` or `false` | `invalid value for 'verbose': 'VALUE' (expected true or false)` |

Blank lines are skipped (but still counted). At the end print `N error(s)`, or `ok` if there were none.

**Input:** config lines `key=value` (no spaces around `=`) until the end of input.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    int line_number = 0;
    int errors = 0;
    while (std::getline(std::cin, line)) {
        ++line_number;
        if (line.empty()) continue;
        auto eq = line.find('=');
        if (eq == std::string::npos) {
            std::cout << "Error on line " << line_number << ": no equals sign!\n";
            ++errors;
            continue;
        }
        std::string key = line.substr(0, eq), value = line.substr(eq + 1);
        if (key == "host") {
            if (value.empty()) { std::cout << "host is empty\n"; ++errors; }
        } else if (key == "port") {
            bool ok = !value.empty() && value.size() <= 5 &&
                      value.find_first_not_of("0123456789") == std::string::npos &&
                      std::stoi(value) >= 1 && std::stoi(value) <= 65535;
            if (!ok) { std::cout << "ERROR: bad port " << value << '\n'; ++errors; }
        } else if (key == "verbose") {
            if (value != "true" && value != "false") { std::cout << "line " << line_number << " verbose?\n"; ++errors; }
        } else {
            std::cout << "unknown: " << key << '\n';
            ++errors;
        }
    }
    if (errors == 0) std::cout << "ok\n";
    else std::cout << errors << " error(s)\n";
}
```

```cpp solution
#include <iostream>
#include <string>

void report_error(int line, const std::string& message) {
    std::cout << "config:" << line << ": error: " << message << '\n';
}

bool is_valid_port(const std::string& value) {
    if (value.empty() || value.size() > 5) return false;
    if (value.find_first_not_of("0123456789") != std::string::npos) return false;
    const int port = std::stoi(value);
    return port >= 1 && port <= 65535;
}

// Returns true if the line is valid.
bool check_line(int line_number, const std::string& line) {
    const auto eq = line.find('=');
    if (eq == std::string::npos) {
        report_error(line_number, "missing '='");
        return false;
    }
    const std::string key = line.substr(0, eq);
    const std::string value = line.substr(eq + 1);
    if (key == "host") {
        if (value.empty()) {
            report_error(line_number, "empty value for 'host'");
            return false;
        }
    } else if (key == "port") {
        if (!is_valid_port(value)) {
            report_error(line_number, "invalid value for 'port': '" + value + "' (expected 1-65535)");
            return false;
        }
    } else if (key == "verbose") {
        if (value != "true" && value != "false") {
            report_error(line_number,
                         "invalid value for 'verbose': '" + value + "' (expected true or false)");
            return false;
        }
    } else {
        report_error(line_number, "unknown key '" + key + "'");
        return false;
    }
    return true;
}

int main() {
    std::string line;
    int line_number = 0;
    int errors = 0;
    while (std::getline(std::cin, line)) {
        ++line_number;
        if (line.empty()) continue;
        if (!check_line(line_number, line)) ++errors;
    }
    if (errors == 0) std::cout << "ok\n";
    else std::cout << errors << " error(s)\n";
}
```

```hint
Build the message as a `std::string` (`"unknown key '" + key + "'"`) and pass it to `report_error`, which is
the only place that knows the `config:LINE: error: ` prefix.
```

```stdin
host=example.com
port=8080
verbose=true
```

```expected
ok
```

```stdin
host=
port=abc
colour=blue
verbose=yes
nonsense
```

```expected
config:1: error: empty value for 'host'
config:2: error: invalid value for 'port': 'abc' (expected 1-65535)
config:3: error: unknown key 'colour'
config:4: error: invalid value for 'verbose': 'yes' (expected true or false)
config:5: error: missing '='
5 error(s)
```

```stdin
port=0

port=65536
port=65535
=x
```

```expected hidden
config:1: error: invalid value for 'port': '0' (expected 1-65535)
config:3: error: invalid value for 'port': '65536' (expected 1-65535)
config:5: error: unknown key ''
3 error(s)
```

```checks
must \bvoid\s+report_error\s*\(\s*int :: Write void report_error(int line, const std::string& message).
mustnot (std::cout[\s\S]*){4} :: Print errors only from report_error; std::cout should appear there and in the final summary only.
```
:::
