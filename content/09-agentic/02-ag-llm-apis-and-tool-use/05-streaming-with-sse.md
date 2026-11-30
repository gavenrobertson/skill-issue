---
title: Streaming with Server-Sent Events
summary: How a streamed response arrives as server-sent events, the exact event sequence of Claude's Messages API, and how to rebuild text, tool inputs and the stop reason from deltas, including partial JSON.
---

With `"stream": true`, the API sends the response **while it is being generated**, as a stream of
**server-sent events** (SSE) over the same HTTP connection. Users see text appear immediately instead of
waiting for the whole answer, and long generations don't leave a connection idle for minutes. The price:
your code receives fragments and must reassemble the message itself.

## The SSE wire format

SSE is a simple text protocol (part of the HTML standard). The body is a sequence of lines:

```
event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello"}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":" world"}}

```

The rules that matter:

- A line `field: value` sets a field of the event being built. The fields are `event` (the event type),
  `data` (the payload), and `id` and `retry` (which you can ignore here). **One** space after the colon
  is removed if present.
- Several `data` lines in one event are joined with `\n`.
- A line starting with `:` is a comment (servers use them as keep-alives). Ignore it.
- A **blank line** ends the event and dispatches it. An event without any `data` is dropped. If the
  stream ends without a final blank line, the unfinished event is discarded.
- An event without an `event` field has the type `message`.

## Claude's event sequence

A streamed message always follows this shape:

```
message_start            the message object with empty content, and initial usage
  content_block_start    index 0: the block's type and initial fields
  content_block_delta    index 0: a piece of the block (repeated)
  content_block_stop     index 0
  content_block_start    index 1 ...
  ...
message_delta            top-level changes: stop_reason, stop_sequence, final output_tokens
message_stop
```

`ping` events can appear anywhere and carry nothing. An `error` event (for example an
`overloaded_error`) can arrive mid-stream even though the HTTP status was 200; treat it like a failed
request.

Each delta has its own type, matching the block it belongs to:

| Delta type | Belongs to | Field to append |
| --- | --- | --- |
| `text_delta` | `text` block | `text` |
| `input_json_delta` | `tool_use` block | `partial_json` |
| `thinking_delta` | `thinking` block | `thinking` |
| `signature_delta` | `thinking` block | `signature` |

Here is a complete small tool-call stream:

```
event: message_start
data: {"type":"message_start","message":{"id":"msg_01","type":"message","role":"assistant","content":[],"model":"claude-opus-5-5","stop_reason":null,"usage":{"input_tokens":472,"output_tokens":2}}}

event: content_block_start
data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_01","name":"get_weather","input":{}}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"location\": \"Par"}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"is\"}"}}

event: content_block_stop
data: {"type":"content_block_stop","index":0}

event: message_delta
data: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":89}}

event: message_stop
data: {"type":"message_stop"}
```

## Partial JSON

Tool input streams as **fragments of a JSON text**: `{"location": "Par` is not valid JSON on its own.
Concatenate the `partial_json` strings per block and parse once, at `content_block_stop`. (A block whose
input never received a delta has input `{}`.)

Parsing at the end can still fail. With **eager input streaming** (`"eager_input_streaming": true` on a
tool, useful when inputs are large, like a whole file), the API stops buffering and validating each
parameter before streaming it, so the fragments arrive sooner but can add up to invalid JSON, or be cut
off at `max_tokens`. So: parse strictly, validate against the schema, and never run a tool whose input
failed either check. If you still have its `tool_use` id, answer it with an `is_error` result containing
the raw text, so the model can try again:

```json
{"type": "tool_result", "tool_use_id": "toolu_01", "is_error": true,
 "content": "{\"INVALID_JSON\": \"{\\\"location\\\": \\\"Par\"}"}
```

Build that error content with your JSON serializer, not by string concatenation, so quotes in the bad
input are escaped.

## Streaming in the SDKs

The official SDKs parse SSE for you and offer helpers that accumulate the final message, for example in
Python:

```python
with client.messages.stream(model="claude-opus-5-5", max_tokens=64000, messages=messages) as stream:
    for text in stream.text_stream:
        print(text, end="", flush=True)
    message = stream.get_final_message()
```

You'll write the equivalent by hand in C++: it's the only way to see exactly what the helpers do.

:::quiz
An SSE event consists of the lines `data: first` and `data: second`, then a blank line. What is the
event's data, and its type?

- [ ] `firstsecond`, type `data`
- [x] `first` and `second` joined by a newline, type `message`
- [ ] Only `second`, type `message`
- [ ] Two separate events of type `data`

Multiple `data` lines are joined with `\n` into one payload, and an event with no `event` field gets the
default type `message`.
:::

:::quiz
When can you parse a `tool_use` block's input during streaming?

- [ ] After every `input_json_delta`
- [ ] At `message_start`
- [x] After its `content_block_stop`, once all `partial_json` fragments are concatenated
- [ ] Only after `message_stop`, because inputs arrive out of order

Each fragment is a piece of one JSON text. It's only complete (and even then only *probably* valid) when
the block stops.
:::

:::exercise Frame an SSE stream {easy}
Implement the SSE framing rules from the lesson.

**Input:** the raw lines of an SSE stream.
**Output:** one line per dispatched event, `TYPE: DATA`, where `TYPE` is the `event` field (or `message`)
and `DATA` is the joined data, with every newline in it written as the two characters `\n`.

Rules: a line `name: value` or `name:value` sets a field (one leading space of the value is dropped);
`id` and `retry` and unknown fields are ignored; lines starting with `:` are comments; a line without a
colon is a field with an empty value; a blank line dispatches the event if it has data (and always
resets the event); an unfinished event at the end of the input is discarded.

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
#include <iostream>
#include <string>

int main() {
    std::string type, data, line;
    bool hasData = false;
    while (std::getline(std::cin, line)) {
        if (line.empty()) {                       // dispatch
            if (hasData) {
                std::string shown;
                for (char c : data) shown += c == '\n' ? std::string("\\n") : std::string(1, c);
                std::cout << (type.empty() ? "message" : type) << ": " << shown << '\n';
            }
            type.clear();
            data.clear();
            hasData = false;
            continue;
        }
        if (line[0] == ':') continue;             // comment
        auto colon = line.find(':');
        std::string field = line.substr(0, colon);
        std::string value = colon == std::string::npos ? "" : line.substr(colon + 1);
        if (!value.empty() && value[0] == ' ') value.erase(0, 1);
        if (field == "event") type = value;
        else if (field == "data") {
            if (hasData) data += '\n';
            data += value;
            hasData = true;
        }
    }
    // an unfinished event at the end of the input is discarded
}
```

```hint
Keep the event being built in two strings (`type` and `data`) plus a flag saying whether any `data` line
was seen. A blank line prints and resets them.
```

```hint
Remove only **one** leading space: `data:  x` (two spaces) has the value ` x`.
```

```stdin
event: ping
data: {"type": "ping"}

: keep-alive comment
data: first
data: second

event: message_stop
data: {"type":"message_stop"}

: the server closed the stream
```

```expected
ping: {"type": "ping"}
message: first\nsecond
message_stop: {"type":"message_stop"}
```

```stdin
event:content_block_stop
data:{"index":0}
id: 7
retry: 1000

event: no_data

data:  two spaces
data

event: unfinished
data: never dispatched
```

```expected hidden
content_block_stop: {"index":0}
message:  two spaces\n
```
:::

:::exercise Reassemble streamed text {medium}
Rebuild the text of a streamed response. Each event in the input has an `event:` line and a single
`data:` line with a JSON payload, followed by a blank line.

Collect the `text_delta` pieces per block `index`. From `message_delta`, take `delta.stop_reason` and
`usage.output_tokens`. Ignore every other event type, except `error`: when one arrives, print
`stream error: TYPE` (the payload's `error.type`) and stop reading.

**Output** (when there was no error): one line per text block, in increasing index order, `[INDEX] TEXT`,
then `stop_reason: R` and `output_tokens: N`. Text blocks are those started with a `content_block_start`
whose `content_block.type` is `text`; print them even if they received no deltas.

```cpp starter
#include <charconv>
#include <iostream>
#include <map>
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
    while (std::getline(std::cin, line)) {
        if (line.rfind("data: ", 0) == 0) {
            Json event = JsonParser::parse(line.substr(6));
        }
    }
}
```

```cpp solution
#include <charconv>
#include <iostream>
#include <map>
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
    std::map<long long, std::string> texts;   // block index -> text so far
    std::string stopReason = "null";
    long long outputTokens = 0;
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.rfind("data:", 0) != 0) continue;
        std::string payload = line.substr(5);
        if (!payload.empty() && payload[0] == ' ') payload.erase(0, 1);
        Json event = JsonParser::parse(payload);
        std::string type = event.find("type")->as<std::string>();
        if (type == "error") {
            std::cout << "stream error: " << event.find("error")->find("type")->as<std::string>() << '\n';
            return 0;
        }
        if (type == "content_block_start") {
            if (event.find("content_block")->find("type")->as<std::string>() == "text")
                texts[static_cast<long long>(event.find("index")->as<double>())];
        } else if (type == "content_block_delta") {
            const Json* delta = event.find("delta");
            if (delta->find("type")->as<std::string>() == "text_delta")
                texts[static_cast<long long>(event.find("index")->as<double>())] += delta->find("text")->as<std::string>();
        } else if (type == "message_delta") {
            const Json* sr = event.find("delta")->find("stop_reason");
            if (sr && sr->is<std::string>()) stopReason = sr->as<std::string>();
            if (const Json* usage = event.find("usage"))
                if (const Json* out = usage->find("output_tokens")) outputTokens = static_cast<long long>(out->as<double>());
        }
    }
    for (const auto& [index, text] : texts) std::cout << '[' << index << "] " << text << '\n';
    std::cout << "stop_reason: " << stopReason << "\noutput_tokens: " << outputTokens << '\n';
}
```

```hint
A `std::map<long long, std::string>` from block index to accumulated text gives you increasing index order
for free. `texts[i];` alone creates an empty entry for a block that never gets a delta.
```

```hint
The deltas are JSON strings, so escapes like `\n` or `\u00e9` inside them must be decoded by the parser,
not copied as raw characters.
```

```stdin
event: message_start
data: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","content":[],"stop_reason":null,"usage":{"input_tokens":10,"output_tokens":1}}}

event: content_block_start
data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}

event: ping
data: {"type": "ping"}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello"}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":", caf\u00e9!"}}

event: content_block_stop
data: {"type":"content_block_stop","index":0}

event: message_delta
data: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":6}}

event: message_stop
data: {"type":"message_stop"}

```

```expected
[0] Hello, café!
stop_reason: end_turn
output_tokens: 6
```

```stdin
event: message_start
data: {"type":"message_start","message":{"content":[],"usage":{"input_tokens":3,"output_tokens":1}}}

event: content_block_start
data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Partial"}}

event: error
data: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}

```

```expected
stream error: overloaded_error
```

```stdin
event: message_start
data: {"type":"message_start","message":{"content":[],"usage":{"input_tokens":3,"output_tokens":1}}}

event: content_block_start
data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"hmm"}}

event: content_block_stop
data: {"type":"content_block_stop","index":0}

event: content_block_start
data: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"line one\nline \"two\""}}

event: content_block_stop
data: {"type":"content_block_stop","index":1}

event: content_block_start
data: {"type":"content_block_start","index":2,"content_block":{"type":"text","text":""}}

event: content_block_stop
data: {"type":"content_block_stop","index":2}

event: message_delta
data: {"type":"message_delta","delta":{"stop_reason":"max_tokens","stop_sequence":null},"usage":{"output_tokens":4096}}

event: message_stop
data: {"type":"message_stop"}

```

```expected hidden
[1] line one
line "two"
[2]
stop_reason: max_tokens
output_tokens: 4096
```
:::

:::exercise Accumulate tool input {medium}
Rebuild the `tool_use` blocks of a streamed response (same input format as the previous exercise).

- `content_block_start` with a `tool_use` block gives its `id` and `name`.
- `input_json_delta` events append their `partial_json` to that block's buffer.
- At the block's `content_block_stop`, parse the buffer (an empty buffer means `{}`) and print
  `tool_use ID NAME INPUT` with the input as compact JSON (`dump`), or `tool_use ID NAME invalid input`
  if it doesn't parse.

Other blocks are ignored. At `message_delta`, if the stop reason is `max_tokens`, print
`truncated: do not run these tools`, otherwise `stop_reason: R`.

```cpp starter
#include <charconv>
#include <iostream>
#include <map>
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
    while (std::getline(std::cin, line)) {
        if (line.rfind("data: ", 0) == 0) {
            Json event = JsonParser::parse(line.substr(6));
        }
    }
}
```

```cpp solution
#include <charconv>
#include <iostream>
#include <map>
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

struct ToolBlock {
    std::string id, name, buffer;
};

int main() {
    std::map<long long, ToolBlock> tools;   // index -> tool block being streamed
    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.rfind("data:", 0) != 0) continue;
        std::string payload = line.substr(5);
        if (!payload.empty() && payload[0] == ' ') payload.erase(0, 1);
        Json event = JsonParser::parse(payload);
        std::string type = event.find("type")->as<std::string>();
        const Json* idx = event.find("index");
        long long index = idx ? static_cast<long long>(idx->as<double>()) : -1;
        if (type == "content_block_start") {
            const Json* block = event.find("content_block");
            if (block->find("type")->as<std::string>() == "tool_use")
                tools[index] = {block->find("id")->as<std::string>(), block->find("name")->as<std::string>(), ""};
        } else if (type == "content_block_delta") {
            const Json* delta = event.find("delta");
            auto it = tools.find(index);
            if (it != tools.end() && delta->find("type")->as<std::string>() == "input_json_delta")
                it->second.buffer += delta->find("partial_json")->as<std::string>();
        } else if (type == "content_block_stop") {
            auto it = tools.find(index);
            if (it == tools.end()) continue;
            const ToolBlock& t = it->second;
            std::cout << "tool_use " << t.id << ' ' << t.name << ' ';
            try {
                std::cout << dump(JsonParser::parse(t.buffer.empty() ? "{}" : t.buffer)) << '\n';
            } catch (const JsonError&) {
                std::cout << "invalid input\n";
            }
            tools.erase(it);
        } else if (type == "message_delta") {
            const Json* sr = event.find("delta")->find("stop_reason");
            std::string reason = sr && sr->is<std::string>() ? sr->as<std::string>() : "null";
            if (reason == "max_tokens") std::cout << "truncated: do not run these tools\n";
            else std::cout << "stop_reason: " << reason << '\n';
        }
    }
}
```

```hint
Key the buffers by block index: a `std::map<long long, ToolBlock>` where `ToolBlock` holds the id, the
name and the accumulated `partial_json`.
```

```hint
Remember the `partial_json` value is itself a JSON **string** inside the event. After the event is
parsed, its decoded value is the raw JSON fragment you append.
```

```stdin
event: message_start
data: {"type":"message_start","message":{"content":[],"usage":{"input_tokens":472,"output_tokens":2}}}

event: content_block_start
data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Checking."}}

event: content_block_stop
data: {"type":"content_block_stop","index":0}

event: content_block_start
data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_01","name":"get_weather","input":{}}}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"location\": \"Par"}}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"is\", \"days\": 3}"}}

event: content_block_stop
data: {"type":"content_block_stop","index":1}

event: message_delta
data: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":89}}

event: message_stop
data: {"type":"message_stop"}

```

```expected
tool_use toolu_01 get_weather {"location":"Paris","days":3}
stop_reason: tool_use
```

```stdin
event: content_block_start
data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_a","name":"list_files","input":{}}}

event: content_block_stop
data: {"type":"content_block_stop","index":0}

event: content_block_start
data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_b","name":"write_file","input":{}}}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"path\": \"a.txt\", \"contents\": \"hel"}}

event: content_block_stop
data: {"type":"content_block_stop","index":1}

event: message_delta
data: {"type":"message_delta","delta":{"stop_reason":"max_tokens","stop_sequence":null},"usage":{"output_tokens":100}}

```

```expected
tool_use toolu_a list_files {}
tool_use toolu_b write_file invalid input
truncated: do not run these tools
```

```stdin
event: content_block_start
data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t1","name":"echo","input":{}}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":""}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"msg\": \"\ud83d\ude00 \\\"hi\\\"\","}}

event: content_block_delta
data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":" \"n\": 1.50}"}}

event: content_block_stop
data: {"type":"content_block_stop","index":0}

event: content_block_start
data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"t2","name":"echo","input":{}}}

event: content_block_delta
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"msg\": \"x\"}}"}}

event: content_block_stop
data: {"type":"content_block_stop","index":1}

event: message_delta
data: {"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":20}}

```

```expected hidden
tool_use t1 echo {"msg":"😀 \"hi\"","n":1.5}
tool_use t2 echo invalid input
stop_reason: tool_use
```
:::
