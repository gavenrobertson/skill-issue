---
title: Test-Driven Development and Fuzzing
summary: The red-green-refactor cycle with a worked Roman-numerals kata, where TDD shines and where it doesn't, and fuzzing - letting a coverage-guided tool like libFuzzer search for inputs that crash your code.
---

## Test-driven development

**TDD** (Kent Beck, late 1990s) reverses the usual order: you write a failing test **first**, then the
least code that makes it pass, then clean up. The cycle is short, often a minute or two:

1. **Red**: write a small test for the next bit of behavior. Run it and watch it fail (this proves the
   test can fail).
2. **Green**: write the simplest code that makes it pass. Resist writing more.
3. **Refactor**: improve the code (and tests) while all tests stay green.

## A worked kata: Roman numerals

A *kata* is a small exercise repeated to practice a technique. Convert integers 1 to 3999 to Roman
numerals.

**Red:** the simplest case first.

```cpp
check(to_roman(1) == "I");
```

**Green:** the simplest code that passes. It looks silly; that's the point: the tests drive the design.

```cpp
std::string to_roman(int) { return "I"; }
```

**Red:** `check(to_roman(3) == "III");` fails. **Green:** repeat `I`:

```cpp
std::string to_roman(int n) { return std::string(static_cast<std::size_t>(n), 'I'); }
```

**Red:** `check(to_roman(5) == "V");` and `check(to_roman(6) == "VI");`. **Green:** handle `V` first,
then the rest:

```cpp
std::string to_roman(int n) {
    std::string out;
    if (n >= 5) { out += 'V'; n -= 5; }
    return out + std::string(static_cast<std::size_t>(n), 'I');
}
```

**Red:** `check(to_roman(4) == "IV");` fails, and so will `9`, `40`, `90`... Now the duplication is
visible: every symbol works the same way, including the subtractive pairs. **Refactor** into a table, with
all tests still passing, then add tests for `10`, `40`, `90`, `400`, `1994`, `3999`; they pass with no
further code:

```cpp run
#include <array>
#include <iostream>
#include <string>
#include <utility>

std::string to_roman(int n) {
    static constexpr std::array<std::pair<int, const char*>, 13> kSymbols{{
        {1000, "M"}, {900, "CM"}, {500, "D"}, {400, "CD"}, {100, "C"}, {90, "XC"},
        {50, "L"}, {40, "XL"}, {10, "X"}, {9, "IX"}, {5, "V"}, {4, "IV"}, {1, "I"},
    }};
    std::string out;
    for (const auto& [value, symbol] : kSymbols) {
        while (n >= value) {
            out += symbol;
            n -= value;
        }
    }
    return out;
}

int main() {
    int failures = 0;
    auto check = [&](int n, const std::string& expected) {
        if (to_roman(n) != expected) {
            std::cout << "FAIL " << n << ": " << to_roman(n) << '\n';
            ++failures;
        }
    };
    check(1, "I");
    check(3, "III");
    check(4, "IV");
    check(6, "VI");
    check(9, "IX");
    check(40, "XL");
    check(1994, "MCMXCIV");
    check(3999, "MMMCMXCIX");
    std::cout << (failures == 0 ? "all tests pass" : "some tests fail") << '\n';
}
```

```output
all tests pass
```

### Where TDD shines, and the debate

TDD works best when the behavior is **well specified and logic-heavy**: parsers, algorithms, business
rules, data structures. It gives you a fast feedback loop, a complete test suite as a by-product, and
interfaces designed from the caller's side.

It is debated as a *universal* practice. In 2014 David Heinemeier Hansson's "TDD is dead" post led to a
series of public conversations with Kent Beck and Martin Fowler; the rough consensus was that test-first
is a valuable tool, not a religion. It fits less well for exploratory prototypes, UI layout, or code
whose requirements you are still discovering. Within TDD there are also two styles: **classicist**
(inside-out, real collaborators) and **mockist** (outside-in, mocking collaborators), matching the
schools in the test doubles lesson.

One practice nearly everyone agrees on: **when you fix a bug, first write a test that reproduces it**.
Watch it fail, fix the bug, watch it pass. The bug can never silently return.

## Fuzzing

Tests check the inputs you thought of; property tests check generated inputs against a property.
**Fuzzing** goes further: a fuzzer feeds your code millions of automatically **mutated** inputs per
hour, looking for crashes, hangs, sanitizer reports and failed assertions. Modern fuzzers are
**coverage-guided**: they instrument the program, keep any mutated input that reaches new code in a
**corpus**, and mutate those further. They find their way into deep parser states that random inputs
would never reach.

Fuzzing is the most effective known way to find memory-safety bugs in code that parses untrusted data.
Google's **OSS-Fuzz** runs it continuously for over a thousand open-source projects and has found tens of
thousands of bugs.

### A libFuzzer target

With **libFuzzer** (built into Clang), you write one function that takes arbitrary bytes:

```cpp
// fuzz_config.cpp
#include <cstddef>
#include <cstdint>
#include <string_view>
#include "config.h"

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
    const std::string_view input(reinterpret_cast<const char*>(data), size);
    const auto parsed = parse_config(input);           // must never crash, hang or trigger UB
    if (parsed) {                                      // a property, checked on every input
        const auto again = parse_config(to_string(*parsed));
        if (!again || *again != *parsed) __builtin_trap();
    }
    return 0;                                          // always 0
}
```

```console
$ clang++ -g -O1 -fsanitize=fuzzer,address,undefined fuzz_config.cpp config.cpp -o fuzz_config
$ mkdir corpus && cp examples/*.ini corpus/      # seed inputs help a lot
$ ./fuzz_config corpus/ -max_total_time=300 -dict=config.dict
...
==1234==ERROR: AddressSanitizer: heap-buffer-overflow ...
artifact_prefix='./'; Test unit written to ./crash-5f1d2e...
$ ./fuzz_config crash-5f1d2e...                   # reproduce the crash deterministically
```

Rules for a good fuzz target: it must accept **any** input without crashing on purpose, be
**deterministic** (no clock, no unseeded randomness), be **fast** (thousands of runs per second), and not
leak state between runs. Combine it with sanitizers so silent memory errors become crashes, and turn every
crash the fuzzer finds into a regular regression test.

Other tools: **AFL++** (`afl-clang-fast++`, which also runs deterministic mutation stages before random
ones), **honggfuzz**, and Google's **FuzzTest**, which writes fuzz tests in the style of property tests:
`FUZZ_TEST(ConfigTest, RoundTrips).WithDomains(...)`.

:::quiz
In the TDD cycle, why do you run the new test and watch it **fail** before writing the code?

- [ ] Because the test framework requires it.
- [x] It proves the test can actually detect the missing behavior; a test that passes immediately might be testing nothing.
- [ ] To measure how long the test takes.
- [ ] It isn't necessary; it's a ritual.

A test with a typo, a wrong comparison or a missing call can pass forever. Seeing it red first is how you
know it works.
:::

:::quiz
Which is the most valuable target for a fuzzer?

- [ ] A function that adds two integers.
- [x] A parser for an image format that reads files downloaded from the internet.
- [ ] The `main` function of a GUI application.
- [ ] A getter that returns a member variable.

Fuzzing pays off most on code that processes **untrusted, structured input**: parsers, decoders,
deserializers, protocol handlers. That's where crashes become security vulnerabilities.
:::

## Exercises

:::exercise String calculator kata {medium}
The **string calculator** is the classic TDD kata (Roy Osherove). Implement `add(text)` following its
rules, ideally one rule at a time, testing each before moving on:

1. an empty string gives `0`;
2. otherwise it holds one or more non-negative integers separated by `,` or newlines: return their sum;
3. an optional first line `//D` (followed by a newline) sets an extra one-character delimiter `D`, and
   `//[DELIM]` sets an extra delimiter of any length; the numbers follow on the next lines;
4. negative numbers are an error: `negatives not allowed: ` followed by **all** of them in order,
   separated by `, `;
5. numbers greater than 1000 are ignored (1000 itself counts);
6. anything else (an empty number between delimiters, a non-numeric token) is `invalid input`.

**Input:** one test string per line, with a newline inside the string written as the two characters `\n`.
**Output:** the sum, or `error: MESSAGE`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << 0 << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

constexpr int kIgnoreAbove = 1000;

std::string unescape(const std::string& line) {
    std::string out;
    for (std::size_t i = 0; i < line.size(); ++i) {
        if (line[i] == '\\' && i + 1 < line.size() && line[i + 1] == 'n') {
            out += '\n';
            ++i;
        } else {
            out += line[i];
        }
    }
    return out;
}

std::vector<std::string> split(const std::string& text, const std::vector<std::string>& delimiters) {
    std::vector<std::string> tokens;
    std::string current;
    std::size_t i = 0;
    while (i < text.size()) {
        bool matched = false;
        for (const std::string& d : delimiters) {
            if (text.compare(i, d.size(), d) == 0) {
                tokens.push_back(current);
                current.clear();
                i += d.size();
                matched = true;
                break;
            }
        }
        if (!matched) current += text[i++];
    }
    tokens.push_back(current);
    return tokens;
}

int parse_number(const std::string& token) {
    if (token.empty()) throw std::invalid_argument("invalid input");
    std::size_t start = token[0] == '-' ? 1 : 0;
    if (start == token.size() || token.size() - start > 9) throw std::invalid_argument("invalid input");
    for (std::size_t i = start; i < token.size(); ++i)
        if (token[i] < '0' || token[i] > '9') throw std::invalid_argument("invalid input");
    return std::stoi(token);
}

int add(const std::string& input) {
    if (input.empty()) return 0;
    std::vector<std::string> delimiters{",", "\n"};
    std::string numbers = input;
    if (input.starts_with("//")) {
        const auto newline = input.find('\n');
        if (newline == std::string::npos) throw std::invalid_argument("invalid input");
        const std::string spec = input.substr(2, newline - 2);
        if (spec.size() >= 2 && spec.front() == '[' && spec.back() == ']') delimiters.push_back(spec.substr(1, spec.size() - 2));
        else if (spec.size() == 1) delimiters.push_back(spec);
        else throw std::invalid_argument("invalid input");
        if (delimiters.back().empty()) throw std::invalid_argument("invalid input");
        numbers = input.substr(newline + 1);
    }

    int sum = 0;
    std::vector<int> negatives;
    for (const std::string& token : split(numbers, delimiters)) {
        const int n = parse_number(token);
        if (n < 0) negatives.push_back(n);
        else if (n <= kIgnoreAbove) sum += n;
    }
    if (!negatives.empty()) {
        std::string message = "negatives not allowed: ";
        for (std::size_t i = 0; i < negatives.size(); ++i)
            message += (i ? ", " : "") + std::to_string(negatives[i]);
        throw std::invalid_argument(message);
    }
    return sum;
}

}  // namespace

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        try {
            std::cout << add(unescape(line)) << '\n';
        } catch (const std::invalid_argument& e) {
            std::cout << "error: " << e.what() << '\n';
        }
    }
}
```

```hint
Work rule by rule, the TDD way: make the empty string pass, then a single number, then two, then
newlines... Each step is a tiny change, and the earlier test lines keep you honest.
```

```hint
Splitting with several delimiters (some longer than one character) is easiest by scanning the text and,
at each position, checking whether any delimiter starts there (`text.compare(i, d.size(), d) == 0`).
```

```hint
Collect negatives while summing and throw after the loop, so the message lists all of them.
```

```stdin

1
1,2
1\n2,3
```

```expected
0
1
3
6
```

```stdin
//;\n1;2
//[***]\n1***2***3
2,1001,1000
```

```expected
3
6
1002
```

```stdin
1,-2,3,-4
1,\n2
//;\n1;x
-5
//[ab]\n1ab2,3\n4
```

```expected hidden
error: negatives not allowed: -2, -4
error: invalid input
error: invalid input
error: negatives not allowed: -5
10
```
:::

:::exercise Deterministic fuzzing {medium}
Coverage-guided fuzzers like AFL++ start with **deterministic stages**: systematic, single-change
mutations of each seed input, before any random ones. Write such a fuzz driver for the given
`parse_pairs` function (it parses `key=value;key=value` with `\` escapes). It has planted bugs that throw
`std::logic_error`, standing in for an AddressSanitizer crash.

From the seed string, run these stages **in order**, executing `parse_pairs` once per mutated input:

1. `delete`: for each position `i` from 0, the seed with byte `i` removed;
2. `duplicate`: for each position `i`, the seed with byte `i` doubled (a copy inserted right after it);
3. `replace`: for each position `i`, and for each dictionary byte in the order `=`, `;`, `\`, `%`, the
   seed with byte `i` replaced by it. Skip replacements by the same byte (they aren't executed).

Stop at the first execution that throws `std::logic_error`. Other exceptions and `std::nullopt` results
are normal outcomes, not crashes.

**Input:** the seed string on one line (possibly empty).
**Output:** `crash after N executions (STAGE at I): "INPUT"` where `N` counts executions including the
crashing one, or `no crash in N executions`.

```cpp starter
#include <iostream>
#include <map>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>

// ---- code under test (don't modify) ----
std::optional<std::map<std::string, std::string>> parse_pairs(std::string_view text) {
    std::map<std::string, std::string> result;
    std::string key, value;
    bool in_value = false;
    for (std::size_t i = 0; i < text.size(); ++i) {
        const char c = text[i];
        if (c == '\\') {
            if (i + 1 >= text.size()) throw std::logic_error("heap-buffer-overflow");   // planted bug
            (in_value ? value : key) += text[++i];
        } else if (c == '=' && !in_value) {
            if (i + 1 < text.size() && text[i + 1] == '=') throw std::logic_error("use-after-free");  // planted bug
            in_value = true;
        } else if (c == ';') {
            if (key.empty()) return std::nullopt;
            result[key] = value;
            key.clear();
            value.clear();
            in_value = false;
        } else {
            (in_value ? value : key) += c;
        }
    }
    if (!key.empty()) result[key] = value;
    return result;
}

// ---- your fuzz driver ----
int main() {
    std::string seed;
    std::getline(std::cin, seed);
    std::cout << "no crash in 0 executions\n";
}
```

```cpp solution
#include <iostream>
#include <map>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>

// ---- code under test (don't modify) ----
std::optional<std::map<std::string, std::string>> parse_pairs(std::string_view text) {
    std::map<std::string, std::string> result;
    std::string key, value;
    bool in_value = false;
    for (std::size_t i = 0; i < text.size(); ++i) {
        const char c = text[i];
        if (c == '\\') {
            if (i + 1 >= text.size()) throw std::logic_error("heap-buffer-overflow");   // planted bug
            (in_value ? value : key) += text[++i];
        } else if (c == '=' && !in_value) {
            if (i + 1 < text.size() && text[i + 1] == '=') throw std::logic_error("use-after-free");  // planted bug
            in_value = true;
        } else if (c == ';') {
            if (key.empty()) return std::nullopt;
            result[key] = value;
            key.clear();
            value.clear();
            in_value = false;
        } else {
            (in_value ? value : key) += c;
        }
    }
    if (!key.empty()) result[key] = value;
    return result;
}

// ---- your fuzz driver ----
class Fuzzer {
public:
    // Returns true if this execution crashed.
    bool execute(const std::string& input, const char* stage, std::size_t position) {
        ++executions_;
        try {
            (void)parse_pairs(input);
        } catch (const std::logic_error&) {
            std::cout << "crash after " << executions_ << " executions (" << stage << " at " << position
                      << "): \"" << input << "\"\n";
            return true;
        } catch (const std::exception&) {
            // an ordinary error, not a crash
        }
        return false;
    }
    int executions() const { return executions_; }

private:
    int executions_ = 0;
};

bool run_stages(const std::string& seed, Fuzzer& fuzzer) {
    for (std::size_t i = 0; i < seed.size(); ++i) {
        std::string m = seed;
        m.erase(i, 1);
        if (fuzzer.execute(m, "delete", i)) return true;
    }
    for (std::size_t i = 0; i < seed.size(); ++i) {
        std::string m = seed;
        m.insert(i, 1, seed[i]);
        if (fuzzer.execute(m, "duplicate", i)) return true;
    }
    constexpr std::string_view kDictionary = "=;\\%";
    for (std::size_t i = 0; i < seed.size(); ++i) {
        for (const char c : kDictionary) {
            if (seed[i] == c) continue;
            std::string m = seed;
            m[i] = c;
            if (fuzzer.execute(m, "replace", i)) return true;
        }
    }
    return false;
}

int main() {
    std::string seed;
    std::getline(std::cin, seed);
    Fuzzer fuzzer;
    if (!run_stages(seed, fuzzer)) std::cout << "no crash in " << fuzzer.executions() << " executions\n";
}
```

```hint
Write one `execute(input, stage, position)` helper that counts the execution, calls the parser inside
`try`, and reports a `std::logic_error`. The three stages are then three short loops.
```

```hint
`std::logic_error` must be caught before any broader handler (like `std::exception`), or the crash would
be mistaken for an ordinary error.
```

```stdin
a=1;b=2
```

```expected
crash after 9 executions (duplicate at 1): "a==1;b=2"
```

```stdin
key=v
```

```expected
crash after 9 executions (duplicate at 3): "key==v"
```

```stdin
x;y
```

```expected hidden
crash after 16 executions (replace at 2): "x;\"
```

```stdin

```

```expected hidden
no crash in 0 executions
```

```stdin
a=b\c
```

```expected hidden
crash after 5 executions (delete at 4): "a=b\"
```

```stdin
plain
```

```expected hidden
crash after 29 executions (replace at 4): "plai\"
```
:::
