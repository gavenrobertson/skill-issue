---
title: Performance Culture and Security Practices
summary: Two disciplines every C++ team needs - a performance culture built on measurement, budgets and regression checks rather than folklore, and secure-coding habits for the bugs attackers love in C++ - untrusted input, buffer overflows, format-string bugs and integer overflow in size calculations.
---

C++ is chosen for speed and used in places where security matters: browsers, databases, operating systems,
network services. Both come down to habits shared by the whole team, not heroics by one expert.

## A performance culture

**Measure first.** The previous modules gave you the tools (profilers, benchmarks); the culture is about
using them *before* arguing or optimizing:

- **Know your budgets.** "A request must complete in 50 ms at p99", "start-up under 1 s", "under 2 GB of
  memory". Without a target, there's no way to know whether something is slow.
- **Profile before optimizing**, on realistic data and an optimized build. The hot spot is rarely where
  people guess.
- **Benchmark regressions in CI.** Run key benchmarks on a fixed machine and compare against the main
  branch (the module 6 challenges built a profile diff); flag slowdowns above a threshold.
- **Avoid premature *pessimization*.** Some things are free and always right: pass large objects by `const&`,
  `reserve` when you know the size, don't copy in range-`for`, pick the right container, move instead of
  copy. They don't need a benchmark.
- **Keep the fast path readable.** Optimized code needs a comment with the measurement that justified it,
  and a benchmark that keeps it honest.

"Make it work, make it right, make it fast", in that order. And when you do optimize, the big wins are
almost always algorithmic (an O(n²) loop, a database query in a loop, re-parsing the same file) rather than
micro-tuning.

## Secure coding in C++

Memory-safety bugs (buffer overflows, use-after-free) are the root cause of most serious security
vulnerabilities in C and C++ software. Most of the defenses are things this course has already taught;
here they are from the attacker's point of view.

### Validate all untrusted input

Anything that crosses a **trust boundary** (network data, files, command-line arguments, environment
variables, IPC, even your own database if others can write to it) is attacker-controlled:

- Validate at the boundary: lengths, ranges, character sets, structure. **Allow-list** what's valid instead
  of trying to block what's bad.
- Reject, don't "fix up": a half-repaired input is a new code path nobody tested.
- Put limits on everything: maximum message size, maximum nesting depth, maximum number of elements.
  Unbounded input is a denial-of-service attack.
- **Fuzz** every parser (libFuzzer with ASan/UBSan, from the "Testing C++" module).

### Buffer overflows

```cpp
char name[32];
std::strcpy(name, input);                    // overflow if input has 32+ characters
std::memcpy(buf, packet.data, packet.len);   // len comes from the attacker
```

Use types that know their size (`std::string`, `std::vector`, `std::span`), bounded APIs, and checked access
(`.at()`) in parsing code. In CI and debug builds, enable **hardening**: `-D_GLIBCXX_ASSERTIONS` (bounds checks
in libstdc++), `-D_FORTIFY_SOURCE=3` (checks in the C library), `-fstack-protector-strong` (stack canaries);
the "Writing Safe Code" module covers these.

### Format-string bugs

```cpp
std::printf(user_message);           // if the message contains %s or %n, printf reads (or writes!) memory
std::printf("%s", user_message);     // correct: the format is a constant, the data is an argument
```

Never let data become a format string. GCC's `-Wformat -Wformat-security` warns about non-literal format
strings, and C++20's `std::format` checks its format string at **compile time** (it must be a constant),
which eliminates this bug class; `std::vformat` takes runtime format strings and should never receive user
data as the format. The same applies to any template language: SQL (use parameterized queries), shell
commands (don't build them from strings), log templates.

### Integer overflow in size calculations

A classic exploit chain: an attacker supplies a count, the code computes `count * sizeof(Element)`, the
multiplication **wraps** around to a small number, a small buffer is allocated, and the following loop
writes `count` elements into it.

```cpp
std::uint32_t count = read_u32(packet);                       // attacker-controlled
std::uint32_t bytes = count * std::uint32_t{sizeof(Item)};    // 32-bit size field: may wrap to a tiny value
auto* items = static_cast<Item*>(std::malloc(bytes));
for (std::uint32_t i = 0; i < count; ++i) items[i] = read_item(packet);   // heap overflow
```

Defenses:

- **Check before multiplying**: `if (size != 0 && count > max / size) reject;` and before adding:
  `if (header > max - total) reject;`.
- GCC and Clang have `__builtin_mul_overflow(a, b, &result)` and `__builtin_add_overflow`, which return
  `true` on overflow (C23 standardized them as `ckd_mul`/`ckd_add`; C++26 adds saturating arithmetic such as
  `std::add_sat`).
- Check the count against the **actual remaining input** ("the packet claims 4 billion items but is 200
  bytes long").
- `std::vector<Item> items(count)` throws `std::length_error` or `std::bad_alloc` on absurd sizes instead of
  silently under-allocating, but a huge count is still a memory-exhaustion attack: limit it.

### More habits

- **Least privilege**: run with the fewest permissions, drop privileges after start-up.
- **Secure defaults**: TLS on, authentication required, debug endpoints off.
- **Dependencies**: keep them updated, and scan them for known vulnerabilities (CVEs) in CI.
- **Time-of-check to time-of-use** (TOCTOU): checking a file's permissions and then opening it by name lets
  an attacker swap the file in between; open first, then check the open handle.

## Common mistakes

- Optimizing by intuition, without a profile or a benchmark.
- Trusting input because "our client always sends valid data" (attackers don't use your client).
- `printf(msg)`, `syslog(LOG_INFO, msg)`, or a log template built by concatenating user text.
- `n * size` without an overflow check on a value that came from outside.
- Treating sanitizer or fuzzer findings in parsers as low priority.

:::quiz
Which line has a format-string vulnerability?

- [ ] `std::printf("%s\n", name);`
- [x] `std::printf(name);`
- [ ] `std::cout << name;`
- [ ] `std::string s = std::format("{}", name);`

Only `printf(name)` interprets the user's data as a format. `std::format("{}", name)` requires a constant
format string, so user data can only ever be an argument.
:::

:::quiz
`std::uint32_t total = count * 16;` where `count` is a `std::uint32_t` read from a network packet. What
happens if an attacker sends `count = 268435457` (2^28 + 1)?

- [ ] Undefined behavior: signed overflow
- [ ] `total` is 4294967312
- [x] The multiplication wraps around modulo 2^32, so `total` is 16
- [ ] The program throws `std::overflow_error`

Unsigned arithmetic is defined to wrap: (2^28 + 1) * 16 = 2^32 + 16, which is 16 modulo 2^32. The program
would allocate 16 bytes for 268 million items.
:::

:::exercise User text is not a template {easy}
This chat logger uses a small `{}`-style formatter. A user discovered that messages containing `{}`
print `<missing>`: the message is concatenated **into the format string**, the same mistake as
`printf(user_text)`. Fix it so user text is always passed as an argument.

**Input:** lines `USER MESSAGE...` until the end of input (the message is the rest of the line after the
user name and one space).

**Output:** each line as `[USER] MESSAGE`, with the message exactly as typed.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

// Replaces each "{}" in fmt with the next argument; "{}" without an argument becomes "<missing>".
std::string format(const std::string& fmt, const std::vector<std::string>& args) {
    std::string out;
    std::size_t next = 0;
    for (std::size_t i = 0; i < fmt.size(); ++i) {
        if (fmt[i] == '{' && i + 1 < fmt.size() && fmt[i + 1] == '}') {
            out += next < args.size() ? args[next++] : "<missing>";
            ++i;
        } else {
            out += fmt[i];
        }
    }
    return out;
}

int main() {
    std::string user, message;
    while (std::cin >> user && std::getline(std::cin >> std::ws, message)) {
        std::cout << format("[{}] " + message, {user}) << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

// Replaces each "{}" in fmt with the next argument; "{}" without an argument becomes "<missing>".
std::string format(const std::string& fmt, const std::vector<std::string>& args) {
    std::string out;
    std::size_t next = 0;
    for (std::size_t i = 0; i < fmt.size(); ++i) {
        if (fmt[i] == '{' && i + 1 < fmt.size() && fmt[i + 1] == '}') {
            out += next < args.size() ? args[next++] : "<missing>";
            ++i;
        } else {
            out += fmt[i];
        }
    }
    return out;
}

int main() {
    std::string user, message;
    while (std::cin >> user && std::getline(std::cin >> std::ws, message)) {
        std::cout << format("[{}] {}", {user, message}) << '\n';
    }
}
```

```hint
The format string must be a constant: `"[{}] {}"`. The user name **and** the message are arguments.
```

```stdin
alice hello world
bob how do I write {} in a format string?
```

```expected
[alice] hello world
[bob] how do I write {} in a format string?
```

```stdin
eve {}{}{} %s%n {0}
```

```expected
[eve] {}{}{} %s%n {0}
```

```stdin
mallory }{ {{}}
```

```expected hidden
[mallory] }{ {{}}
```

```checks
mustnot format\s*\(\s*""\s*\+ :: Never build the format string by concatenating user text.
```
:::

:::exercise Overflow-safe allocation size {medium}
A binary file format declares how many records follow, and the loader computes the buffer size as
`count * size + header`. The check below is broken: with a large enough count, the multiplication wraps
around and the "too large" check passes. Fix it.

**Input:** lines `COUNT SIZE HEADER` (unsigned decimal numbers that fit in `std::uint64_t`), until the end
of input.

**Output** per line:
- `overflow` if `COUNT * SIZE + HEADER` is larger than 2^64 - 1 (the largest `std::uint64_t`),
- otherwise `too large: N bytes` if the total `N` is larger than 1073741824 (1 GiB),
- otherwise `allocate N bytes`.

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    const std::uint64_t limit = 1073741824;
    std::uint64_t count, size, header;
    while (std::cin >> count >> size >> header) {
        std::uint64_t total = count * size + header;
        if (total > limit) std::cout << "too large: " << total << " bytes\n";
        else std::cout << "allocate " << total << " bytes\n";
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>
#include <limits>
#include <optional>

std::optional<std::uint64_t> checkedTotal(std::uint64_t count, std::uint64_t size, std::uint64_t header) {
    constexpr std::uint64_t max = std::numeric_limits<std::uint64_t>::max();
    if (size != 0 && count > max / size) return std::nullopt;
    std::uint64_t product = count * size;
    if (header > max - product) return std::nullopt;
    return product + header;
}

int main() {
    constexpr std::uint64_t limit = 1073741824;
    std::uint64_t count, size, header;
    while (std::cin >> count >> size >> header) {
        auto total = checkedTotal(count, size, header);
        if (!total) std::cout << "overflow\n";
        else if (*total > limit) std::cout << "too large: " << *total << " bytes\n";
        else std::cout << "allocate " << *total << " bytes\n";
    }
}
```

```hint
Check **before** each operation: `count * size` overflows exactly when `size != 0 && count > max / size`,
and `product + header` overflows exactly when `header > max - product`.
```

```stdin
100 16 64
1000000 2000 0
0 99999999999 10
```

```expected
allocate 1664 bytes
too large: 2000000000 bytes
allocate 10 bytes
```

```stdin
1152921504606846977 16 0
18446744073709551615 1 1
4294967296 4294967296 0
```

```expected
overflow
overflow
overflow
```

```stdin
1 18446744073709551615 0
1 18446744073709551614 1
2 9223372036854775808 0
67108864 16 0
67108864 16 1
```

```expected hidden
too large: 18446744073709551615 bytes
too large: 18446744073709551615 bytes
overflow
allocate 1073741824 bytes
too large: 1073741825 bytes
```
:::

:::exercise Validate sign-up records {medium}
Validate untrusted sign-up records with allow-lists and limits, reporting the first problem of each record.

**Input:** lines `USERNAME,AGE,EMAIL` until the end of input (lines numbered from 1).

**Checks**, in this order (the first failing one is reported):
1. The line must split at commas into exactly 3 fields (empty fields count): otherwise
   `wrong number of fields (K)`.
2. `username`: length 3 to 16 (`length`); first character `a`-`z` (`must start with a letter`); only
   `a`-`z`, `0`-`9`, `_` (`invalid character`).
3. `age`: one to three digits only (`not a number`); value 13 to 120 (`out of range`).
4. `email`: at most 254 characters (`too long`); no spaces (`contains a space`); exactly one `@`
   (`needs exactly one @`); non-empty part before the `@` (`empty local part`); the domain after the `@`
   split at `.` has at least two parts, all non-empty (`invalid domain`).

**Output:** per line, `line N: ok` or `line N: invalid FIELD: REASON` (for check 1:
`line N: wrong number of fields (K)`). Finally `accepted A, rejected R`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    int n = 0;
    while (std::getline(std::cin, line)) {
        ++n;
        std::cout << "line " << n << ": ok\n";
    }
    std::cout << "accepted " << n << ", rejected 0\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <vector>

std::vector<std::string> split(const std::string& s, char sep) {
    std::vector<std::string> parts;
    std::string part;
    std::istringstream in(s);
    while (std::getline(in, part, sep)) parts.push_back(part);
    if (s.empty() || s.back() == sep) parts.push_back("");   // getline drops a trailing empty field
    return parts;
}

std::optional<std::string> checkUsername(const std::string& u) {
    if (u.size() < 3 || u.size() > 16) return "length";
    if (u[0] < 'a' || u[0] > 'z') return "must start with a letter";
    for (char c : u)
        if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_')) return "invalid character";
    return std::nullopt;
}

std::optional<std::string> checkAge(const std::string& a) {
    if (a.empty() || a.size() > 3 || !std::all_of(a.begin(), a.end(), [](char c) { return c >= '0' && c <= '9'; }))
        return "not a number";
    int age = std::stoi(a);
    if (age < 13 || age > 120) return "out of range";
    return std::nullopt;
}

std::optional<std::string> checkEmail(const std::string& e) {
    if (e.size() > 254) return "too long";
    if (e.find(' ') != std::string::npos) return "contains a space";
    if (std::count(e.begin(), e.end(), '@') != 1) return "needs exactly one @";
    std::size_t at = e.find('@');
    if (at == 0) return "empty local part";
    std::vector<std::string> labels = split(e.substr(at + 1), '.');
    if (labels.size() < 2 || std::any_of(labels.begin(), labels.end(), [](const std::string& l) { return l.empty(); }))
        return "invalid domain";
    return std::nullopt;
}

int main() {
    std::string line;
    int n = 0, accepted = 0, rejected = 0;
    while (std::getline(std::cin, line)) {
        ++n;
        std::vector<std::string> fields = split(line, ',');
        std::string problem;
        if (fields.size() != 3) {
            problem = "wrong number of fields (" + std::to_string(fields.size()) + ")";
        } else if (auto u = checkUsername(fields[0])) {
            problem = "invalid username: " + *u;
        } else if (auto a = checkAge(fields[1])) {
            problem = "invalid age: " + *a;
        } else if (auto m = checkEmail(fields[2])) {
            problem = "invalid email: " + *m;
        }
        if (problem.empty()) {
            std::cout << "line " << n << ": ok\n";
            ++accepted;
        } else {
            std::cout << "line " << n << ": " << problem << '\n';
            ++rejected;
        }
    }
    std::cout << "accepted " << accepted << ", rejected " << rejected << '\n';
}
```

```hint
One small function per field, each returning `std::optional<std::string>` (the reason, or nothing if the
field is valid), keeps the "first failing check" logic simple.
```

```hint
Careful when splitting: `std::getline` with a separator doesn't produce a final empty field for `a,b,`.
Count the fields yourself or add the trailing empty one.
```

```stdin
alice_01,30,alice@example.com
Bob,30,bob@example.com
ca,40,c@x.io
dave!,40,d@x.io
erin,12,e@x.io
frank,abc,f@x.io
```

```expected
line 1: ok
line 2: invalid username: must start with a letter
line 3: invalid username: length
line 4: invalid username: invalid character
line 5: invalid age: out of range
line 6: invalid age: not a number
accepted 1, rejected 5
```

```stdin
gina,25,gina@@x.io
hank,25,@x.io
ivy,25,ivy@localhost
jo_e,25,jo e@x.io
kim,25,kim@x..io
lea,25,lea@x.io,extra
max,0025,max@x.io
ned,120,ned@x.y
```

```expected
line 1: invalid email: needs exactly one @
line 2: invalid email: empty local part
line 3: invalid email: invalid domain
line 4: invalid email: contains a space
line 5: invalid email: invalid domain
line 6: wrong number of fields (4)
line 7: invalid age: not a number
line 8: ok
accepted 1, rejected 7
```

```stdin
,,
abcdefghijklmnopq,20,a@b.c
otto,99,otto@.com
pia,13,pia@sub.example.org
```

```expected hidden
line 1: invalid username: length
line 2: invalid username: length
line 3: invalid email: invalid domain
line 4: ok
accepted 1, rejected 3
```
:::
