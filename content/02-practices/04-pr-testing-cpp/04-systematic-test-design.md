---
title: Choosing Test Cases Systematically
summary: Pick test inputs with equivalence classes and boundary values, write table-driven tests, let a fixed-seed generator find counterexamples with property-based testing and shrinking, and pin complex output with golden (snapshot) tests.
---

## You can't test everything, so test smartly

A function taking one `int` has four billion inputs. Testing them all is impossible for most functions,
and testing five random ones finds little. Two classic techniques choose the few inputs that matter.

### Equivalence partitioning

Split the input space into **classes** that the specification treats the same way, and test one
representative per class. For "shipping tier by weight: up to 1000 g is A, up to 5000 g is B, up to
20000 g is C, anything else is rejected", the classes are:

| Class | Representative |
| --- | --- |
| invalid: zero or negative | `-50` |
| tier A: 1 to 1000 | `500` |
| tier B: 1001 to 5000 | `3000` |
| tier C: 5001 to 20000 | `12000` |
| invalid: above 20000 | `50000` |

### Boundary value analysis

Bugs cluster at the **edges** of classes: `<` written for `<=`, a loop that runs once too often. For each
boundary, test the value on it and its neighbors: `0, 1` / `1000, 1001` / `5000, 5001` / `20000, 20001`.

### Special values per type

Beyond the spec, every type has its usual suspects:

| Type | Values worth a test |
| --- | --- |
| integers | `0`, `1`, `-1`, `INT_MIN`, `INT_MAX`, values that overflow when combined |
| floating point | `0.0`, `-0.0`, tiny and huge values, `NaN`, `inf`, values like `0.1` that aren't exact |
| strings | empty, one character, spaces only, very long, non-ASCII (UTF-8), embedded `'\0'` |
| containers | empty, one element, two elements, all equal, already sorted, reverse sorted, duplicates |
| pointers / optionals | null / empty |

## Table-driven tests

When many cases exercise the same code, put the cases in a **table** and loop over it. Adding a case is
one line, and the table reads like the specification. (GoogleTest calls these value-parameterized tests,
`TEST_P`; Catch2 uses `GENERATE`.)

```cpp run
#include <iostream>
#include <string>

bool is_leap_year(int year) { return (year % 4 == 0 && year % 100 != 0) || year % 400 == 0; }

struct Case {
    int year;
    bool expected;
    const char* why;
};

int main() {
    const Case cases[] = {
        {2024, true, "divisible by 4"},
        {2023, false, "not divisible by 4"},
        {1900, false, "century, not divisible by 400"},
        {2000, true, "divisible by 400"},
        {2100, false, "century"},
    };
    int failures = 0;
    for (const Case& c : cases) {
        if (is_leap_year(c.year) != c.expected) {
            std::cout << "FAIL " << c.year << " (" << c.why << ")\n";
            ++failures;
        }
    }
    std::cout << std::size(cases) - static_cast<std::size_t>(failures) << '/' << std::size(cases)
              << " cases passed\n";
}
```

```output
5/5 cases passed
```

## Property-based testing

Example-based tests check the inputs **you** thought of. **Property-based testing** (popularized by
Haskell's QuickCheck; in C++: RapidCheck, Google's FuzzTest, Catch2's random generators) checks a
**property** on hundreds of generated inputs, including ones you'd never think of.

Good properties don't need to know the expected output:

- **Invariants:** the output of `sort` is sorted and has the same elements as the input.
- **Round trips:** `decode(encode(x)) == x`, `parse(print(x)) == x`.
- **Oracles:** the fast implementation agrees with a slow, obviously correct one (or the standard library).
- **Idempotence:** `normalize(normalize(x)) == normalize(x)`.
- **Metamorphic relations:** `search(q)` on a superset returns at least as many results.

Two features make it practical:

1. **A fixed seed.** The generator must be deterministic, so a failure can be reproduced exactly. Print
   the seed with every failure. (Note: `std::mt19937` is portable, but the standard *distributions* like
   `std::uniform_int_distribution` may give different values on different standard libraries, so
   property tests often map raw generator output themselves.)
2. **Shrinking.** A random counterexample is usually large and noisy. The framework then tries **smaller
   variants** (remove an element, move a value toward zero) and keeps any that still fail, until no
   smaller variant fails. You get a minimal counterexample.

```cpp run
#include <cstdint>
#include <iostream>
#include <vector>

struct XorShift32 {   // tiny, fast, and identical on every platform
    std::uint32_t state;
    std::uint32_t next() {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        return state;
    }
};

// Buggy: should remove adjacent duplicates, but forgets to compare the last pair.
std::vector<int> dedupe(const std::vector<int>& v) {
    std::vector<int> out;
    for (std::size_t i = 0; i < v.size(); ++i)
        if (i + 2 >= v.size() || v[i] != v[i + 1]) out.push_back(v[i]);
    return out;
}

bool property_holds(const std::vector<int>& v) {   // no two adjacent equal values in the output
    const auto out = dedupe(v);
    for (std::size_t i = 0; i + 1 < out.size(); ++i)
        if (out[i] == out[i + 1]) return false;
    return true;
}

std::vector<int> shrink(std::vector<int> v) {   // remove elements while it still fails
    bool progress = true;
    while (progress) {
        progress = false;
        for (std::size_t i = 0; i < v.size(); ++i) {
            auto smaller = v;
            smaller.erase(smaller.begin() + static_cast<long>(i));
            if (!property_holds(smaller)) {
                v = smaller;
                progress = true;
                break;
            }
        }
    }
    return v;
}

void print(const std::vector<int>& v) {
    std::cout << '[';
    for (std::size_t i = 0; i < v.size(); ++i) std::cout << (i ? " " : "") << v[i];
    std::cout << "]\n";
}

int main() {
    XorShift32 rng{12345};
    for (int run = 1; run <= 200; ++run) {
        std::vector<int> v(rng.next() % 10);
        for (int& x : v) x = static_cast<int>(rng.next() % 4);
        if (!property_holds(v)) {
            std::cout << "run " << run << " failed on ";
            print(v);
            std::cout << "shrunk to ";
            print(shrink(v));
            return 0;
        }
    }
    std::cout << "property held for 200 runs\n";
}
```

```output
run 2 failed on [0 2 3 2 0 0 0]
shrunk to [0 0]
```

The shrunk counterexample points straight at the bug: two equal values at the **end** of the input.

## Golden (snapshot) tests

Some outputs are too big to assert piece by piece: a generated report, a formatted file, a compiler's
diagnostics, a rendered image. A **golden test** (also *snapshot* or *approval* test) stores a reviewed
copy of the expected output in a file and compares the program's output with it.

- When the output changes **on purpose**, re-run with an update switch (`UPDATE_GOLDEN=1`,
  `--update-snapshots`) that rewrites the golden files, and **review the diff** in code review like code.
- Keep the output **deterministic**: sort unordered containers, fix timestamps and random seeds, never
  print addresses.
- Keep snapshots **focused**. A 5,000-line snapshot that changes in every pull request gets approved
  without being read.
- When a golden test fails, show a useful **diff**, not just "mismatch".

Golden tests are also the standard tool for **characterization tests** (Michael Feathers): before
refactoring legacy code you don't fully understand, record what it currently outputs, then make sure your
refactoring doesn't change it.

:::quiz
A function accepts ages 18 to 65 inclusive. Which set of inputs best applies boundary value analysis?

- [ ] `30, 40, 50`
- [ ] `0, 100`
- [x] `17, 18, 65, 66`
- [ ] `18, 65`

Test each boundary and the neighbor just outside it. `18, 65` alone can't catch a bug that also accepts
`17` or `66`.
:::

:::quiz
Why do property-based testing tools shrink counterexamples?

- [ ] To make the test run faster.
- [x] A minimal failing input makes the cause of the bug obvious; a random one is full of irrelevant noise.
- [ ] To find more bugs.
- [ ] Because large inputs can't be printed.

`[3 1 0 2 2]` and `[2 2]` fail for the same reason, but only the second one tells you immediately what
the reason is.
:::

## Exercises

:::exercise Boundary value table {easy}
Write a **table-driven** test for `shipping_tier(grams)`: up to 1000 g is `A`, up to 5000 g is `B`, up to
20000 g is `C`; zero, negative and more than 20000 g are `reject`.

Define `struct Case { int grams; std::string tier; };`, fill an array of cases (one representative per
class plus every boundary and its neighbors), and loop over it with `check_eq`. The program runs your
table against the correct function and four mutants.

**Input:** the implementation number (`0` correct, `1` to `4` mutants).
**Output:** `implementation N: PASS` or `implementation N: FAIL`.

```cpp starter
#include <iostream>
#include <string>

// ---- code under test (don't modify) ----
int mutant = 0;

std::string shipping_tier(int grams) {
    if ((mutant == 3 ? grams < 0 : grams <= 0) || (mutant == 2 ? grams > 20001 : grams > 20000))
        return "reject";
    if (mutant == 1 ? grams < 1000 : grams <= 1000) return "A";
    if (mutant == 4 ? grams < 5000 : grams <= 5000) return "B";
    return "C";
}

// ---- check helper ----
int failures = 0;
void check_eq(const std::string& actual, const std::string& expected) {
    if (actual != expected) ++failures;
}

// ---- your table-driven test ----
void run_tests() {
}

int main() {
    std::cin >> mutant;
    run_tests();
    std::cout << "implementation " << mutant << ": " << (failures == 0 ? "PASS" : "FAIL") << '\n';
}
```

```cpp solution
#include <iostream>
#include <string>

// ---- code under test (don't modify) ----
int mutant = 0;

std::string shipping_tier(int grams) {
    if ((mutant == 3 ? grams < 0 : grams <= 0) || (mutant == 2 ? grams > 20001 : grams > 20000))
        return "reject";
    if (mutant == 1 ? grams < 1000 : grams <= 1000) return "A";
    if (mutant == 4 ? grams < 5000 : grams <= 5000) return "B";
    return "C";
}

// ---- check helper ----
int failures = 0;
void check_eq(const std::string& actual, const std::string& expected) {
    if (actual != expected) ++failures;
}

// ---- your table-driven test ----
struct Case {
    int grams;
    std::string tier;
};

void run_tests() {
    const Case cases[] = {
        {-50, "reject"}, {0, "reject"},  {1, "A"},     {500, "A"},        {1000, "A"},
        {1001, "B"},     {3000, "B"},    {5000, "B"},  {5001, "C"},       {12000, "C"},
        {20000, "C"},    {20001, "reject"}, {50000, "reject"},
    };
    for (const Case& c : cases) check_eq(shipping_tier(c.grams), c.tier);
}

int main() {
    std::cin >> mutant;
    run_tests();
    std::cout << "implementation " << mutant << ": " << (failures == 0 ? "PASS" : "FAIL") << '\n';
}
```

```hint
List the boundaries first: `0 | 1`, `1000 | 1001`, `5000 | 5001`, `20000 | 20001`. Each pair is two rows
in your table, and each mutant moves exactly one of these boundaries.
```

```stdin
0
```

```expected
implementation 0: PASS
```

```stdin
1
```

```expected
implementation 1: FAIL
```

```stdin
2
```

```expected hidden
implementation 2: FAIL
```

```stdin
3
```

```expected hidden
implementation 3: FAIL
```

```stdin
4
```

```expected hidden
implementation 4: FAIL
```

```checks
must struct\s+Case :: Define struct Case for the table rows.
must for\s*\(\s*const\s+(auto|Case)\s*&\s*\w+\s*: :: Loop over the table with a range-for.
```
:::

:::exercise Round-trip property {medium}
A run-length encoder turns `"aaab"` into `"3a1b"` (count, then character), and the decoder reverses it.
Instead of hand-picking examples, test the **round-trip property** `decode(encode(s)) == s` on 500
generated strings.

The generator is given. Write the property loop: seed an `XorShift32` with the input seed; for case `k`
from 1 to 500, call `random_string(rng)` **once** and check the property. Stop at the first failure.

**Input:** `SEED MUTANT`, where `MUTANT` selects the implementation (`0` correct, `1` to `3` buggy).
**Output:** `case K failed: "S"` for the first failing string, or `ok: 500 cases`.

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

// ---- code under test (don't modify) ----
int mutant = 0;

std::string encode(const std::string& s) {
    std::string out;
    std::size_t i = 0;
    while (i < s.size()) {
        std::size_t j = i;
        while (j < s.size() && s[j] == s[i]) ++j;
        const std::size_t count = (mutant == 3 && i == 0) ? j - i - 1 : j - i;
        if (!(mutant == 1 && j == s.size())) out += std::to_string(count) + s[i];
        i = j;
    }
    return out;
}

std::string decode(const std::string& e) {
    std::string out;
    std::size_t i = 0;
    while (i < e.size()) {
        std::size_t count = 0;
        while (i < e.size() && e[i] >= '0' && e[i] <= '9') {
            count = (mutant == 2 ? 0 : count * 10) + static_cast<std::size_t>(e[i] - '0');
            ++i;
        }
        if (i < e.size()) out.append(count, e[i++]);
    }
    return out;
}

// ---- generator (don't modify) ----
struct XorShift32 {
    std::uint32_t state;
    std::uint32_t next() {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        return state;
    }
};

std::string random_string(XorShift32& rng) {
    const std::uint32_t length = rng.next() % 21;
    std::string s;
    for (std::uint32_t i = 0; i < length; ++i) {
        if (i > 0 && rng.next() % 4 != 0) s += s.back();
        else s += static_cast<char>('a' + rng.next() % 3);
    }
    return s;
}

// ---- your property test ----
int main() {
    std::uint32_t seed = 0;
    std::cin >> seed >> mutant;
    std::cout << "ok: 500 cases\n";
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <string>

// ---- code under test (don't modify) ----
int mutant = 0;

std::string encode(const std::string& s) {
    std::string out;
    std::size_t i = 0;
    while (i < s.size()) {
        std::size_t j = i;
        while (j < s.size() && s[j] == s[i]) ++j;
        const std::size_t count = (mutant == 3 && i == 0) ? j - i - 1 : j - i;
        if (!(mutant == 1 && j == s.size())) out += std::to_string(count) + s[i];
        i = j;
    }
    return out;
}

std::string decode(const std::string& e) {
    std::string out;
    std::size_t i = 0;
    while (i < e.size()) {
        std::size_t count = 0;
        while (i < e.size() && e[i] >= '0' && e[i] <= '9') {
            count = (mutant == 2 ? 0 : count * 10) + static_cast<std::size_t>(e[i] - '0');
            ++i;
        }
        if (i < e.size()) out.append(count, e[i++]);
    }
    return out;
}

// ---- generator (don't modify) ----
struct XorShift32 {
    std::uint32_t state;
    std::uint32_t next() {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        return state;
    }
};

std::string random_string(XorShift32& rng) {
    const std::uint32_t length = rng.next() % 21;
    std::string s;
    for (std::uint32_t i = 0; i < length; ++i) {
        if (i > 0 && rng.next() % 4 != 0) s += s.back();
        else s += static_cast<char>('a' + rng.next() % 3);
    }
    return s;
}

// ---- your property test ----
constexpr int kCases = 500;

bool round_trips(const std::string& s) { return decode(encode(s)) == s; }

int main() {
    std::uint32_t seed = 0;
    std::cin >> seed >> mutant;
    XorShift32 rng{seed};
    for (int k = 1; k <= kCases; ++k) {
        const std::string s = random_string(rng);
        if (!round_trips(s)) {
            std::cout << "case " << k << " failed: \"" << s << "\"\n";
            return 0;
        }
    }
    std::cout << "ok: " << kCases << " cases\n";
}
```

```hint
`XorShift32 rng{seed};` then a `for` loop from 1 to 500 with `const std::string s = random_string(rng);`
inside. The order of `next()` calls is part of the spec: generate exactly one string per case.
```

```hint
The property needs no expected output at all: `decode(encode(s)) == s`.
```

```stdin
2024 0
```

```expected
ok: 500 cases
```

```stdin
2024 1
```

```expected
case 1 failed: "ca"
```

```stdin
7 2
```

```expected hidden
case 6 failed: "ccccccccccccccccccc"
```

```stdin
99 3
```

```expected hidden
case 1 failed: "ccbbbbbbbbb"
```

```stdin
1 0
```

```expected hidden
ok: 500 cases
```

```checks
must \bdecode\s*\(\s*encode\s*\( :: Check the round trip decode(encode(s)).
must \brandom_string\s*\(\s*rng\s*\) :: Generate the inputs with random_string(rng).
```
:::

:::exercise Golden output comparison {medium}
Write the comparison step of a golden test. Given the reviewed **golden** output and the **actual**
output, report whether they match and, if not, where they first differ.

Lines are compared by position. A line that exists on only one side differs from the missing line on the
other side.

**Input:** the golden lines, then a line containing exactly `---`, then the actual lines.
**Output:** `match` if all lines are equal. Otherwise:

```text
first difference at line N
  expected: "GOLDEN LINE"
  actual:   "ACTUAL LINE"
D line(s) differ
```

where a missing line is printed as `<missing>` (without quotes) and `D` counts all differing positions.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> golden, actual;
    std::string line;
    bool after_separator = false;
    while (std::getline(std::cin, line)) {
        if (line == "---") after_separator = true;
        else (after_separator ? actual : golden).push_back(line);
    }
    std::cout << "match\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <optional>
#include <string>
#include <vector>

std::string show(const std::vector<std::string>& lines, std::size_t i) {
    return i < lines.size() ? "\"" + lines[i] + "\"" : "<missing>";
}

int main() {
    std::vector<std::string> golden, actual;
    std::string line;
    bool after_separator = false;
    while (std::getline(std::cin, line)) {
        if (line == "---" && !after_separator) after_separator = true;
        else (after_separator ? actual : golden).push_back(line);
    }

    const std::size_t total = std::max(golden.size(), actual.size());
    std::optional<std::size_t> first;
    int differing = 0;
    for (std::size_t i = 0; i < total; ++i) {
        const bool same = i < golden.size() && i < actual.size() && golden[i] == actual[i];
        if (same) continue;
        ++differing;
        if (!first) first = i;
    }
    if (!first) {
        std::cout << "match\n";
        return 0;
    }
    std::cout << "first difference at line " << *first + 1 << '\n';
    std::cout << "  expected: " << show(golden, *first) << '\n';
    std::cout << "  actual:   " << show(actual, *first) << '\n';
    std::cout << differing << " line(s) differ\n";
}
```

```hint
Loop up to the **longer** of the two lengths. A position is "the same" only if both sides have a line
there and the lines are equal.
```

```stdin
total: 3 items
apple 1.50
pear 2.00
---
total: 3 items
apple 1.50
pear 2.00
```

```expected
match
```

```stdin
total: 3 items
apple 1.50
pear 2.00
---
total: 3 items
apple 1.55
pear 2.10
```

```expected
first difference at line 2
  expected: "apple 1.50"
  actual:   "apple 1.55"
2 line(s) differ
```

```stdin
header
body
---
header
body
footer
extra
```

```expected hidden
first difference at line 3
  expected: <missing>
  actual:   "footer"
2 line(s) differ
```

```stdin
a
b
---
a
```

```expected hidden
first difference at line 2
  expected: "b"
  actual:   <missing>
1 line(s) differ
```
:::
