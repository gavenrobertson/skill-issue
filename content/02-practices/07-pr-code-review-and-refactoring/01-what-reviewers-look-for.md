---
title: What Reviewers Look For
summary: Code review as practiced on C++ teams - the order in which experienced reviewers read a change (correctness, ownership and lifetime, error handling, tests, API and naming, then style), how to write review comments people act on, and what authors can do to get fast, useful reviews.
---

In most professional teams, no change reaches the main branch without another engineer reading it. Code
review catches bugs, but that's not its only job: it spreads knowledge of the codebase, keeps the design
consistent, and teaches (in both directions). Reviewing well is a skill, and C++ gives reviewers a lot to
look for.

## Read in order of cost

A good reviewer spends attention where mistakes are expensive. Roughly in this order:

### 1. Does it do the right thing?

Read the description first: what problem does this solve, and is this the right approach? Then the code:

- **Edge cases**: empty input, one element, the maximum, negative numbers, zero, duplicates.
- **Off-by-one** errors in loops, ranges and substrings (`<` versus `<=`, `size() - 1` on an empty
  container, which wraps around for unsigned types).
- **Integer issues**: overflow in `a * b`, signed/unsigned comparisons, integer division where a fraction
  was intended.
- **Logic that's correct by accident**: a loop that works because the input happens to be sorted.

### 2. Ownership and lifetime

The bugs that sanitizers report at 2 a.m. In C++, every reviewer asks **who owns this, and how long does it
live?**

```cpp
std::string_view name() const { return first_ + " " + last_; }   // view of a temporary: dangles at once

const Config& load() { Config c = parse(); return c; }             // reference to a local

for (auto& order : orders)
    if (order.cancelled) orders.erase(...);                        // erasing invalidates the loop's iterators

Widget* w = new Widget(args);                                      // who deletes it? on every path?
```

Look for raw `new`/`delete`, pointers and references stored in members (what guarantees the referenced
object outlives this one?), `string_view`/`span` that outlive their data, lambdas capturing `[&]` that are
stored or run on another thread, and use of moved-from objects.

### 3. Error handling

- Ignored return values (`[[nodiscard]]` helps), unchecked `std::optional` and stream states.
- `std::stoi` on untrusted input (throws on garbage, silently accepts `"12abc"`).
- `catch (...) {}` that swallows everything.
- What happens on the error path: are resources released, is the object still valid (exception safety)?
- Is the error reported with enough context to act on?

### 4. Tests

Does the change come with tests? Do they test the behavior that changed, including the edge cases from
step 1? Would they fail if the code were wrong? A bug fix without a regression test is incomplete.

### 5. Design, API and naming

- Is this the right place for the code? Does it duplicate something that exists?
- Is the interface hard to misuse (types instead of `bool` flags, `const` correctness, no out-parameters)?
- Do names say what things are and do? `data`, `tmp`, `process()` and `handle2` don't.
- Is it more complex than the problem requires?

### 6. Performance, where it matters

Copies of large objects in hot loops (`for (auto x : big_vector)`), passing `std::vector` by value,
quadratic algorithms on data that can be large. Don't micro-optimize code that runs once at start-up.

### 7. Style

Formatting, include order, naming conventions: **automate these** with clang-format and clang-tidy in CI
(modules 1 and 5), so humans can spend review time on the points above.

## Writing review comments

Review comments are read by a person who worked hard on the change. Make them easy to act on:

- **Explain why**, and suggest a fix: "This returns a `string_view` into a temporary string, which dangles
  as soon as the function returns. Return `std::string` instead?"
- **Label the weight** so the author knows what must change: `blocking:` (must fix), `nit:` (minor,
  optional), `question:` (I don't understand), `suggestion:`.
- **Comment on the code, not the person**: "this function ignores the error" rather than "you forgot".
- **Ask** when you're unsure: "Can `items` be empty here?" Maybe it can't, and the answer belongs in a
  comment or an assert.
- **Praise** good things too. And approve once the blocking issues are resolved; don't hold a change hostage
  to your personal preferences.

```text
src/inventory.cpp:42
  blocking: `applyDiscount` takes `items` by value, so the discount is applied to a copy and
  the caller's vector never changes. Take `std::vector<Item>&` (and the loop needs `auto&` too).

src/inventory.cpp:57
  nit: `tmp2` -> `discountedTotal`?

src/inventory.cpp:63
  question: can `percent` be over 100? If not, an assert or a check at the input boundary would
  document that.
```

## Being a good author

- **Small changes.** Reviews of 200 lines find bugs; reviews of 2,000 lines get "LGTM". Split refactoring
  from behavior changes, and big features into steps.
- **Describe** what and why, how you tested it, and anything you want specific feedback on.
- **Review your own diff first**: you'll catch the debug print and the commented-out code.
- **Respond to every comment**, either with a change or with an explanation. Don't take comments
  personally.

## Common mistakes

- Rubber-stamping big changes ("LGTM") without reading them.
- Spending the review on formatting while missing a dangling reference.
- Blocking on personal taste that isn't in the team's style guide.
- Huge pull requests that mix refactoring, formatting and new behavior.

:::quiz
Which review comment is the most useful?

- [ ] "This is wrong."
- [ ] "Why would you do it like this?"
- [x] "blocking: `name()` returns a `string_view` into the temporary built by `operator+`, so it dangles. Return `std::string` instead?"
- [ ] "nit: I would have written this differently."

It says what's wrong, why it matters, how serious it is, and suggests a fix.
:::

:::quiz
A pull request has 1,800 changed lines: a refactoring of the parser, a new feature, and clang-format
applied to 30 files. What's the best response?

- [ ] Review it all at once; splitting is busywork
- [ ] Approve it: the tests pass
- [x] Ask the author to split it: formatting, refactoring and the feature as separate changes
- [ ] Review only the feature

Mixed changes hide the behavior changes inside mechanical noise. Separate, small changes get better reviews
and are easier to revert.
:::

:::exercise The discount that never happens {easy}
A reviewer found two bugs in this code that both make the discount disappear. Fix them.

**Input:** the discount percentage `P` (0 to 100) on the first line, then items `NAME PRICE QTY`, one per
line, until the end of input. `PRICE` is in cents.

**Output:** the discount is applied to each item's price as `price * (100 - P) / 100` (integer division,
in cents). Then print each item as `NAME: QTY x $D.CC = $D.CC` (unit price and line total), followed by
`total: $D.CC`. Money is printed as dollars, a dot, and exactly two digits of cents.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

struct Item {
    std::string name;
    long long price;     // cents
    long long quantity;
};

std::string money(long long cents) {
    std::string c = std::to_string(cents % 100);
    if (c.size() < 2) c = "0" + c;
    return "$" + std::to_string(cents / 100) + "." + c;
}

void applyDiscount(std::vector<Item> items, long long percent) {
    for (auto item : items) item.price = item.price * (100 - percent) / 100;
}

int main() {
    long long percent;
    std::cin >> percent;
    std::vector<Item> items;
    Item item;
    while (std::cin >> item.name >> item.price >> item.quantity) items.push_back(item);

    applyDiscount(items, percent);

    long long total = 0;
    for (const auto& i : items) {
        long long line = i.price * i.quantity;
        total += line;
        std::cout << i.name << ": " << i.quantity << " x " << money(i.price) << " = " << money(line) << '\n';
    }
    std::cout << "total: " << money(total) << '\n';
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

struct Item {
    std::string name;
    long long price;     // cents
    long long quantity;
};

std::string money(long long cents) {
    std::string c = std::to_string(cents % 100);
    if (c.size() < 2) c = "0" + c;
    return "$" + std::to_string(cents / 100) + "." + c;
}

void applyDiscount(std::vector<Item>& items, long long percent) {
    for (auto& item : items) item.price = item.price * (100 - percent) / 100;
}

int main() {
    long long percent;
    std::cin >> percent;
    std::vector<Item> items;
    Item item;
    while (std::cin >> item.name >> item.price >> item.quantity) items.push_back(item);

    applyDiscount(items, percent);

    long long total = 0;
    for (const auto& i : items) {
        long long line = i.price * i.quantity;
        total += line;
        std::cout << i.name << ": " << i.quantity << " x " << money(i.price) << " = " << money(line) << '\n';
    }
    std::cout << "total: " << money(total) << '\n';
}
```

```hint
Both bugs are copies. Where does `applyDiscount` get its own copy of the vector, and where does the loop
get its own copy of each item?
```

```stdin
10
widget 1999 3
gadget 500 1
```

```expected
widget: 3 x $17.99 = $53.97
gadget: 1 x $4.50 = $4.50
total: $58.47
```

```stdin
25
bolt 4 10
```

```expected
bolt: 10 x $0.03 = $0.30
total: $0.30
```

```stdin
0
pen 120 2
```

```expected hidden
pen: 2 x $1.20 = $2.40
total: $2.40
```

```stdin
100
free 999 5
```

```expected hidden
free: 5 x $0.00 = $0.00
total: $0.00
```
:::

:::exercise Validate before you trust {medium}
This aggregation tool crashes on bad input and silently accepts some invalid lines. A reviewer asked for
proper validation with useful messages.

**Input:** lines `NAME,QUANTITY` until the end of input (lines are numbered from 1).

**Validation**, in this order, for each line:
1. no `,` in the line: `line N: missing ','`
2. empty `NAME` (nothing before the first `,`): `line N: empty name`
3. `QUANTITY` (everything after the first `,`) is not one or more digits only: `line N: invalid quantity 'QUANTITY'`

An invalid line prints its error and is skipped. Quantities fit in a `long long`.

**Output:** the error lines as they occur, then one line `NAME: TOTAL` per name with the sum of its valid
quantities, sorted by name, then `V valid, R rejected`.

```cpp starter
#include <iostream>
#include <map>
#include <string>

int main() {
    std::map<std::string, long long> totals;
    std::string line;
    int valid = 0;
    while (std::getline(std::cin, line)) {
        std::size_t comma = line.find(',');
        std::string name = line.substr(0, comma);
        long long quantity = std::stoi(line.substr(comma + 1));
        totals[name] += quantity;
        ++valid;
    }
    for (const auto& [name, total] : totals) std::cout << name << ": " << total << '\n';
    std::cout << valid << " valid, 0 rejected\n";
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <iostream>
#include <map>
#include <optional>
#include <string>

std::optional<long long> parseQuantity(const std::string& text) {
    if (text.empty() || !std::all_of(text.begin(), text.end(), [](unsigned char c) { return std::isdigit(c); }))
        return std::nullopt;
    return std::stoll(text);
}

int main() {
    std::map<std::string, long long> totals;
    std::string line;
    int lineNo = 0, valid = 0, rejected = 0;
    while (std::getline(std::cin, line)) {
        ++lineNo;
        std::size_t comma = line.find(',');
        if (comma == std::string::npos) {
            std::cout << "line " << lineNo << ": missing ','\n";
            ++rejected;
            continue;
        }
        std::string name = line.substr(0, comma);
        std::string quantityText = line.substr(comma + 1);
        if (name.empty()) {
            std::cout << "line " << lineNo << ": empty name\n";
            ++rejected;
            continue;
        }
        auto quantity = parseQuantity(quantityText);
        if (!quantity) {
            std::cout << "line " << lineNo << ": invalid quantity '" << quantityText << "'\n";
            ++rejected;
            continue;
        }
        totals[name] += *quantity;
        ++valid;
    }
    for (const auto& [name, total] : totals) std::cout << name << ": " << total << '\n';
    std::cout << valid << " valid, " << rejected << " rejected\n";
}
```

```hint
`std::stoi("abc")` throws `std::invalid_argument` (the starter dies with "terminate called after throwing
an instance of..."), while `std::stoi("12abc")` returns 12 and `std::stoi("-5")` returns -5. Validate the
text yourself first; convert only what you've checked.
```

```hint
Check the comma before using its position: `line.find(',')` returns `std::string::npos` when there is none,
and `npos + 1` wraps around to 0.
```

```stdin
apple,3
pear,2
apple,10
```

```expected
apple: 13
pear: 2
3 valid, 0 rejected
```

```stdin
apple,3
banana
,4
pear,abc
pear,12abc
pear,-5
pear,
kiwi,7
```

```expected
line 2: missing ','
line 3: empty name
line 4: invalid quantity 'abc'
line 5: invalid quantity '12abc'
line 6: invalid quantity '-5'
line 7: invalid quantity ''
apple: 3
kiwi: 7
2 valid, 6 rejected
```

```stdin
a,b,c
x,1,000
y,0012
```

```expected hidden
line 1: invalid quantity 'b,c'
line 2: invalid quantity '1,000'
y: 12
1 valid, 2 rejected
```
:::

:::exercise Check the pull request size {medium}
Teams often run a bot that comments on pull requests: too big, no tests, public API touched. Implement its
rules from `git diff --numstat` output.

**Input:** lines `ADDED REMOVED PATH` until the end of input (space-separated). Binary files have `-` for
both numbers.

**Rules:**
- A file is **ignored** for size if it is binary, its path starts with `third_party/`, or its path ends with
  `.lock`. All other files are **counted**.
- `size` is the sum of added plus removed lines of the counted files. Category: `XS` if size < 10, `S` if
  < 100, `M` if < 400, `L` if < 1000, otherwise `XL`.
- **Code changed** if any counted file's path starts with `src/` or `include/`. **Tests changed** if any
  file's path starts with `tests/`.

**Output:**

```text
size: N lines (CATEGORY)
files: C counted, I ignored
```

then these warnings, in this order, where they apply:
- `warning: code changed without test changes`
- `warning: public header changed: PATH` for each changed file under `include/`, in input order
- `warning: consider splitting this change` if the category is `XL`

and finally `ok` if there were no warnings.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string added, removed, path;
    while (std::cin >> added >> removed >> path) {
    }
    std::cout << "size: 0 lines (XS)\nfiles: 0 counted, 0 ignored\nok\n";
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

bool startsWith(const std::string& s, const std::string& prefix) { return s.rfind(prefix, 0) == 0; }

bool endsWith(const std::string& s, const std::string& suffix) {
    return s.size() >= suffix.size() && s.compare(s.size() - suffix.size(), suffix.size(), suffix) == 0;
}

int main() {
    std::string added, removed, path;
    long long size = 0;
    int counted = 0, ignored = 0;
    bool codeChanged = false, testsChanged = false;
    std::vector<std::string> headers;
    while (std::cin >> added >> removed >> path) {
        if (startsWith(path, "tests/")) testsChanged = true;
        if (startsWith(path, "include/")) headers.push_back(path);
        bool binary = (added == "-");
        if (binary || startsWith(path, "third_party/") || endsWith(path, ".lock")) {
            ++ignored;
            continue;
        }
        ++counted;
        size += std::stoll(added) + std::stoll(removed);
        if (startsWith(path, "src/") || startsWith(path, "include/")) codeChanged = true;
    }
    const char* category = size < 10 ? "XS" : size < 100 ? "S" : size < 400 ? "M" : size < 1000 ? "L" : "XL";
    std::cout << "size: " << size << " lines (" << category << ")\n";
    std::cout << "files: " << counted << " counted, " << ignored << " ignored\n";
    bool warned = false;
    if (codeChanged && !testsChanged) {
        std::cout << "warning: code changed without test changes\n";
        warned = true;
    }
    for (const auto& h : headers) {
        std::cout << "warning: public header changed: " << h << '\n';
        warned = true;
    }
    if (size >= 1000) {
        std::cout << "warning: consider splitting this change\n";
        warned = true;
    }
    if (!warned) std::cout << "ok\n";
}
```

```hint
Read the counts as strings first: a binary file's `-` isn't a number. Only convert them for counted files.
```

```stdin
12 3 src/parser.cpp
40 0 tests/parser_test.cpp
```

```expected
size: 55 lines (S)
files: 2 counted, 0 ignored
ok
```

```stdin
300 120 src/engine.cpp
2 2 include/engine/api.h
- - docs/diagram.png
900 0 third_party/json/json.hpp
5 1 Cargo.lock
1 0 include/engine/version.h
```

```expected
size: 425 lines (L)
files: 3 counted, 3 ignored
warning: code changed without test changes
warning: public header changed: include/engine/api.h
warning: public header changed: include/engine/version.h
```

```stdin
800 250 docs/guide.md
```

```expected hidden
size: 1050 lines (XL)
files: 1 counted, 0 ignored
warning: consider splitting this change
```

```stdin
4 4 tests/a_test.cpp
1 0 include/x.h
```

```expected hidden
size: 9 lines (XS)
files: 2 counted, 0 ignored
warning: public header changed: include/x.h
```
:::
