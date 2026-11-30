---
title: Parsing Untrusted Input Safely
summary: Treat every byte from outside as hostile - strict parsing with std::from_chars, allowlists instead of denylists, limits before allocation, canonicalize-then-check for paths, and turning unstructured input into typed values at the boundary.
---

Most of the bugs in lesson 1 have the same root cause: code that **trusted** input it should have
checked. A length field that was believed, a path that was concatenated, a format string that came from a
user. Input handling is where your program meets the attacker, so it deserves its own discipline.

## Parse, don't validate

The most useful principle is to convert untrusted input into **typed values at the boundary**, and to
reject anything that doesn't convert cleanly. Code past the boundary then works with a `Port`, a
`RelativePath` or a `Request`, never with raw strings that some function "probably" checked earlier.

```cpp
struct Port { std::uint16_t value; };                        // can only hold 1..65535 if constructed by parsePort
std::optional<Port> parsePort(std::string_view text);       // the ONLY way to make one from input
void listen(Port p);                                        // cannot be called with unchecked data
```

The parsing itself must be **strict**. The C library's conversions are not:

```cpp run
#include <charconv>
#include <cstdlib>
#include <iostream>
#include <string>
#include <system_error>

void strict(const std::string& s) {
    int value = 0;
    auto [ptr, ec] = std::from_chars(s.data(), s.data() + s.size(), value);
    std::cout << "from_chars(\"" << s << "\"): ";
    if (ec == std::errc::result_out_of_range) std::cout << "rejected (out of range)\n";
    else if (ec != std::errc{} || ptr != s.data() + s.size()) std::cout << "rejected\n";
    else std::cout << value << '\n';
}

int main() {
    std::cout << "atoi(\"12abc\") = " << std::atoi("12abc") << '\n';   // silently ignores the rest
    std::cout << "atoi(\"abc\") = " << std::atoi("abc") << '\n';       // error looks like a real 0
    for (std::string s : {"12abc", "abc", "0", " 12", "+12", "99999999999", "443"}) strict(s);
}
```

```output
atoi("12abc") = 12
atoi("abc") = 0
from_chars("12abc"): rejected
from_chars("abc"): rejected
from_chars("0"): 0
from_chars(" 12"): rejected
from_chars("+12"): rejected
from_chars("99999999999"): rejected (out of range)
from_chars("443"): 443
```

`std::from_chars` (C++17) doesn't skip whitespace, doesn't accept `+`, reports overflow instead of invoking
undefined behavior, doesn't depend on the locale, and tells you exactly where it stopped, so "the whole
string was a number" is a one-line check. Avoid `atoi`, `atol` and `sscanf("%d")`, whose overflow behavior
is undefined, and be careful with `std::stoi`, which accepts trailing garbage (`"12abc"` gives 12).

## Allowlists, not denylists

A denylist rejects known-bad input ("no `<script>`", "no `../`"). Attackers specialize in spellings you
didn't list: `..%2f`, `..\`, `....//`, Unicode lookalikes, overlong UTF-8. An **allowlist** accepts only
known-good input ("1 to 64 characters from `[a-z0-9-]`") and is short, testable and complete by
construction. When you must accept rich input (a file name, a URL), parse it into components and allowlist
each component.

## Limits before allocation

Every quantity an attacker controls needs an upper bound **checked before you act on it**:

- lengths and counts in headers, before allocating or looping
- total message size, before buffering
- nesting depth for recursive formats (JSON, XML, protobuf), or recursion turns into stack exhaustion
- number of items, keys, headers, decompressed size (zip bombs), time spent

```cpp
constexpr std::size_t kMaxBody = 1 << 20;
if (contentLength > kMaxBody) return reject(413);   // before reserve(), before reading
body.reserve(contentLength);
```

> **Pitfall:** `vector.reserve(header.count)` with an unchecked count is a one-packet denial of service:
> the attacker sends `count = 4 billion` and your process allocates (or dies trying) before reading a
> single element.

## Canonicalize, then check

When input names a resource (a path, a URL, a host name), check the **final, canonical form**, the one the
system will actually use. Checking the raw string and then letting the OS resolve it is the path traversal
bug: `uploads/../../etc/passwd` contains no forbidden prefix but resolves outside `uploads/`.

1. Reject what you never need: absolute paths, backslashes, NUL bytes, percent-encoding (decode once, at a
   single place, if you need it at all).
2. Normalize: split into segments, drop `.`, resolve `..` **without** walking above the root.
3. Check the result against the allowed base, then use exactly that result.

On a real file system, symlinks can still redirect a canonical path; open files relative to a directory
handle with `openat2(..., RESOLVE_BENEATH)` on Linux, which makes the kernel enforce the boundary at
use time (closing the TOCTOU gap from lesson 1).

## Hand-written parsers

When you write a parser for a binary or text format, structure it so that safety is easy to see:

- a **cursor** that knows how many bytes remain, with `need(n)` checks before every read
- an **explicit state machine** instead of ad hoc flag variables
- **one error path** that reports the offset of the problem and stops; never "skip and continue" on
  malformed security-relevant input
- a fuzz target for it from day one (previous lesson)

:::quiz
A service checks `if (path.find("../") != npos) reject();` and then opens `base + "/" + path`. Which input
still escapes the base directory?

- [ ] `a/b/c.txt`
- [x] `..` (just the two dots)
- [ ] `./a.txt`
- [ ] `a..b.txt`

`..` alone contains no `../`, and `base + "/.."` is the parent directory. Denylist checks on raw strings miss
spellings like this one, `a/..`, or `..\` on Windows. Normalize first, then check.
:::

:::quiz
Which parser behavior is safest when a length field exceeds the remaining input?

- [ ] read what is available and continue with the next record
- [ ] clamp the length to the remaining size
- [x] stop and report a parse error with the offset
- [ ] allocate the declared length and wait for more data

Malformed security-relevant input should be rejected, not repaired. Repairing it means your parser and the
sender's parser (or a second parser in a proxy) may disagree about what the message says, which is itself
a classic vulnerability (request smuggling).
:::

:::exercise Strict port parser {easy}
Parse TCP port numbers from untrusted text with `std::from_chars`.

**Input:** one candidate per line; take the whole line, including any spaces.

**Valid** ports consist only of the digits `0`-`9`, have no leading zero, and have a value from 1 to 65535.

**Output:** `port N` for a valid port, otherwise `invalid: "LINE"`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <charconv>
#include <iostream>
#include <string>
#include <system_error>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        unsigned value = 0;
        auto [ptr, ec] = std::from_chars(line.data(), line.data() + line.size(), value);
        bool ok = ec == std::errc{} && ptr == line.data() + line.size() && !line.empty() && line[0] != '0' &&
                  value >= 1 && value <= 65535;
        if (ok) std::cout << "port " << value << '\n';
        else std::cout << "invalid: \"" << line << "\"\n";
    }
}
```

```hint
After `from_chars`, require three things: no error code, `ptr` at the end of the string, and the value in
range. Then check the first character for a leading zero.
```

```stdin
443
8080
0
65536
08080
```

```expected
port 443
port 8080
invalid: "0"
invalid: "65536"
invalid: "08080"
```

```stdin
 22
22 
+22
-1
99999999999999999999
65535
1
```

```expected hidden
invalid: " 22"
invalid: "22 "
invalid: "+22"
invalid: "-1"
invalid: "99999999999999999999"
port 65535
port 1
```

```checks
must from_chars :: Parse with std::from_chars.
mustnot \b(atoi|stoi|strtol|sscanf)\b :: Don't use the lenient C or std::stoi conversions here.
```
:::

:::exercise Path traversal guard {medium}
Resolve user-supplied relative paths inside a base directory, rejecting anything that could escape it.

**Input:** the first line is the base directory (absolute, already normalized, no trailing `/`). Each
following line is a user path (the whole line).

**Checks**, in this order, each producing `rejected: REASON`:

1. empty line: `empty`
2. contains `\`: `backslash`
3. contains `%`: `encoded characters`
4. starts with `/`: `absolute path`
5. normalize: split on `/`; skip empty segments and `.`; `..` removes the last kept segment, and if there
   is none: `escapes base`
6. a kept segment starting with `.`: `hidden file SEGMENT` (the first one)
7. nothing kept: `resolves to base`

**Output:** `ok: BASE/SEG/SEG...` or `rejected: REASON`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string base, path;
    std::getline(std::cin, base);
    while (std::getline(std::cin, path)) {
    }
}
```

```cpp solution
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

std::string resolve(const std::string& base, const std::string& path) {
    if (path.empty()) return "rejected: empty";
    if (path.find('\\') != std::string::npos) return "rejected: backslash";
    if (path.find('%') != std::string::npos) return "rejected: encoded characters";
    if (path[0] == '/') return "rejected: absolute path";
    std::vector<std::string> kept;
    std::istringstream in(path);
    for (std::string seg; std::getline(in, seg, '/');) {
        if (seg.empty() || seg == ".") continue;
        if (seg == "..") {
            if (kept.empty()) return "rejected: escapes base";
            kept.pop_back();
        } else {
            kept.push_back(seg);
        }
    }
    for (const auto& s : kept)
        if (s[0] == '.') return "rejected: hidden file " + s;
    if (kept.empty()) return "rejected: resolves to base";
    std::string out = base;
    for (const auto& s : kept) out += "/" + s;
    return "ok: " + out;
}

int main() {
    std::string base, path;
    std::getline(std::cin, base);
    while (std::getline(std::cin, path)) std::cout << resolve(base, path) << '\n';
}
```

```hint
Use a `std::vector<std::string>` as a stack of segments: push normal segments, pop on `..`, and reject a
pop on an empty stack.
```

```stdin
/srv/uploads
avatars/alice.png
../etc/passwd
avatars/../../secret
./docs//report.pdf
/etc/shadow
```

```expected
ok: /srv/uploads/avatars/alice.png
rejected: escapes base
rejected: escapes base
ok: /srv/uploads/docs/report.pdf
rejected: absolute path
```

```stdin
/data
a/b/../c

..\windows
..%2fetc
config/.env
a/..
x/./y/.././z/
...
```

```expected hidden
ok: /data/a/c
rejected: empty
rejected: backslash
rejected: encoded characters
rejected: hidden file .env
rejected: resolves to base
ok: /data/x/z
rejected: hidden file ...
```
:::

:::exercise Netstring decoder with limits {hard}
Decode a stream of netstrings defensively, with limits on item size and item count.

**Format:** a netstring is `LEN:DATA,` where `LEN` is the decimal length of `DATA` in bytes. Example:
`5:hello,0:,3:abc,`.

**Input:** the first line is `MAX_ITEM MAX_ITEMS`. The second line is the stream (it may be empty).

**Rules**, checked for each item starting at offset `O` (0-based byte offsets in the stream):

- `LEN` must be 1 to 9 digits followed by `:`, with no leading zero unless it is exactly `0`; otherwise
  `error: bad length at offset O`
- if this would be item number `MAX_ITEMS + 1`: `error: too many items at offset O` (checked first, before
  the length)
- if `LEN > MAX_ITEM`: `error: item at offset O too large (LEN > MAX_ITEM)`, checked before looking at the
  data
- if fewer than `LEN + 1` bytes remain after the `:`: `error: truncated item at offset O`
- if the byte after the data is not `,`: `error: missing comma at offset P` where `P` is the offset where
  the comma should be

**Output:** `item K: DATA` for each decoded item (K from 1), and after the stream ends cleanly,
`ok K items`. On an error, print the items decoded so far, then the error line, and stop.

```cpp starter
#include <iostream>
#include <string>

int main() {
    long long maxItem, maxItems;
    std::string stream;
    std::cin >> maxItem >> maxItems;
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    long long maxItem = 0, maxItems = 0;
    std::cin >> maxItem >> maxItems;
    std::string stream;
    std::getline(std::cin, stream);   // rest of the first line
    std::getline(std::cin, stream);
    std::size_t pos = 0;
    long long count = 0;
    while (pos < stream.size()) {
        std::size_t start = pos;
        if (count == maxItems) {
            std::cout << "error: too many items at offset " << start << '\n';
            return 0;
        }
        std::size_t d = pos;
        while (d < stream.size() && d - pos < 10 && stream[d] >= '0' && stream[d] <= '9') ++d;
        std::size_t digits = d - pos;
        bool ok = digits >= 1 && digits <= 9 && d < stream.size() && stream[d] == ':' &&
                  !(digits > 1 && stream[pos] == '0');
        if (!ok) {
            std::cout << "error: bad length at offset " << start << '\n';
            return 0;
        }
        long long len = std::stoll(stream.substr(pos, digits));
        if (len > maxItem) {
            std::cout << "error: item at offset " << start << " too large (" << len << " > " << maxItem << ")\n";
            return 0;
        }
        std::size_t dataStart = d + 1;
        std::size_t remaining = stream.size() - dataStart;
        if (remaining < static_cast<std::size_t>(len) + 1) {
            std::cout << "error: truncated item at offset " << start << '\n';
            return 0;
        }
        std::size_t commaPos = dataStart + static_cast<std::size_t>(len);
        if (stream[commaPos] != ',') {
            std::cout << "error: missing comma at offset " << commaPos << '\n';
            return 0;
        }
        ++count;
        std::cout << "item " << count << ": " << stream.substr(dataStart, static_cast<std::size_t>(len)) << '\n';
        pos = commaPos + 1;
    }
    std::cout << "ok " << count << " items\n";
}
```

```hint
Parse the length with a loop over at most 10 characters, so a 50-digit "length" is rejected without ever
being converted to a number.
```

```hint
Compare the declared length with the bytes that remain (`remaining < len + 1`) rather than computing an
end offset and comparing it with the size.
```

```stdin
16 10
5:hello,0:,3:a,b,
```

```expected
item 1: hello
item 2: 
item 3: a,b
ok 3 items
```

```stdin
4 10
3:abc,5:hello,
```

```expected
item 1: abc
error: item at offset 6 too large (5 > 4)
```

```stdin
100 2
1:x,1:y,1:z,
```

```expected hidden
item 1: x
item 2: y
error: too many items at offset 8
```

```stdin
100 10
2:ab,03:abc,
```

```expected hidden
item 1: ab
error: bad length at offset 5
```

```stdin
100 10
3:abcd,
```

```expected hidden
error: missing comma at offset 5
```

```stdin
1000000000 10
1:a,999999999:short,
```

```expected hidden
item 1: a
error: truncated item at offset 4
```

```stdin
100 10
1234567890:x,
```

```expected hidden
error: bad length at offset 0
```

```stdin
5 0

```

```expected hidden
ok 0 items
```
:::
