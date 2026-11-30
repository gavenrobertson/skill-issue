---
title: Tools and JSON Schema
summary: How tools are defined with a name, a description and a JSON Schema, how tool_choice and strict mode work on current models, how to design a good tool surface, and why your code must validate every tool input itself.
---

A **tool** is a function your code offers the model. You describe it in the request; the model decides
when to call it and with which arguments; your code runs it and reports the result. The model never
executes anything itself: it only *asks*.

## Defining a tool

Each tool has a **name**, a **description** and an **input schema** written in JSON Schema:

```json
{
  "name": "get_weather",
  "description": "Get the current weather for a city. Call this whenever the user asks about current weather or temperature.",
  "input_schema": {
    "type": "object",
    "properties": {
      "location": {"type": "string", "description": "City and country, e.g. Paris, France"},
      "unit": {"type": "string", "enum": ["celsius", "fahrenheit"], "description": "Temperature unit"}
    },
    "required": ["location"]
  }
}
```

The tools go in the request's `tools` array. The model reads the names, descriptions and schemas (they
count as input tokens) and uses them to decide what to call:

- **Names** should be specific identifiers: `get_current_weather` beats `weather`.
- **Descriptions** are the most important part. Say what the tool does, what it returns, and
  prescriptively **when** to call it. Describe every property, too.
- **`enum`** pins parameters with a fixed set of values; **`required`** lists only what's truly needed.

## The JSON Schema you need

| Keyword | Meaning |
| --- | --- |
| `type` | `"object"`, `"array"`, `"string"`, `"number"`, `"integer"`, `"boolean"` or `"null"` |
| `properties` | for objects: a schema per property name |
| `required` | for objects: names that must be present |
| `additionalProperties` | for objects: `false` forbids properties not listed in `properties` |
| `items` | for arrays: the schema every element must match |
| `enum` | the value must equal one of the listed values |
| `description` | documentation for the model; no effect on validation |

`"integer"` accepts numbers without a fractional part (`3` and `3.0`); `"number"` accepts any number.

## tool_choice

The optional `tool_choice` field controls whether the model uses tools:

| Value | Behavior |
| --- | --- |
| `{"type": "auto"}` | the model decides (the default) |
| `{"type": "none"}` | no tool calls |
| `{"type": "any"}` | must call at least one tool |
| `{"type": "tool", "name": "..."}` | must call that tool |

Any of them can add `"disable_parallel_tool_use": true` to allow at most one call per response.

> **Warning:** The newest models, including Claude Opus 5.5 and Claude Sonnet 5.5, **reject forced tool
> use**: `any` and `tool` return a 400 error there. Use `auto`, say in the prompt that the tool should be
> used, and check whether a call was actually made (retry if not). If you only forced a call to extract
> JSON, use structured outputs instead (next lesson).

## strict mode

Even a good model occasionally produces arguments that don't match the schema: a missing field, a string
where a number belongs. Adding `"strict": true` to a tool definition turns on **structured outputs** for
its input: the model's arguments are then guaranteed to match the schema. Strict schemas support a
subset of JSON Schema: every object needs `"additionalProperties": false`, and some constraints
(numeric ranges such as `minimum`, string lengths, recursive schemas) aren't supported. Check the
[structured outputs docs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs) for
the current list.

## Validate anyway

Even with strict mode, your code must validate tool inputs before acting on them:

- Strict mode guarantees **shape**, not **safety**. A schema-valid `path` can still be `../../etc/passwd`,
  and a schema-valid `amount` can still be absurd. Tool inputs are untrusted model output, and a model
  can be manipulated by text it read (prompt injection).
- Not every tool or model uses strict mode, and inputs can arrive truncated or malformed when streaming.

When validation fails, **don't run the tool**. Return a `tool_result` with `"is_error": true` and a
precise message (`missing required property location`). The model reads it and almost always retries
correctly, which makes good error messages part of your tool's interface.

## Designing a tool surface

A few principles from building production agents:

- **Fewer, sharper tools.** A model choosing among 40 overlapping tools makes more mistakes than one
  choosing among 8 clearly bounded ones. Merge near-duplicates; make boundaries explicit in descriptions.
- **Return high-signal results.** Tool output fills the context window. Return what the model needs
  (ids, a summary, the relevant rows), not a 50 KB raw dump.
- **Dedicated tools vs a shell.** A generic `bash` tool gives the model enormous reach, but your harness
  only sees an opaque command string. Promoting an action to its own tool (`send_email`, `delete_file`)
  gives typed arguments you can gate behind approval, audit, render nicely, or mark safe to run in
  parallel.

:::quiz
You need the model to always call `extract_invoice` and you're on `claude-opus-5-5`. What should you do?

- [ ] Send `"tool_choice": {"type": "tool", "name": "extract_invoice"}`
- [ ] Send `"tool_choice": {"type": "any"}`
- [x] Use `tool_choice` auto, ask for the tool in the prompt, and check that the response contains the call
- [ ] Remove all other tools so the model has no choice

Forced tool use returns a 400 on the newest models. `auto` plus a clear instruction (and a check with a
retry) works, `strict: true` keeps the arguments schema-valid, and structured outputs are the better
fit when the goal is just JSON extraction.
:::

:::quiz
A tool has `"strict": true`. Which of these must your code still check before running it? Select all
that apply.

- [ ] That `required` properties are present
- [x] That a file path stays inside the allowed directory
- [x] That a transfer amount is within the user's approved limit
- [ ] That a property declared as `"integer"` holds a number

Strict mode guarantees the input matches the schema (required properties, types). It knows nothing about
your security boundary or business rules, which only your code can enforce.
:::

:::exercise Missing required arguments {easy}
The starter includes the JSON library from the previous lesson (`JsonParser::parse`, `Json::find`,
`is<T>()`, `as<T>()`, `dump`, `quote`).

**Input:** the first line is a tool's `input_schema` (a JSON object with a `required` array of names).
Every following line is a tool input.
**Output:** for each input line:

- `invalid JSON` if it doesn't parse,
- `input must be an object` if it isn't a JSON object,
- `missing: NAME, NAME` listing the required names it lacks (in the order of `required`),
- `ok` otherwise.

```cpp starter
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

int main() {
    std::string line;
    std::getline(std::cin, line);
    Json schema = JsonParser::parse(line);
    while (std::getline(std::cin, line)) {
        std::cout << "ok\n";   // TODO: check the required properties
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

int main() {
    std::string line;
    std::getline(std::cin, line);
    Json schema = JsonParser::parse(line);
    const Json* required = schema.find("required");
    while (std::getline(std::cin, line)) {
        Json input;
        try {
            input = JsonParser::parse(line);
        } catch (const JsonError&) {
            std::cout << "invalid JSON\n";
            continue;
        }
        if (!input.is<JsonObject>()) {
            std::cout << "input must be an object\n";
            continue;
        }
        std::string missing;
        if (required && required->is<JsonArray>())
            for (const Json& name : required->as<JsonArray>())
                if (!input.find(name.as<std::string>())) missing += (missing.empty() ? "" : ", ") + name.as<std::string>();
        std::cout << (missing.empty() ? "ok" : "missing: " + missing) << '\n';
    }
}
```

```hint
`schema.find("required")` gives the array; for each name in it, `input.find(name)` is `nullptr` when the
property is missing.
```

```hint
A property that is present with the value `null` is **not** missing: `find` returns a pointer to the
`null` value.
```

```stdin
{"type":"object","properties":{"location":{"type":"string"},"unit":{"type":"string"}},"required":["location"]}
{"location":"Paris"}
{"unit":"celsius"}
{"location":"Oslo","unit":"celsius","extra":1}
```

```expected
ok
missing: location
ok
```

```stdin
{"type":"object","required":["a","b","c"]}
{}
{"b":null}
[1,2]
{"a":1,"b":2,
```

```expected
missing: a, b, c
missing: a, c
input must be an object
invalid JSON
```

```stdin
{"type":"object","properties":{}}
{}
"text"
{"anything":true}
```

```expected hidden
ok
input must be an object
ok
```
:::

:::exercise Check argument types {medium}
Validate a tool input against the `properties` of its schema, at the top level only.

**Input:** the first line is the schema; each following line is an input **object** (you may assume it
parses and is an object).
**Output:** for each input, every problem on its own line, in this order, or `ok` if there are none:

1. for each name in `required` (schema order) that is missing: `NAME: required`
2. for each input property (input order) that has a schema in `properties`:
   - `NAME: expected TYPE` if it doesn't match the property's `type` (`string`, `number`, `integer`,
     `boolean`, `object`, `array` or `null`; an integer is a number equal to its `std::floor`),
   - otherwise `NAME: not one of ENUM` if the property has an `enum` and the value equals none of its
     entries, where `ENUM` is the `enum` array re-serialized with `dump` (compact JSON).

Input properties without a schema are ignored here. Two values are equal when their compact JSON
(`dump`) is equal. After each input's lines, print a line `--`.

```cpp starter
#include <charconv>
#include <cmath>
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

int main() {
    std::string line;
    std::getline(std::cin, line);
    Json schema = JsonParser::parse(line);
    while (std::getline(std::cin, line)) {
        Json input = JsonParser::parse(line);
        std::cout << "ok\n--\n";
    }
}
```

```cpp solution
#include <charconv>
#include <cmath>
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

bool hasType(const Json& v, const std::string& type) {
    if (type == "string") return v.is<std::string>();
    if (type == "number") return v.is<double>();
    if (type == "integer") return v.is<double>() && std::floor(v.as<double>()) == v.as<double>();
    if (type == "boolean") return v.is<bool>();
    if (type == "object") return v.is<JsonObject>();
    if (type == "array") return v.is<JsonArray>();
    if (type == "null") return v.is<std::nullptr_t>();
    return false;
}

int main() {
    std::string line;
    std::getline(std::cin, line);
    Json schema = JsonParser::parse(line);
    const Json* props = schema.find("properties");
    const Json* required = schema.find("required");
    while (std::getline(std::cin, line)) {
        Json input = JsonParser::parse(line);
        std::vector<std::string> problems;
        if (required)
            for (const Json& name : required->as<JsonArray>())
                if (!input.find(name.as<std::string>())) problems.push_back(name.as<std::string>() + ": required");
        for (const auto& [name, value] : input.as<JsonObject>()) {
            const Json* prop = props ? props->find(name) : nullptr;
            if (!prop) continue;
            if (const Json* type = prop->find("type"); type && !hasType(value, type->as<std::string>())) {
                problems.push_back(name + ": expected " + type->as<std::string>());
                continue;
            }
            if (const Json* en = prop->find("enum")) {
                bool found = false;
                for (const Json& option : en->as<JsonArray>()) found = found || dump(option) == dump(value);
                if (!found) problems.push_back(name + ": not one of " + dump(*en));
            }
        }
        if (problems.empty()) std::cout << "ok\n";
        for (const auto& p : problems) std::cout << p << '\n';
        std::cout << "--\n";
    }
}
```

```hint
Write `bool hasType(const Json& v, const std::string& type)` with one branch per type name. For
`integer`, check `std::floor(x) == x`.
```

```hint
Comparing `dump(a) == dump(b)` is a simple way to test JSON equality here, because both come from the
same serializer.
```

```stdin
{"type":"object","properties":{"location":{"type":"string"},"unit":{"type":"string","enum":["celsius","fahrenheit"]},"days":{"type":"integer"}},"required":["location"]}
{"location":"Paris","unit":"celsius","days":3}
{"unit":"kelvin","days":2.5}
{"location":42,"days":"3"}
```

```expected
ok
--
location: required
unit: not one of ["celsius","fahrenheit"]
days: expected integer
--
location: expected string
days: expected integer
--
```

```stdin
{"type":"object","properties":{"flag":{"type":"boolean"},"tags":{"type":"array"},"meta":{"type":"object"},"note":{"type":"null"},"n":{"type":"number"}}}
{"flag":true,"tags":[],"meta":{},"note":null,"n":-1.5}
{"flag":"true","tags":{},"meta":[],"note":0,"n":"1"}
```

```expected
ok
--
flag: expected boolean
tags: expected array
meta: expected object
note: expected null
n: expected number
--
```

```stdin
{"type":"object","properties":{"level":{"enum":[1,2,3]},"mode":{"type":"string","enum":["a"]},"k":{"type":"integer"}},"required":["mode","level"]}
{"level":2.0,"mode":"a","k":4.0,"extra":"ignored"}
{"level":4}
{"level":"1","mode":"b","k":1e2}
{}
```

```expected hidden
ok
--
mode: required
level: not one of [1,2,3]
--
level: not one of [1,2,3]
mode: not one of ["a"]
--
mode: required
level: required
--
```
:::

:::exercise Validate tool calls {hard}
Before running any tool call, a harness checks it against the tool definitions and turns every problem
into the text of an `is_error` tool result.

**Input:** the first line is the request's `tools` array (JSON). Every following line is one `tool_use`
block: an object with `id`, `name` and `input`.
**Output:** one line per block: `ID: ok`, or `ID: error: ` followed by **all** problems joined with `; `:

- `unknown tool NAME` (and nothing else is checked)
- `input must be an object` (and nothing else is checked)
- then, against the tool's `input_schema`, in this order:
  1. `missing required property NAME` for each name in `required` that is missing (schema order)
  2. for each input property, in input order:
     - if it isn't in `properties`: `unexpected property NAME` when the schema has
       `"additionalProperties": false`, otherwise nothing,
     - else `property NAME must be TYPE` if the `type` doesn't match,
     - else `property NAME must be one of: V1, V2` if there is an `enum` and the value isn't in it (each
       `V` is the entry's compact JSON).

Types and equality work as in the previous exercise. Checks are top-level only: nested objects and
arrays only need the right `type`.

```cpp starter
#include <charconv>
#include <cmath>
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

int main() {
    std::string line;
    std::getline(std::cin, line);
    Json tools = JsonParser::parse(line);
    while (std::getline(std::cin, line)) {
        Json call = JsonParser::parse(line);
    }
}
```

```cpp solution
#include <charconv>
#include <cmath>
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

bool hasType(const Json& v, const std::string& type) {
    if (type == "string") return v.is<std::string>();
    if (type == "number") return v.is<double>();
    if (type == "integer") return v.is<double>() && std::floor(v.as<double>()) == v.as<double>();
    if (type == "boolean") return v.is<bool>();
    if (type == "object") return v.is<JsonObject>();
    if (type == "array") return v.is<JsonArray>();
    if (type == "null") return v.is<std::nullptr_t>();
    return false;
}

std::vector<std::string> validate(const Json& schema, const Json& input) {
    if (!input.is<JsonObject>()) return {"input must be an object"};
    std::vector<std::string> problems;
    const Json* props = schema.find("properties");
    if (const Json* req = schema.find("required"))
        for (const Json& name : req->as<JsonArray>())
            if (!input.find(name.as<std::string>()))
                problems.push_back("missing required property " + name.as<std::string>());
    const Json* extra = schema.find("additionalProperties");
    bool closed = extra && extra->is<bool>() && !extra->as<bool>();
    for (const auto& [name, value] : input.as<JsonObject>()) {
        const Json* prop = props ? props->find(name) : nullptr;
        if (!prop) {
            if (closed) problems.push_back("unexpected property " + name);
            continue;
        }
        if (const Json* type = prop->find("type"); type && !hasType(value, type->as<std::string>())) {
            problems.push_back("property " + name + " must be " + type->as<std::string>());
            continue;
        }
        if (const Json* en = prop->find("enum")) {
            bool found = false;
            std::string options;
            for (const Json& o : en->as<JsonArray>()) {
                found = found || dump(o) == dump(value);
                options += (options.empty() ? "" : ", ") + dump(o);
            }
            if (!found) problems.push_back("property " + name + " must be one of: " + options);
        }
    }
    return problems;
}

int main() {
    std::string line;
    std::getline(std::cin, line);
    Json tools = JsonParser::parse(line);
    while (std::getline(std::cin, line)) {
        Json call = JsonParser::parse(line);
        std::string id = call.find("id")->as<std::string>();
        std::string name = call.find("name")->as<std::string>();
        const Json* schema = nullptr;
        for (const Json& t : tools.as<JsonArray>())
            if (t.find("name")->as<std::string>() == name) schema = t.find("input_schema");
        std::vector<std::string> problems;
        if (!schema) problems.push_back("unknown tool " + name);
        else problems = validate(*schema, *call.find("input"));
        if (problems.empty()) {
            std::cout << id << ": ok\n";
            continue;
        }
        std::cout << id << ": error: ";
        for (std::size_t i = 0; i < problems.size(); ++i) std::cout << (i ? "; " : "") << problems[i];
        std::cout << '\n';
    }
}
```

```hint
Write `std::vector<std::string> validate(const Json& schema, const Json& input)` returning every problem;
the caller joins them. Returning early for a non-object input keeps the rest simple.
```

```hint
`additionalProperties` is "closed" only when it is present **and** the boolean `false`. Missing means
extra properties are allowed.
```

```stdin
[{"name":"get_weather","description":"Weather now","input_schema":{"type":"object","properties":{"location":{"type":"string"},"unit":{"type":"string","enum":["celsius","fahrenheit"]}},"required":["location"],"additionalProperties":false}}]
{"type":"tool_use","id":"toolu_1","name":"get_weather","input":{"location":"Paris","unit":"celsius"}}
{"type":"tool_use","id":"toolu_2","name":"get_weather","input":{"unit":"kelvin","country":"FR"}}
{"type":"tool_use","id":"toolu_3","name":"get_forecast","input":{}}
```

```expected
toolu_1: ok
toolu_2: error: missing required property location; property unit must be one of: "celsius", "fahrenheit"; unexpected property country
toolu_3: error: unknown tool get_forecast
```

```stdin
[{"name":"add","input_schema":{"type":"object","properties":{"a":{"type":"integer"},"b":{"type":"integer"}},"required":["a","b"]}}]
{"id":"t1","name":"add","input":{"a":1,"b":2,"c":3}}
{"id":"t2","name":"add","input":{"a":1.5,"b":"2"}}
{"id":"t3","name":"add","input":[1,2]}
```

```expected
t1: ok
t2: error: property a must be integer; property b must be integer
t3: error: input must be an object
```

```stdin
[{"name":"a","input_schema":{"type":"object","properties":{"x":{"type":"object"},"y":{"type":"array"},"z":{"enum":[null,true,"s",1.5]}},"required":["x","y"],"additionalProperties":false}},{"name":"b","input_schema":{"type":"object","properties":{},"additionalProperties":true}}]
{"id":"c1","name":"a","input":{"x":{"deep":[1]},"y":[],"z":null}}
{"id":"c2","name":"a","input":{"z":false,"w":1,"x":[]}}
{"id":"c3","name":"b","input":{"anything":"goes"}}
{"id":"c4","name":"b","input":null}
{"id":"c5","name":"A","input":{}}
{"id":"c6","name":"a","input":{"x":{},"y":[],"z":1.50}}
```

```expected hidden
c1: ok
c2: error: missing required property y; property z must be one of: null, true, "s", 1.5; unexpected property w; property x must be object
c3: ok
c4: error: input must be an object
c5: error: unknown tool A
c6: ok
```
:::
