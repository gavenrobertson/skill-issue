---
title: The Tool Use Cycle
summary: The full tool_use to tool_result round trip as JSON, every stop reason and how to handle it, parallel tool calls, error results, and structured outputs for guaranteed JSON.
---

With tools defined, a conversation becomes a cycle: the model asks for a tool, your code runs it, you
send the result back, and the model continues. This lesson walks through the exact JSON of one cycle,
then covers everything that can happen along the way.

## One full cycle

**1. The request** includes the tools and the user's question:

```json
{
  "model": "claude-opus-5-5",
  "max_tokens": 4096,
  "tools": [{"name": "get_weather", "description": "...", "input_schema": {"...": "..."}}],
  "messages": [
    {"role": "user", "content": "Should I bring an umbrella in Paris today?"}
  ]
}
```

**2. The response** asks for the tool. Note the `stop_reason`:

```json
{
  "role": "assistant",
  "content": [
    {"type": "text", "text": "Let me check the weather in Paris."},
    {"type": "tool_use", "id": "toolu_01A09q90qw90lq917835lq9", "name": "get_weather",
     "input": {"location": "Paris, France"}}
  ],
  "stop_reason": "tool_use"
}
```

**3. Your code runs the tool** (`get_weather("Paris, France")` returns `"14°C, light rain"`).

**4. The next request** re-sends everything, plus the assistant turn exactly as received, plus a user
message with a `tool_result` whose `tool_use_id` matches the call:

```json
"messages": [
  {"role": "user", "content": "Should I bring an umbrella in Paris today?"},
  {"role": "assistant", "content": [
    {"type": "text", "text": "Let me check the weather in Paris."},
    {"type": "tool_use", "id": "toolu_01A09q90qw90lq917835lq9", "name": "get_weather",
     "input": {"location": "Paris, France"}}
  ]},
  {"role": "user", "content": [
    {"type": "tool_result", "tool_use_id": "toolu_01A09q90qw90lq917835lq9", "content": "14°C, light rain"}
  ]}
]
```

**5. The final response** has `"stop_reason": "end_turn"` and a text answer ("Yes, bring one: ...").

An agent is this cycle in a loop, repeated until the model stops asking for tools.

## Tool results

A `tool_result` block has:

- `tool_use_id`: the `id` of the `tool_use` block it answers (required),
- `content`: a string, or an array of content blocks (text, images) for richer results,
- `is_error`: `true` when the tool failed; put a helpful error message in `content`.

In the user message, the `tool_result` blocks come **first**; if you also want to add text (a note, a
reminder), put it after them.

## Parallel tool calls

A single response can contain **several** `tool_use` blocks, for example to fetch the weather in three
cities at once. Your code may run them concurrently, but must answer **all** of them in **one** user
message, one `tool_result` per `tool_use` id:

```json
{"role": "user", "content": [
  {"type": "tool_result", "tool_use_id": "toolu_01", "content": "Paris: 14°C, rain"},
  {"type": "tool_result", "tool_use_id": "toolu_02", "content": "Rome: 22°C, sun"},
  {"type": "tool_result", "tool_use_id": "toolu_03", "content": "error: unknown city 'Atlantis'", "is_error": true}
]}
```

Sending results in separate user messages, or leaving a call unanswered, breaks the conversation
structure: the API rejects a `tool_use` without a matching `tool_result` in the next message, and models
learn from the transcript and make fewer parallel calls when results come back fragmented. Keep results in
the same order as the calls, so transcripts are deterministic and easy to read.

## Stop reasons

Every response ends with a `stop_reason`. Your loop must handle all of them:

| `stop_reason` | Meaning | What to do |
| --- | --- | --- |
| `end_turn` | the model finished its turn | done: the answer is the text blocks |
| `tool_use` | the model wants tools run | run them, send all results, call again |
| `max_tokens` | hit your `max_tokens` limit mid-output | the output is truncated. If it contains a `tool_use`, its input may be cut off even if it parses: **don't run it**; retry with a higher `max_tokens` |
| `stop_sequence` | generated one of your `stop_sequences` | done; the `stop_sequence` field says which one |
| `pause_turn` | a server-side tool loop paused | append the assistant content and send the request again, unchanged otherwise |
| `refusal` | the model declined for safety reasons | stop; **don't run any tools from this turn** (a refusal can cut a `tool_use` off mid-input); tell the user |

> **Pitfall:** Code that only checks `if (stop_reason == "tool_use") ... else done` treats a truncated
> response as a finished answer and a refusal as a success. Handle each value explicitly, and treat
> unknown values as errors: new stop reasons get added over time.

## Structured outputs

When you need the final answer as JSON (an extraction, a classification), ask for **structured
outputs**: the response's text is then guaranteed to be valid JSON matching your schema.

```json
"output_config": {
  "format": {
    "type": "json_schema",
    "schema": {
      "type": "object",
      "properties": {
        "title": {"type": "string"},
        "priority": {"type": "integer"},
        "tags": {"type": "array", "items": {"type": "string"}}
      },
      "required": ["title", "priority", "tags"],
      "additionalProperties": false
    }
  }
}
```

The guarantee covers normal completions. If the response stops with `refusal` or `max_tokens`, the
output may not match the schema, so check `stop_reason` before parsing. Structured outputs replace older
tricks such as prefilling the reply with `{` (which recent models reject) or forcing a tool call just to
get JSON. They are incompatible with a few features (citations, message prefilling), and the first
request with a new schema takes a little longer while it is compiled.

:::quiz
A response contains three `tool_use` blocks. How do you send the results?

- [ ] Three user messages, one `tool_result` each, in the order the tools finish
- [x] One user message containing three `tool_result` blocks, one per `tool_use` id
- [ ] One `tool_result` with the three outputs concatenated
- [ ] Only the result of the first call; the model will ask again for the others

All results of one turn go back together in the next user message, each matched to its call by
`tool_use_id`.
:::

:::quiz
A response has `stop_reason: "max_tokens"` and ends with a `tool_use` block whose `input` parses as
`{"path": "notes.txt"}`. What should the agent do?

- [ ] Run the tool: the input parsed, so it's complete
- [x] Not run it: the input may have been cut off; retry the turn with a higher `max_tokens`
- [ ] Send an empty `tool_result` and continue
- [ ] Treat it as `end_turn`

A truncated input can still be valid JSON (perhaps a `"contents"` property was never written). Never
execute tool calls from a truncated turn.
:::

:::exercise Handle the stop reason {easy}
Map each response's stop reason to the action the agent loop takes.

**Input:** lines `STOP_REASON HAS_TOOL_USE`, where the second word is `yes` or `no` (whether the response
contains at least one `tool_use` block).
**Output:** one action per line:

| Stop reason | Tool use? | Action |
| --- | --- | --- |
| `end_turn` | any | `done: return the text` |
| `stop_sequence` | any | `done: a stop sequence matched` |
| `tool_use` | yes | `run the tools and continue` |
| `tool_use` | no | `invalid: tool_use without a tool call` |
| `max_tokens` | yes | `truncated tool call: retry with a higher max_tokens` |
| `max_tokens` | no | `truncated text: retry with a higher max_tokens` |
| `pause_turn` | any | `resend with the paused turn appended` |
| `refusal` | any | `refused: run no tools and tell the user` |
| anything else | any | `unknown stop reason: X` |

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string reason, hasTool;
    while (std::cin >> reason >> hasTool) {
        if (reason == "end_turn") std::cout << "done: return the text\n";
        else std::cout << "run the tools and continue\n";
    }
}
```

```cpp solution
#include <iostream>
#include <string>

std::string action(const std::string& reason, bool tool) {
    if (reason == "end_turn") return "done: return the text";
    if (reason == "stop_sequence") return "done: a stop sequence matched";
    if (reason == "tool_use") return tool ? "run the tools and continue" : "invalid: tool_use without a tool call";
    if (reason == "max_tokens")
        return tool ? "truncated tool call: retry with a higher max_tokens" : "truncated text: retry with a higher max_tokens";
    if (reason == "pause_turn") return "resend with the paused turn appended";
    if (reason == "refusal") return "refused: run no tools and tell the user";
    return "unknown stop reason: " + reason;
}

int main() {
    std::string reason, hasTool;
    while (std::cin >> reason >> hasTool) std::cout << action(reason, hasTool == "yes") << '\n';
}
```

```hint
A function `std::string action(const std::string& reason, bool tool)` with one `if` per stop reason keeps
this readable; the final `return` handles everything unknown.
```

```stdin
end_turn no
tool_use yes
max_tokens yes
max_tokens no
refusal yes
```

```expected
done: return the text
run the tools and continue
truncated tool call: retry with a higher max_tokens
truncated text: retry with a higher max_tokens
refused: run no tools and tell the user
```

```stdin
stop_sequence no
pause_turn no
tool_use no
brand_new_reason no
end_turn yes
```

```expected hidden
done: a stop sequence matched
resend with the paused turn appended
invalid: tool_use without a tool call
unknown stop reason: brand_new_reason
done: return the text
```
:::

:::exercise Answer every tool call {medium}
Build the user message that answers a response's tool calls.

**Input:** the first line is an assistant response (JSON) whose `content` may contain `tool_use` blocks.
Each following line is a tool outcome: `ID ok TEXT` or `ID error TEXT` (`TEXT` is the rest of the line
and may be empty or contain spaces).
**Output:** one line of compact JSON: `{"role":"user","content":[...]}` with one `tool_result` per
`tool_use` block, **in the order of the blocks in the response** (not the order of the outcomes). Each
result is `{"type":"tool_result","tool_use_id":ID,"content":TEXT}`, with `,"is_error":true` added before
the closing brace for errors. A call with no outcome line gets the error content `tool did not run`.
Outcomes for ids that aren't calls in the response are ignored, and if an id has several outcome lines, the
last one wins. If the response has no `tool_use` blocks,
print `no tool calls`.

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
    std::getline(std::cin, line);
    Json response = JsonParser::parse(line);
    while (std::getline(std::cin, line)) {
    }
    std::cout << "no tool calls\n";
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

struct Outcome {
    bool error = false;
    std::string text;
};

int main() {
    std::string line;
    std::getline(std::cin, line);
    Json response = JsonParser::parse(line);
    std::map<std::string, Outcome> outcomes;
    while (std::getline(std::cin, line)) {
        auto s1 = line.find(' ');
        if (s1 == std::string::npos) continue;
        auto s2 = line.find(' ', s1 + 1);
        std::string id = line.substr(0, s1);
        std::string status = line.substr(s1 + 1, s2 == std::string::npos ? std::string::npos : s2 - s1 - 1);
        std::string text = s2 == std::string::npos ? "" : line.substr(s2 + 1);
        outcomes[id] = {status == "error", text};
    }

    JsonArray results;
    for (const Json& block : response.find("content")->as<JsonArray>()) {
        if (block.find("type")->as<std::string>() != "tool_use") continue;
        std::string id = block.find("id")->as<std::string>();
        auto it = outcomes.find(id);
        Outcome o = it != outcomes.end() ? it->second : Outcome{true, "tool did not run"};
        JsonObject r{{"type", "tool_result"}, {"tool_use_id", id}, {"content", o.text}};
        if (o.error) r.emplace_back("is_error", true);
        results.push_back(Json(std::move(r)));
    }
    if (results.empty()) {
        std::cout << "no tool calls\n";
        return 0;
    }
    JsonObject message{{"role", "user"}, {"content", Json(std::move(results))}};
    std::cout << dump(Json(std::move(message))) << '\n';
}
```

```hint
Read the outcomes into a `std::map` keyed by id first, then walk the response's content blocks in order:
that gives you the required output order and lets you spot calls without an outcome.
```

```hint
You can build the message as a `Json` value (a `JsonObject` is a vector of key/value pairs, so key order
is preserved) and print it with `dump`; then escaping is handled for you.
```

```stdin
{"role":"assistant","content":[{"type":"text","text":"Checking both."},{"type":"tool_use","id":"toolu_01","name":"get_weather","input":{"location":"Paris"}},{"type":"tool_use","id":"toolu_02","name":"get_weather","input":{"location":"Atlantis"}}],"stop_reason":"tool_use"}
toolu_02 error unknown city "Atlantis"
toolu_01 ok 14°C, light rain
```

```expected
{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_01","content":"14°C, light rain"},{"type":"tool_result","tool_use_id":"toolu_02","content":"unknown city \"Atlantis\"","is_error":true}]}
```

```stdin
{"role":"assistant","content":[{"type":"text","text":"Done."}],"stop_reason":"end_turn"}
toolu_09 ok stray
```

```expected
no tool calls
```

```stdin
{"role":"assistant","content":[{"type":"tool_use","id":"a","name":"x","input":{}},{"type":"tool_use","id":"b","name":"y","input":{}},{"type":"tool_use","id":"c","name":"z","input":{}}],"stop_reason":"tool_use"}
c ok
zzz ok ignored
a ok path\to	file
a ok second outcome wins
```

```expected hidden
{"role":"user","content":[{"type":"tool_result","tool_use_id":"a","content":"second outcome wins"},{"type":"tool_result","tool_use_id":"b","content":"tool did not run","is_error":true},{"type":"tool_result","tool_use_id":"c","content":""}]}
```
:::

:::exercise Read a structured output {medium}
A request asked for structured output matching
`{"title": string, "priority": integer, "tags": array of strings}` (all required). Read the responses
safely.

**Input:** one response (JSON) per line.
**Output**, per response:

- `refused` if `stop_reason` is `refusal`, `truncated` if it is `max_tokens` (don't parse those);
- otherwise concatenate the `text` of all text blocks and parse it as JSON: `invalid output` if that
  fails;
- `schema mismatch` if it isn't an object with a string `title`, an integer `priority` (a number equal to
  its floor) and a `tags` array whose elements are all strings;
- otherwise `title=TITLE priority=P tags=T1|T2` (the priority printed as an integer, the tags joined by
  `|`, nothing after `tags=` if the array is empty).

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
    while (std::getline(std::cin, line)) {
        Json response = JsonParser::parse(line);
        std::cout << "invalid output\n";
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

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        Json response = JsonParser::parse(line);
        std::string stop = response.find("stop_reason")->as<std::string>();
        if (stop == "refusal") { std::cout << "refused\n"; continue; }
        if (stop == "max_tokens") { std::cout << "truncated\n"; continue; }

        std::string text;
        for (const Json& b : response.find("content")->as<JsonArray>())
            if (b.find("type")->as<std::string>() == "text") text += b.find("text")->as<std::string>();
        Json out;
        try {
            out = JsonParser::parse(text);
        } catch (const JsonError&) {
            std::cout << "invalid output\n";
            continue;
        }
        const Json* title = out.find("title");
        const Json* priority = out.find("priority");
        const Json* tags = out.find("tags");
        bool ok = title && title->is<std::string>() && priority && priority->is<double>() &&
                  std::floor(priority->as<double>()) == priority->as<double>() && tags && tags->is<JsonArray>();
        if (ok)
            for (const Json& t : tags->as<JsonArray>()) ok = ok && t.is<std::string>();
        if (!ok) { std::cout << "schema mismatch\n"; continue; }
        std::cout << "title=" << title->as<std::string>() << " priority=" << static_cast<long long>(priority->as<double>())
                  << " tags=";
        bool first = true;
        for (const Json& t : tags->as<JsonArray>()) {
            std::cout << (first ? "" : "|") << t.as<std::string>();
            first = false;
        }
        std::cout << '\n';
    }
}
```

```hint
Check `stop_reason` **before** touching the text. Then the text itself is a JSON document: parse it with
the same parser, inside a `try`.
```

```hint
`find` returns `nullptr` for missing fields (and for non-objects), so `out.find("title")` is safe even if
the output parsed as an array or a number.
```

```stdin
{"content":[{"type":"text","text":"{\"title\":\"Login fails on Safari\",\"priority\":2,\"tags\":[\"auth\",\"bug\"]}"}],"stop_reason":"end_turn"}
{"content":[{"type":"text","text":"{\"title\":\"Partial"}],"stop_reason":"max_tokens"}
{"content":[{"type":"text","text":"I can't help with that."}],"stop_reason":"refusal"}
```

```expected
title=Login fails on Safari priority=2 tags=auth|bug
truncated
refused
```

```stdin
{"content":[{"type":"text","text":"{\"title\":\"Split\","},{"type":"text","text":"\"priority\":1.0,\"tags\":[]}"}],"stop_reason":"end_turn"}
{"content":[{"type":"text","text":"Sure! Here it is: {}"}],"stop_reason":"end_turn"}
```

```expected
title=Split priority=1 tags=
invalid output
```

```stdin
{"content":[{"type":"text","text":"{\"title\":\"x\",\"priority\":1.5,\"tags\":[]}"}],"stop_reason":"end_turn"}
{"content":[{"type":"text","text":"{\"title\":\"x\",\"priority\":3,\"tags\":[\"a\",7]}"}],"stop_reason":"end_turn"}
{"content":[{"type":"text","text":"[1,2]"}],"stop_reason":"end_turn"}
{"content":[],"stop_reason":"end_turn"}
{"content":[{"type":"thinking","thinking":"","signature":"s"},{"type":"text","text":" {\"tags\":[\"z\"],\"priority\":-4,\"title\":\"\"} "}],"stop_reason":"end_turn"}
```

```expected hidden
schema mismatch
schema mismatch
schema mismatch
invalid output
title= priority=-4 tags=z
```
:::
