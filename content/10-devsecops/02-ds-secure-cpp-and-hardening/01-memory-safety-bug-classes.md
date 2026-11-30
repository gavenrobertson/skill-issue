---
title: Memory-Safety Bug Classes
summary: The C++ weaknesses behind most security advisories - out-of-bounds access, use after free, format strings, integer overflow that leads to under-allocation, and time-of-check/time-of-use races - and the coding patterns that prevent each one.
---

Microsoft and Google have both reported that roughly **70% of their serious security bugs are
memory-safety issues** in C and C++ code. That number is why governments now publish guidance about
memory-safe languages, and why a C++ engineer who ships network-facing code needs to know these bug classes
by name, recognize them in review, and write code where they can't happen.

This lesson shows each bug in a small illustrative snippet (plain fences: they are not run, because their
behavior is undefined) and then the defensive pattern.

## Out-of-bounds read and write (CWE-125, CWE-787)

Writing past the end of a buffer overwrites whatever lives next to it: other variables, a return address,
heap metadata, a function pointer. Reading past the end leaks it (Heartbleed read up to 64 KiB of server
memory because it trusted a length field from the network).

```cpp
char name[16];
std::strcpy(name, request.user);        // no length check: overflow if user has 16+ chars

std::uint16_t len = read_u16(packet);   // attacker controls len
std::memcpy(reply, payload, len);       // reads past the end of payload if len is a lie
```

The defenses are to **carry the size with the pointer** and check it once, at the boundary:

- use `std::string`, `std::vector`, `std::array` and `std::span` instead of raw arrays and pointer + length
  pairs; `std::span` keeps the size next to the data
- validate every length field against the bytes **actually available** before using it
- in hardened builds, `operator[]` of standard containers checks bounds (`_GLIBCXX_ASSERTIONS`, next lesson);
  use `.at()` where an exception is the right response

## Use after free (CWE-416)

Using memory after it was freed is particularly dangerous because the allocator will hand the same memory to
someone else: the stale pointer then reads or writes *another object*. In modern C++ the most common source
isn't a manual `delete` but a **dangling reference or iterator**:

```cpp
std::vector<Session> sessions = load();
Session& first = sessions.front();
sessions.push_back(make_session());     // may reallocate: `first` now refers to freed memory
first.touch();                          // use after free

std::string_view name = get_user().name();   // get_user() returns by value: the temporary dies here
log(name);                                   // dangling view
```

Defenses: clear **ownership** (`std::unique_ptr`, values, no raw owning pointers), don't hold references or
iterators across operations that can reallocate, return `std::string` rather than views into temporaries,
and run tests under AddressSanitizer, which detects this reliably (lesson 3).

## Format strings (CWE-134)

`printf`-family functions interpret their **first** argument. If an attacker controls it, `%x` reads stack
memory and `%n` *writes* to memory.

```cpp
std::printf(user_message);         // vulnerable: user_message is a format string
std::printf("%s", user_message);   // safe: user_message is data
```

GCC and Clang warn about this with `-Wformat -Wformat-security` (make it an error with
`-Werror=format-security`). In C++20, `std::format` requires the format string to be a compile-time
constant, which removes the bug class entirely; for a runtime format you must write `std::vformat`
explicitly, which stands out in review.

## Integer overflow leading to under-allocation (CWE-190 then CWE-787)

Integer bugs become memory bugs when the result is used as a size. The classic pattern computes
`count * element_size` in a type that is too small, the product wraps around to a small number, a small
buffer is allocated, and then `count` elements are written into it.

```cpp run
#include <cstdint>
#include <iostream>

int main() {
    std::uint32_t count = 0x40000001;   // attacker-chosen element count
    std::uint32_t size = 4;             // bytes per element
    std::uint32_t bytes = count * size; // unsigned arithmetic wraps modulo 2^32
    std::cout << "requested " << count << " elements, allocating " << bytes << " bytes\n";

    std::uint64_t total = 0;
    bool overflow = __builtin_mul_overflow(std::uint64_t{count}, std::uint64_t{size}, &total);
    std::cout << "64-bit product " << total << (overflow ? " (overflow)" : "") << '\n';

    std::uint32_t checked = 0;
    if (__builtin_mul_overflow(count, size, &checked)) std::cout << "rejected: size does not fit in 32 bits\n";
}
```

```output
requested 1073741825 elements, allocating 4 bytes
64-bit product 4294967300
rejected: size does not fit in 32 bits
```

Points to remember:

- **Unsigned** overflow is defined (it wraps), which is exactly why it silently produces small sizes.
- **Signed** overflow is **undefined behavior**: the compiler may assume it never happens and delete your
  after-the-fact check (`if (a + b < a)`). Check *before* the operation, or use
  `__builtin_add_overflow` / `__builtin_mul_overflow` (GCC and Clang), which compute the result and report
  overflow without UB. C++26 adds `std::add_sat`, `std::mul_sat` and friends for saturating arithmetic.
- Validate sizes against a **maximum you are willing to allocate**, not just against overflow: a
  successful 4 GiB allocation because a header said so is a denial of service.
- Watch implicit conversions: a negative `int` length converted to `std::size_t` becomes enormous.
  `-Wconversion -Wsign-conversion` find many of these.

## Time-of-check to time-of-use (CWE-367)

A TOCTOU race checks a property of a resource, then uses the resource assuming the property still holds.
Between the two steps, another process changes it.

```cpp
if (access(path, W_OK) == 0) {      // check: may the *real* user write this file?
    int fd = open(path, O_WRONLY);  // use: an attacker swapped path for a symlink to /etc/passwd
}
```

The defense is to make the check and the use the **same operation**, on the same object: open first (with
`O_NOFOLLOW`, inside a directory you opened with `openat`), then check the opened file descriptor with
`fstat`. In general: check properties of the *handle* you will use, never of a *name* that can be rebound.
The same pattern appears beyond files: validating a shared-memory structure and then reading it again
(double fetch), or checking a token and then re-reading it from a mutable buffer.

:::quiz
Which of these lines can cause a use after free?

```cpp
std::vector<int> v = {1, 2, 3};
int* p = &v[0];          // (A)
v.push_back(4);          // (B)
std::cout << *p;         // (C)
```

- [ ] (A), taking the address of an element
- [ ] (B), by itself
- [x] (C), because (B) may have reallocated the storage `p` points into
- [ ] none, `std::vector` is memory safe

`push_back` may move the elements to a new allocation and free the old one. Dereferencing `p` afterwards
reads freed memory. AddressSanitizer reports this as `heap-use-after-free`.
:::

:::quiz
Why is `if (len + offset < len) reject();` an unreliable overflow check when `len` and `offset` are `int`?

- [ ] it's correct
- [x] signed overflow is undefined behavior, so the compiler may assume the condition is always false and remove it
- [ ] it only works on big-endian machines
- [ ] `<` should be `<=`

For unsigned types the wrap-around check works; for signed types, check before adding (for example
`offset > INT_MAX - len`) or use `__builtin_add_overflow`.
:::

:::exercise Checked allocation size {easy}
Before allocating `count` elements of `size` bytes each, check the multiplication and a size limit.

**Input:** lines `COUNT SIZE LIMIT`, three unsigned 64-bit integers.

**Output** per line:

- `overflow` if `COUNT * SIZE` does not fit in 64 bits
- `too large: BYTES > LIMIT` if the product exceeds `LIMIT`
- `ok: BYTES bytes` otherwise

```cpp starter
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t count, size, limit;
    while (std::cin >> count >> size >> limit) {
        std::cout << "ok: " << count * size << " bytes\n";   // unchecked!
    }
}
```

```cpp solution
#include <cstdint>
#include <iostream>

int main() {
    std::uint64_t count, size, limit;
    while (std::cin >> count >> size >> limit) {
        std::uint64_t bytes = 0;
        if (__builtin_mul_overflow(count, size, &bytes)) std::cout << "overflow\n";
        else if (bytes > limit) std::cout << "too large: " << bytes << " > " << limit << '\n';
        else std::cout << "ok: " << bytes << " bytes\n";
    }
}
```

```hint
`__builtin_mul_overflow(a, b, &result)` returns `true` if the product overflowed. Without it, check
`size != 0 && count > UINT64_MAX / size` before multiplying.
```

```stdin
1000 16 1048576
1000000 16 1048576
4611686018427387905 4 18446744073709551615
```

```expected
ok: 16000 bytes
too large: 16000000 > 1048576
overflow
```

```stdin
0 18446744073709551615 0
4294967296 4294967296 100
4294967295 4294967297 18446744073709551615
```

```expected hidden
ok: 0 bytes
overflow
ok: 18446744073709551615 bytes
```
:::

:::exercise Bounds-checked TLV parser {medium}
Parse type-length-value records from an untrusted byte stream without ever reading past the end.

**Input:** one line of hex digits (case-insensitive); spaces are ignored. If the digits are not all hex or
their count is odd, print `error: bad hex` and stop.

**Format:** each record is a 1-byte type, a 2-byte **big-endian** length `L`, then `L` value bytes.

**Output:** one line per record:

- `type 0xTT len L text "VALUE"` if every value byte is printable ASCII (0x20 to 0x7e) other than `"` and
  `\` (an empty value counts as text)
- `type 0xTT len L hex VALUE` otherwise (lowercase hex, no spaces)

`TT` is two lowercase hex digits. On a malformed record print one error and stop:

- `error: truncated header at offset O` if fewer than 3 bytes remain for the header
- `error: record at offset O declares L bytes but only R remain` if the value doesn't fit

`O` is the byte offset where the record starts. If the whole stream parsed, print `ok N records`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    std::getline(std::cin, line);
}
```

```cpp solution
#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>
#include <vector>

int hexval(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

std::string hex2(unsigned v) {
    const char* d = "0123456789abcdef";
    return {d[v >> 4], d[v & 15]};
}

int main() {
    std::string line, digits;
    std::getline(std::cin, line);
    for (char c : line) if (c != ' ') digits += c;
    std::vector<std::uint8_t> bytes;
    bool ok = digits.size() % 2 == 0;
    for (std::size_t i = 0; ok && i < digits.size(); i += 2) {
        int hi = hexval(digits[i]), lo = hexval(digits[i + 1]);
        if (hi < 0 || lo < 0) ok = false;
        else bytes.push_back(static_cast<std::uint8_t>(hi * 16 + lo));
    }
    if (!ok) {
        std::cout << "error: bad hex\n";
        return 0;
    }
    std::size_t pos = 0;
    int records = 0;
    while (pos < bytes.size()) {
        std::size_t remaining = bytes.size() - pos;
        if (remaining < 3) {
            std::cout << "error: truncated header at offset " << pos << '\n';
            return 0;
        }
        unsigned type = bytes[pos];
        std::size_t len = static_cast<std::size_t>(bytes[pos + 1]) << 8 | bytes[pos + 2];
        if (len > remaining - 3) {
            std::cout << "error: record at offset " << pos << " declares " << len << " bytes but only "
                      << remaining - 3 << " remain\n";
            return 0;
        }
        bool text = true;
        for (std::size_t i = 0; i < len; ++i) {
            std::uint8_t b = bytes[pos + 3 + i];
            if (b < 0x20 || b > 0x7e || b == '"' || b == '\\') text = false;
        }
        std::cout << "type 0x" << hex2(type) << " len " << len;
        if (text) std::cout << " text \"" << std::string(bytes.begin() + pos + 3, bytes.begin() + pos + 3 + len) << "\"\n";
        else {
            std::cout << " hex ";
            for (std::size_t i = 0; i < len; ++i) std::cout << hex2(bytes[pos + 3 + i]);
            std::cout << '\n';
        }
        pos += 3 + len;
        ++records;
    }
    std::cout << "ok " << records << " records\n";
}
```

```hint
Compare the declared length with `remaining - 3` (after checking that `remaining >= 3`). Never compute
`pos + 3 + len` and compare it with the size: with attacker-controlled values that addition is where
overflow bugs hide.
```

```stdin
01 0005 68656c6c6f 02 0002 00ff 03 0000
```

```expected
type 0x01 len 5 text "hello"
type 0x02 len 2 hex 00ff
type 0x03 len 0 text ""
ok 3 records
```

```stdin
0a0003414243 0bffff 4142
```

```expected
type 0x0a len 3 text "ABC"
error: record at offset 6 declares 65535 bytes but only 2 remain
```

```stdin
01000122 FF00
```

```expected hidden
type 0x01 len 1 hex 22
error: truncated header at offset 4
```

```stdin
010001zz
```

```expected hidden
error: bad hex
```
:::

:::exercise Format string auditor {hard}
Write a tiny static analyzer that flags `printf`-family calls whose format argument is not a string
literal.

**Input:** lines of C++ source. Each call is entirely on one line.

**Rules:**

- Skip a line whose first non-space characters are `//`.
- Scan the line left to right, skipping over string literals (`"..."`, with `\` escaping the next
  character) and character literals (`'...'`, same escaping), so text inside literals is never treated as
  code.
- A call is one of the identifiers `printf`, `fprintf`, `sprintf`, `snprintf`, `syslog` (not preceded by a
  letter, digit or `_`, and not followed by one), followed by optional spaces and `(`.
- Split the arguments at commas that are at parenthesis depth 0 and outside literals, up to the matching
  `)`. Trim spaces around each argument.
- The format argument is argument number 0 for `printf`, 1 for `fprintf`, `sprintf` and `syslog`, and 2 for
  `snprintf`. It is a literal if it starts with `"`.

**Output:** for each call in order, if the format argument is missing: `line N: FUNC missing format
argument`; if it is not a literal: `line N: FUNC format is not a literal: ARG`. Lines are numbered from 1.
Finally `F findings in C calls`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "0 findings in 0 calls\n";
}
```

```cpp solution
#include <cctype>
#include <iostream>
#include <map>
#include <string>
#include <vector>

bool isIdent(char c) { return std::isalnum(static_cast<unsigned char>(c)) || c == '_'; }

// position just after the literal starting at i (line[i] is the quote)
std::size_t skipLiteral(const std::string& s, std::size_t i) {
    char q = s[i];
    for (++i; i < s.size(); ++i) {
        if (s[i] == '\\') ++i;
        else if (s[i] == q) return i + 1;
    }
    return s.size();
}

std::string trim(const std::string& s) {
    auto b = s.find_first_not_of(' '), e = s.find_last_not_of(' ');
    return b == std::string::npos ? "" : s.substr(b, e - b + 1);
}

int main() {
    const std::map<std::string, int> fmtIndex = {
        {"printf", 0}, {"fprintf", 1}, {"sprintf", 1}, {"snprintf", 2}, {"syslog", 1}};
    std::string line;
    int lineNo = 0, findings = 0, calls = 0;
    while (std::getline(std::cin, line)) {
        ++lineNo;
        auto first = line.find_first_not_of(" \t");
        if (first != std::string::npos && line.compare(first, 2, "//") == 0) continue;
        std::size_t i = 0;
        while (i < line.size()) {
            char c = line[i];
            if (c == '"' || c == '\'') { i = skipLiteral(line, i); continue; }
            if (!isIdent(c) || (i > 0 && isIdent(line[i - 1]))) { ++i; continue; }
            std::size_t j = i;
            while (j < line.size() && isIdent(line[j])) ++j;
            std::string word = line.substr(i, j - i);
            std::size_t k = j;
            while (k < line.size() && line[k] == ' ') ++k;
            auto it = fmtIndex.find(word);
            if (it == fmtIndex.end() || k >= line.size() || line[k] != '(') { i = j; continue; }
            // split arguments
            std::vector<std::string> args;
            std::string cur;
            int depth = 0;
            std::size_t p = k + 1;
            for (; p < line.size(); ++p) {
                char d = line[p];
                if (d == '"' || d == '\'') {
                    std::size_t e = skipLiteral(line, p);
                    cur += line.substr(p, e - p);
                    p = e - 1;
                } else if (d == '(') { ++depth; cur += d; }
                else if (d == ')') {
                    if (depth == 0) break;
                    --depth;
                    cur += d;
                } else if (d == ',' && depth == 0) { args.push_back(trim(cur)); cur.clear(); }
                else cur += d;
            }
            if (!trim(cur).empty() || !args.empty()) args.push_back(trim(cur));
            ++calls;
            std::size_t idx = static_cast<std::size_t>(it->second);
            if (idx >= args.size() || args[idx].empty()) {
                std::cout << "line " << lineNo << ": " << word << " missing format argument\n";
                ++findings;
            } else if (args[idx][0] != '"') {
                std::cout << "line " << lineNo << ": " << word << " format is not a literal: " << args[idx] << '\n';
                ++findings;
            }
            i = k + 1;   // continue scanning inside the arguments (nested calls)
        }
    }
    std::cout << findings << " findings in " << calls << " calls\n";
}
```

```hint
Write the literal-skipping helper first and use it in two places: when scanning the line for identifiers,
and when splitting arguments (so a `,` or `)` inside `"a, b)"` doesn't split anything).
```

```hint
After handling a call, continue scanning just after its `(` rather than after its `)`: arguments can
contain further calls, like `printf("%s", fmt(sprintf_buf))`.
```

```stdin
printf("hello %s\n", name);
printf(msg);
fprintf(stderr, user_input);
snprintf(buf, sizeof(buf), "%d", n);
// printf(commented_out);
puts("printf(not a call)");
```

```expected
line 2: printf format is not a literal: msg
line 3: fprintf format is not a literal: user_input
2 findings in 4 calls
```

```stdin
std::printf (fmt.c_str());
syslog(LOG_ERR, "%s", err);
syslog(LOG_ERR, err);
snprintf(buf, n, get_fmt(a, b), x);
my_printf(x); printf_s(y);
fprintf(f);
```

```expected
line 1: printf format is not a literal: fmt.c_str()
line 3: syslog format is not a literal: err
line 4: snprintf format is not a literal: get_fmt(a, b)
line 6: fprintf missing format argument
4 findings in 5 calls
```

```stdin
    printf("a, b)", sprintf(out, tmpl), c);
char q = '"'; printf(q == 'x' ? "x" : "y");
printf();
  // fprintf(stderr, bad);
sprintf(dst, "%s", "printf(evil)");
```

```expected hidden
line 1: sprintf format is not a literal: tmpl
line 2: printf format is not a literal: q == 'x' ? "x" : "y"
line 3: printf missing format argument
3 findings in 5 calls
```
:::
