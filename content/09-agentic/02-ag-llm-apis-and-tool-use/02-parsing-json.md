---
title: Parsing JSON in C++
summary: Build the JSON value type and a recursive-descent parser you'll reuse for the rest of the track, including number grammar, string escapes, UTF-16 surrogate pairs and error positions.
---

Every request and response is JSON, and C++ has no JSON in its standard library. Production code would
use a well-tested library (nlohmann/json, simdjson, Boost.JSON), but writing a parser once teaches you
exactly what can go wrong when a model, a network or a stream hands you malformed text, and the rest of
this track's exercises use the small library you build here.

## The grammar

JSON (RFC 8259) has six kinds of values:

```
value   = object | array | string | number | "true" | "false" | "null"
object  = "{" [ string ":" value { "," string ":" value } ] "}"
array   = "[" [ value { "," value } ] "]"
number  = [ "-" ] ( "0" | digit1-9 { digit } ) [ "." digit { digit } ] [ ( "e" | "E" ) [ "+" | "-" ] digit { digit } ]
string  = '"' { unescaped-char | escape } '"'
```

Whitespace (space, tab, line feed, carriage return) may appear between tokens. Things that look
reasonable but are **invalid**: trailing commas (`[1,2,]`), single quotes, comments, leading zeros
(`01`), a leading `+`, a bare `.5` or `5.`, `NaN` and `Infinity`, and raw control characters (such as a
literal tab) inside strings.

## A value type with std::variant

A JSON value is exactly one of six alternatives, which is what `std::variant` models:

```cpp
struct Json;
using JsonArray = std::vector<Json>;
using JsonObject = std::vector<std::pair<std::string, Json>>;   // keeps key order

struct Json {
    std::variant<std::nullptr_t, bool, double, std::string, JsonArray, JsonObject> v;
    // constructors for each alternative, plus helpers:
    template <class T> bool is() const { return std::holds_alternative<T>(v); }
    template <class T> const T& as() const { return std::get<T>(v); }
    const Json* find(const std::string& key) const;   // object member lookup, or nullptr
};
```

Two design choices are worth noticing:

- `std::vector<Json>` inside `Json` is legal because `std::vector` may be declared with an incomplete
  element type (since C++17). The variant holds the vector, and the vector holds its elements on the heap.
- Objects are a **vector of pairs**, not a `std::map`. JSON objects are formally unordered, but keeping
  the input order makes output deterministic and readable, and it matters for prompt caching: a request
  serialized with a different key order is a different byte string.

> **Pitfall:** Numbers are stored as `double`, which represents integers exactly only up to 2^53. That's
> fine for token counts and arguments, but never round-trip large numeric ids through a `double`. (API
> ids like `toolu_01A...` are strings, so they're safe.)

## Recursive descent

The parser mirrors the grammar: one function per rule, each consuming characters from a position `i`
and returning a value. `value()` looks at the next character to decide which rule applies (`{` object,
`[` array, `"` string, `-` or a digit number, `t`/`f`/`n` a literal). Objects and arrays call `value()`
for their elements, which is where the recursion comes from.

Three details separate a toy parser from a robust one:

- **Error positions.** Throw an exception carrying the offset where parsing failed. When a model emits
  slightly broken JSON, "unexpected character at 37" is what you log and what you can feed back to it.
- **A depth limit.** Each nesting level is a recursive call. Input like ten million `[` characters would
  overflow the stack, so refuse to nest deeper than some limit.
- **Trailing garbage.** After the top-level value, only whitespace may follow. `{"a":1}}` is an error,
  not "a valid object followed by noise".

## Strings, escapes and Unicode

Inside a string, a backslash starts an escape: `\"`, `\\`, `\/`, `\b`, `\f`, `\n`, `\r`, `\t`, or `\u`
followed by exactly four hex digits giving a UTF-16 code unit. JSON text is UTF-8, so the parser converts
each code point back to UTF-8 bytes:

| Code point | UTF-8 bytes |
| --- | --- |
| U+0000 to U+007F | `0xxxxxxx` |
| U+0080 to U+07FF | `110xxxxx 10xxxxxx` |
| U+0800 to U+FFFF | `1110xxxx 10xxxxxx 10xxxxxx` |
| U+10000 to U+10FFFF | `11110xxx 10xxxxxx 10xxxxxx 10xxxxxx` |

Characters above U+FFFF (most emoji, for example) don't fit in four hex digits. JSON writes them as a
**surrogate pair**: a high surrogate `\uD800`-`\uDBFF` immediately followed by a low surrogate
`\uDC00`-`\uDFFF`, combined as `0x10000 + ((high - 0xD800) << 10) + (low - 0xDC00)`. A high surrogate
without a low one, or a low one on its own, can't be turned into valid UTF-8; strict parsers reject it.

```cpp run
#include <cstdio>
#include <string>

void append_utf8(std::string& out, unsigned cp) {
    if (cp < 0x80) out += char(cp);
    else if (cp < 0x800) { out += char(0xC0 | (cp >> 6)); out += char(0x80 | (cp & 0x3F)); }
    else if (cp < 0x10000) {
        out += char(0xE0 | (cp >> 12)); out += char(0x80 | ((cp >> 6) & 0x3F)); out += char(0x80 | (cp & 0x3F));
    } else {
        out += char(0xF0 | (cp >> 18)); out += char(0x80 | ((cp >> 12) & 0x3F));
        out += char(0x80 | ((cp >> 6) & 0x3F)); out += char(0x80 | (cp & 0x3F));
    }
}

int main() {
    unsigned high = 0xD83D, low = 0xDE00;   // "😀" in JSON
    unsigned cp = 0x10000 + ((high - 0xD800) << 10) + (low - 0xDC00);
    std::string s;
    append_utf8(s, cp);
    std::printf("U+%X ->", cp);
    for (unsigned char b : s) std::printf(" %02X", b);
    std::printf("\n");
}
```

```output
U+1F600 -> F0 9F 98 80
```

## Serializing

Writing JSON back out is the easy direction: quote strings with the escaping rules from the previous
lesson (plus `\n` and `\r`), print `true`/`false`/`null`, and write numbers in a form that reads back to
the same `double`. C++17's `std::to_chars(buf, end, value)` produces exactly that: the **shortest**
string that round-trips, so `2.50` comes out as `2.5`, `100.0` as `100` and `1e21` as `1e+21`. From the
next lesson on, the exercise starters include this whole library (parser, `quote` and a compact
`dump`), so you can focus on what you do with the JSON.

:::quiz
Which of these are valid JSON documents? Select all that apply.

- [x] `[1, 2.5e-3, -0]`
- [ ] `{"a": 1,}`
- [ ] `{'a': 1}`
- [x] `"caf\u00e9"`
- [ ] `[01]`
- [x] `  null  `

Trailing commas, single quotes and leading zeros are all invalid. `-0`, exponents, `\u` escapes and
surrounding whitespace are fine, and any value (not just an object) can be a whole document.
:::

:::quiz
What does the JSON string `"\ud83d"` (a lone high surrogate) decode to in a strict parser?

- [ ] The emoji 😀
- [ ] A question mark
- [x] Nothing: it's an error, because a high surrogate must be followed by a low surrogate
- [ ] The three bytes `ED A0 BD`

A lone surrogate isn't a Unicode character and has no valid UTF-8 encoding. Lenient parsers sometimes
emit those three bytes anyway (or a replacement character), but that's invalid UTF-8.
:::

:::exercise Valid JSON numbers {easy}
**Input:** lines, each a candidate number token (no surrounding whitespace; a line may be empty).
**Output:** `valid` or `invalid` for each line, using exactly the number grammar from the lesson:

```
[ "-" ] ( "0" | digit1-9 { digit } ) [ "." digit { digit } ] [ ( "e" | "E" ) [ "+" | "-" ] digit { digit } ]
```

```cpp starter
#include <iostream>
#include <string>

bool validNumber(const std::string& s) {
    return !s.empty();   // TODO
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) std::cout << (validNumber(line) ? "valid" : "invalid") << '\n';
}
```

```cpp solution
#include <iostream>
#include <string>

bool validNumber(const std::string& s) {
    std::size_t i = 0, n = s.size();
    auto digit = [&] { return i < n && s[i] >= '0' && s[i] <= '9'; };
    if (i < n && s[i] == '-') ++i;
    if (i < n && s[i] == '0') ++i;                 // a lone 0 can't be followed by more digits
    else if (digit()) while (digit()) ++i;
    else return false;                             // no integer part at all
    if (i < n && s[i] == '.') {
        ++i;
        if (!digit()) return false;                // "5." is invalid
        while (digit()) ++i;
    }
    if (i < n && (s[i] == 'e' || s[i] == 'E')) {
        ++i;
        if (i < n && (s[i] == '+' || s[i] == '-')) ++i;
        if (!digit()) return false;                // "1e" and "1e+" are invalid
        while (digit()) ++i;
    }
    return i == n;                                 // nothing may be left over
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) std::cout << (validNumber(line) ? "valid" : "invalid") << '\n';
}
```

```hint
Walk through the string with an index, one grammar part at a time: optional minus, integer part,
optional fraction, optional exponent. At the end, the index must be at the end of the string.
```

```hint
After a leading `0`, the integer part is over. That's what makes `01` invalid: the `1` is "left over".
```

```stdin
0
-12
3.14
1e10
2.5E-3
01
.5
5.
+1
```

```expected
valid
valid
valid
valid
valid
invalid
invalid
invalid
invalid
```

```stdin
-
-0
1e
1E+
0.0e+00
12a

-01.5
```

```expected hidden
invalid
valid
invalid
invalid
valid
invalid
invalid
invalid
```
:::

:::exercise Decode JSON strings {medium}
**Input:** lines, each meant to be one JSON string literal, quotes included.
**Output:** for each line, the decoded string (escapes resolved, `\uXXXX` and surrogate pairs converted to
UTF-8; a decoded `\n` really starts a new output line), or `invalid` if the line is not exactly one valid
JSON string. Invalid means any of: missing opening or closing quote, characters after the closing quote,
an unknown escape, a `\u` without four hex digits, a raw character below `0x20`, a lone low surrogate, or
a high surrogate not immediately followed by a `\u` low surrogate.

```cpp starter
#include <iostream>
#include <optional>
#include <string>

std::optional<std::string> decode(const std::string& s) {
    if (s.size() < 2 || s.front() != '"' || s.back() != '"') return std::nullopt;
    return s.substr(1, s.size() - 2);   // TODO: escapes
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        auto d = decode(line);
        std::cout << (d ? *d : "invalid") << '\n';
    }
}
```

```cpp solution
#include <iostream>
#include <optional>
#include <string>

void appendUtf8(std::string& out, unsigned cp) {
    if (cp < 0x80) out += char(cp);
    else if (cp < 0x800) { out += char(0xC0 | (cp >> 6)); out += char(0x80 | (cp & 0x3F)); }
    else if (cp < 0x10000) {
        out += char(0xE0 | (cp >> 12)); out += char(0x80 | ((cp >> 6) & 0x3F)); out += char(0x80 | (cp & 0x3F));
    } else {
        out += char(0xF0 | (cp >> 18)); out += char(0x80 | ((cp >> 12) & 0x3F));
        out += char(0x80 | ((cp >> 6) & 0x3F)); out += char(0x80 | (cp & 0x3F));
    }
}

// reads 4 hex digits at s[i..i+3]; returns -1 if they aren't all hex
long hex4(const std::string& s, std::size_t i) {
    if (i + 4 > s.size()) return -1;
    long v = 0;
    for (std::size_t k = i; k < i + 4; ++k) {
        char c = s[k];
        int h = c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
        if (h < 0) return -1;
        v = v * 16 + h;
    }
    return v;
}

std::optional<std::string> decode(const std::string& s) {
    if (s.empty() || s[0] != '"') return std::nullopt;
    std::string out;
    std::size_t i = 1;
    while (true) {
        if (i >= s.size()) return std::nullopt;               // no closing quote
        char c = s[i];
        if (c == '"') return i + 1 == s.size() ? std::optional(out) : std::nullopt;
        if (static_cast<unsigned char>(c) < 0x20) return std::nullopt;
        if (c != '\\') { out += c; ++i; continue; }
        if (i + 1 >= s.size()) return std::nullopt;
        char e = s[i + 1];
        i += 2;
        switch (e) {
            case '"': out += '"'; break;
            case '\\': out += '\\'; break;
            case '/': out += '/'; break;
            case 'b': out += '\b'; break;
            case 'f': out += '\f'; break;
            case 'n': out += '\n'; break;
            case 'r': out += '\r'; break;
            case 't': out += '\t'; break;
            case 'u': {
                long cp = hex4(s, i);
                if (cp < 0) return std::nullopt;
                i += 4;
                if (cp >= 0xDC00 && cp <= 0xDFFF) return std::nullopt;   // lone low surrogate
                if (cp >= 0xD800 && cp <= 0xDBFF) {
                    if (i + 1 >= s.size() || s[i] != '\\' || s[i + 1] != 'u') return std::nullopt;
                    long lo = hex4(s, i + 2);
                    if (lo < 0xDC00 || lo > 0xDFFF) return std::nullopt;
                    i += 6;
                    cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                }
                appendUtf8(out, static_cast<unsigned>(cp));
                break;
            }
            default: return std::nullopt;
        }
    }
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        auto d = decode(line);
        std::cout << (d ? *d : "invalid") << '\n';
    }
}
```

```hint
Scan from index 1 to the closing quote. A plain character is copied; a backslash looks at the next
character to decide which escape it is.
```

```hint
For `\u`, read four hex digits into a number. If it's a high surrogate (`0xD800` to `0xDBFF`), the next
six characters must be `\u` plus a low surrogate (`0xDC00` to `0xDFFF`); combine the two before encoding
UTF-8.
```

```hint
The closing quote must be the **last** character of the line: `"a"b` is invalid.
```

```stdin
"hello"
"caf\u00e9 \u2615"
"tab\tand \"quotes\""
"two\nlines"
"\ud83d\ude00 grin"
```

```expected
hello
café ☕
tab	and "quotes"
two
lines
😀 grin
```

```stdin
"no end
"bad \q escape"
"\u12G4"
```

```expected
invalid
invalid
invalid
```

```stdin
"\ud83d"
"\ude00"
"\ud83dx\ude00"
"\ud83d\u0041"
"a"b
""
"\/\\\b"
"\u00"
"\U00e9"
"Ω≈ç"
```

```expected hidden
invalid
invalid
invalid
invalid
invalid

/\
invalid
invalid
Ω≈ç
```
:::

:::exercise Summarize a response {hard}
Write a complete JSON parser and use it to summarize Messages API responses.

**Input:** one JSON document per line.
**Output**, for each line:

- if the line isn't valid JSON: `invalid JSON`
- if it's an object whose `type` is `"error"`: `error: TYPE: MESSAGE` from its `error` object
- otherwise (a message): `stop_reason: R` (`null` printed as `null`), then one line per content block:
  - `text: TEXT` for text blocks (the decoded text, printed as is),
  - `tool_use ID NAME INPUT` for tool calls, where `INPUT` is the `input` object re-serialized as compact
    JSON: no whitespace, keys in their original order, strings escaped (`"`, `\`, `\n`, `\t`, `\r`, other
    control characters as `\u00XX`, everything else unchanged), and numbers in the shortest form that
    reads back to the same `double` (what `std::to_chars` produces: `2.50` → `2.5`, `1e2` → `100`)
  - just the block's `type` for any other block,
  - then `usage: in=I out=O` from `usage.input_tokens` and `usage.output_tokens`.

You may assume every valid message has `stop_reason`, `content` (an array of objects with a `type`) and
`usage`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::cout << "invalid JSON\n";
    }
}
```

```cpp solution
#include <charconv>
#include <iostream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

// ===== JSON library (built in the "Parsing JSON" lesson) =====
struct Json;
using JsonArray = std::vector<Json>;
using JsonObject = std::vector<std::pair<std::string, Json>>;   // keeps key order

struct Json {
    std::variant<std::nullptr_t, bool, double, std::string, JsonArray, JsonObject> v;
    Json() : v(nullptr) {}
    Json(std::nullptr_t) : v(nullptr) {}
    Json(bool b) : v(b) {}
    Json(double d) : v(d) {}
    Json(int i) : v(static_cast<double>(i)) {}
    Json(const char* s) : v(std::string(s)) {}
    Json(std::string s) : v(std::move(s)) {}
    Json(JsonArray a) : v(std::move(a)) {}
    Json(JsonObject o) : v(std::move(o)) {}
    template <class T>
    bool is() const { return std::holds_alternative<T>(v); }
    template <class T>
    const T& as() const { return std::get<T>(v); }
    const Json* find(const std::string& key) const {   // object member, or nullptr
        if (!is<JsonObject>()) return nullptr;
        for (const auto& [k, x] : as<JsonObject>())
            if (k == key) return &x;
        return nullptr;
    }
};

struct JsonError : std::runtime_error {
    std::size_t pos;
    JsonError(const std::string& m, std::size_t p) : std::runtime_error(m), pos(p) {}
};

class JsonParser {
public:
    static Json parse(std::string_view text) {
        JsonParser p{text};
        p.ws();
        Json v = p.value(0);
        p.ws();
        if (p.i != p.s.size()) p.fail("trailing characters");
        return v;
    }

private:
    std::string_view s;
    std::size_t i = 0;
    explicit JsonParser(std::string_view t) : s(t) {}
    [[noreturn]] void fail(const char* m) const { throw JsonError(m, i); }
    char peek() const { return i < s.size() ? s[i] : '\0'; }
    bool digit() const { return peek() >= '0' && peek() <= '9'; }
    void ws() {
        while (peek() == ' ' || peek() == '\t' || peek() == '\n' || peek() == '\r') ++i;
    }
    void expect(char c) {
        if (peek() != c) fail("unexpected character");
        ++i;
    }
    Json value(int depth) {
        if (depth > 200) fail("nesting too deep");
        char c = peek();
        if (c == '{') return object(depth);
        if (c == '[') return array(depth);
        if (c == '"') return Json(string());
        if (c == '-' || digit()) return Json(number());
        for (const char* w : {"true", "false", "null"}) {
            std::string_view word(w);
            if (s.substr(i, word.size()) == word) {
                i += word.size();
                if (word == "null") return Json(nullptr);
                return Json(word == "true");
            }
        }
        fail(i < s.size() ? "unexpected character" : "unexpected end of input");
    }
    Json object(int depth) {
        expect('{');
        JsonObject obj;
        ws();
        if (peek() == '}') return ++i, Json(std::move(obj));
        while (true) {
            ws();
            if (peek() != '"') fail("expected a string key");
            std::string key = string();
            ws();
            expect(':');
            ws();
            obj.emplace_back(std::move(key), value(depth + 1));
            ws();
            if (peek() == ',') { ++i; continue; }
            expect('}');
            return Json(std::move(obj));
        }
    }
    Json array(int depth) {
        expect('[');
        JsonArray arr;
        ws();
        if (peek() == ']') return ++i, Json(std::move(arr));
        while (true) {
            ws();
            arr.push_back(value(depth + 1));
            ws();
            if (peek() == ',') { ++i; continue; }
            expect(']');
            return Json(std::move(arr));
        }
    }
    double number() {
        std::size_t start = i;
        if (peek() == '-') ++i;
        if (peek() == '0') ++i;
        else if (digit()) while (digit()) ++i;
        else fail("invalid number");
        if (peek() == '.') {
            ++i;
            if (!digit()) fail("invalid number");
            while (digit()) ++i;
        }
        if (peek() == 'e' || peek() == 'E') {
            ++i;
            if (peek() == '+' || peek() == '-') ++i;
            if (!digit()) fail("invalid number");
            while (digit()) ++i;
        }
        double d = 0;
        std::from_chars(s.data() + start, s.data() + i, d);
        return d;
    }
    unsigned hex4() {
        unsigned cp = 0;
        for (int k = 0; k < 4; ++k, ++i) {
            char c = peek();
            int h = c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
            if (h < 0) fail("invalid \\u escape");
            cp = cp * 16 + unsigned(h);
        }
        return cp;
    }
    static void utf8(std::string& out, unsigned cp) {
        if (cp < 0x80) out += char(cp);
        else if (cp < 0x800) out += char(0xC0 | (cp >> 6)), out += char(0x80 | (cp & 0x3F));
        else if (cp < 0x10000)
            out += char(0xE0 | (cp >> 12)), out += char(0x80 | ((cp >> 6) & 0x3F)), out += char(0x80 | (cp & 0x3F));
        else
            out += char(0xF0 | (cp >> 18)), out += char(0x80 | ((cp >> 12) & 0x3F)),
                out += char(0x80 | ((cp >> 6) & 0x3F)), out += char(0x80 | (cp & 0x3F));
    }
    std::string string() {
        expect('"');
        std::string out;
        while (true) {
            if (i >= s.size()) fail("unterminated string");
            char c = s[i];
            if (c == '"') return ++i, out;
            if (static_cast<unsigned char>(c) < 0x20) fail("control character in string");
            ++i;
            if (c != '\\') { out += c; continue; }
            char e = peek();
            ++i;
            switch (e) {
                case '"': out += '"'; break;
                case '\\': out += '\\'; break;
                case '/': out += '/'; break;
                case 'b': out += '\b'; break;
                case 'f': out += '\f'; break;
                case 'n': out += '\n'; break;
                case 'r': out += '\r'; break;
                case 't': out += '\t'; break;
                case 'u': {
                    unsigned cp = hex4();
                    if (cp >= 0xDC00 && cp <= 0xDFFF) fail("unpaired surrogate");
                    if (cp >= 0xD800 && cp <= 0xDBFF) {   // a high surrogate needs a low one next
                        if (peek() != '\\' || i + 1 >= s.size() || s[i + 1] != 'u') fail("unpaired surrogate");
                        i += 2;
                        unsigned lo = hex4();
                        if (lo < 0xDC00 || lo > 0xDFFF) fail("unpaired surrogate");
                        cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                    }
                    utf8(out, cp);
                    break;
                }
                default: --i; fail("invalid escape");
            }
        }
    }
};

inline std::string quote(const std::string& s) {
    std::string out = "\"";
    for (char c : s) {
        if (c == '"') out += "\\\"";
        else if (c == '\\') out += "\\\\";
        else if (c == '\n') out += "\\n";
        else if (c == '\t') out += "\\t";
        else if (c == '\r') out += "\\r";
        else if (static_cast<unsigned char>(c) < 0x20) {
            const char* hex = "0123456789abcdef";
            out += "\\u00";
            out += hex[(c >> 4) & 0xF];
            out += hex[c & 0xF];
        } else out += c;
    }
    return out + "\"";
}

inline std::string dump(const Json& j) {   // compact; numbers in shortest round-trip form
    if (j.is<std::nullptr_t>()) return "null";
    if (j.is<bool>()) return j.as<bool>() ? "true" : "false";
    if (j.is<double>()) {
        char buf[64];
        auto r = std::to_chars(buf, buf + sizeof buf, j.as<double>());
        return std::string(buf, r.ptr);
    }
    if (j.is<std::string>()) return quote(j.as<std::string>());
    std::string out;
    if (j.is<JsonArray>()) {
        for (const auto& x : j.as<JsonArray>()) out += (out.empty() ? "" : ",") + dump(x);
        return "[" + out + "]";
    }
    for (const auto& [k, x] : j.as<JsonObject>()) out += (out.empty() ? "" : ",") + quote(k) + ":" + dump(x);
    return "{" + out + "}";
}
// ===== end of JSON library =====

std::string str(const Json* j) { return j && j->is<std::string>() ? j->as<std::string>() : ""; }

long long num(const Json* j) { return j && j->is<double>() ? static_cast<long long>(j->as<double>()) : 0; }

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        Json msg;
        try {
            msg = JsonParser::parse(line);
        } catch (const JsonError&) {
            std::cout << "invalid JSON\n";
            continue;
        }
        if (str(msg.find("type")) == "error") {
            const Json* err = msg.find("error");
            std::cout << "error: " << str(err->find("type")) << ": " << str(err->find("message")) << '\n';
            continue;
        }
        const Json* stop = msg.find("stop_reason");
        std::cout << "stop_reason: " << (stop && stop->is<std::string>() ? stop->as<std::string>() : "null") << '\n';
        for (const Json& block : msg.find("content")->as<JsonArray>()) {
            std::string type = str(block.find("type"));
            if (type == "text") std::cout << "text: " << str(block.find("text")) << '\n';
            else if (type == "tool_use")
                std::cout << "tool_use " << str(block.find("id")) << ' ' << str(block.find("name")) << ' '
                          << dump(*block.find("input")) << '\n';
            else std::cout << type << '\n';
        }
        const Json* usage = msg.find("usage");
        std::cout << "usage: in=" << num(usage->find("input_tokens")) << " out=" << num(usage->find("output_tokens"))
                  << '\n';
    }
}
```

```hint
Structure the parser as a class holding the text and a position, with one member function per grammar
rule (`value`, `object`, `array`, `string`, `number`) that throws on error. The top-level `parse` must
also reject anything but whitespace after the value.
```

```hint
Store objects as `std::vector<std::pair<std::string, Json>>` so re-serializing keeps the original key
order, and write a `find(key)` helper that returns a pointer (or `nullptr`).
```

```hint
For numbers, collect the characters that match the grammar, convert them with `std::from_chars`, and
print them back with `std::to_chars` (no precision argument), which gives the shortest round-trip form.
```

```stdin
{"id":"msg_01","type":"message","role":"assistant","model":"claude-opus-5-5","content":[{"type":"text","text":"Paris."}],"stop_reason":"end_turn","stop_sequence":null,"usage":{"input_tokens":21,"output_tokens":4}}
{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"},"request_id":"req_1"}
```

```expected
stop_reason: end_turn
text: Paris.
usage: in=21 out=4
error: overloaded_error: Overloaded
```

```stdin
{"type":"message","content":[{"type":"text","text":"Let me check."},{"type":"tool_use","id":"toolu_01","name":"get_weather","input":{"city":"Paris","unit":"celsius","days":2.50}}],"stop_reason":"tool_use","usage":{"input_tokens":310,"output_tokens":60}}
{"type":"message","content":[],"stop_reason":"end_turn",
```

```expected
stop_reason: tool_use
text: Let me check.
tool_use toolu_01 get_weather {"city":"Paris","unit":"celsius","days":2.5}
usage: in=310 out=60
invalid JSON
```

```stdin
  { "type" : "message" , "content" : [ { "type" : "thinking" , "thinking" : "" , "signature" : "abc" } , { "type" : "text" , "text" : "caf\u00e9 \ud83d\ude00\ttab" } ] , "stop_reason" : "max_tokens" , "usage" : { "input_tokens" : 5 , "output_tokens" : 1e2 } }
{"type":"message","content":[{"type":"tool_use","id":"t2","name":"write","input":{"path":"a\\b.txt","text":"line1\nline2 \"q\"","n":[1,-0.5,1e21,true,null,{}],"empty":""}}],"stop_reason":null,"usage":{"input_tokens":0,"output_tokens":0}}
```

```expected hidden
stop_reason: max_tokens
thinking
text: café 😀	tab
usage: in=5 out=100
stop_reason: null
tool_use t2 write {"path":"a\\b.txt","text":"line1\nline2 \"q\"","n":[1,-0.5,1e+21,true,null,{}],"empty":""}
usage: in=0 out=0
```

```stdin
{"a":1}}
[1,2,]
{"type":"message","content":[{"type":"text","text":"bad \x escape"}],"stop_reason":"end_turn","usage":{"input_tokens":1,"output_tokens":1}}
{"type":"message","content":[{"type":"text","text":"lone \udc00"}],"stop_reason":"end_turn","usage":{"input_tokens":1,"output_tokens":1}}

{"type":"message","content":[{"type":"server_tool_use","id":"s1","name":"web_search","input":{}},{"type":"tool_use","id":"t9","name":"noop","input":{}}],"stop_reason":"tool_use","usage":{"input_tokens":7,"output_tokens":8}}
```

```expected hidden
invalid JSON
invalid JSON
invalid JSON
invalid JSON
invalid JSON
stop_reason: tool_use
server_tool_use
tool_use t9 noop {}
usage: in=7 out=8
```
:::
