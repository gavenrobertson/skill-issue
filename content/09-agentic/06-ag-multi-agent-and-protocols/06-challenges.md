---
title: "Multi-Agent Systems & MCP: Challenges"
summary: Hard protocol and coordination problems - a complete stdio MCP server, an id-remapping JSON-RPC proxy, deadlock detection between waiting agents, glob and grep tools for a coding agent, and a hook-and-rules permission pipeline.
---

These are the programs that sit between a model and the world. Several of them speak JSON-RPC, so their
starters include the same compact JSON library as the lessons (`parseJson`, `Json`, `dump`). Read each
specification completely before you start; the hidden tests check the edge cases the spec names.

## Warm-up: predict the output

:::quiz
A stdio MCP server receives these three lines, in order, after a completed handshake. How many lines does
it write to stdout?

```text
{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":3}}
{"jsonrpc":"2.0","id":4,"method":"ping"}
{"jsonrpc":"2.0","id":5,"method":"no/such/method"}
```

- [ ] 3
- [x] 2
- [ ] 1
- [ ] 0

The notification gets no response. `ping` gets `{"result":{}}` and the unknown method gets a `-32601` error:
two lines.
:::

:::quiz
Agent `A` waits for `B`, and `B` waits for `C`. Now `C` starts waiting for `A`. With waits that only end
when the other agent replies, what is the situation?

- [ ] Only `C` is blocked
- [x] A deadlock: `A -> B -> C -> A`, none of them can ever proceed
- [ ] `A` proceeds because it waited first
- [ ] Nothing is wrong until a timeout fires

Every agent in the cycle is waiting for the next one, so no reply can ever be sent. Breaking it needs an
outside action: aborting one wait (or a timeout that does so).
:::

## Problems

:::exercise Complete MCP server over stdio {hard}
Write a full (small) MCP server: lifecycle, tools, resources, prompts and error handling, reading
newline-delimited JSON-RPC from stdin and writing one compact JSON response per request to stdout.

**General rules.** Every response is `{"jsonrpc":"2.0","id":ID,"result":R}` or
`{"jsonrpc":"2.0","id":ID,"error":{"code":C,"message":M}}`, keys in that order. Notifications (a `method`
and no `id`) never get a response, and neither do responses sent by the client (no `method`, with `result`
or `error`). Then, for each line:

1. Not valid JSON: error `-32700` `"Parse error"` with `id` `null`.
2. Not an object, `jsonrpc` not `"2.0"`, or `method` missing or not a string (and not a client response):
   error `-32600` `"Invalid Request"`, with the message's `id` if it is a string or integer, else `null`.
3. A request whose `id` is not a string or integer: `-32600` `"Invalid Request"` with `id` `null`.

**Lifecycle.** `ping` always returns `{}`. `initialize` (only in the first state) requires a string
`params.protocolVersion` (else `-32602` `"Invalid params"`), answers with that version if it is `2025-06-18`
or `2025-03-26` and with `2025-06-18` otherwise:

```json
{"protocolVersion":V,"capabilities":{"tools":{},"resources":{},"prompts":{}},"serverInfo":{"name":"lab-server","version":"0.1.0"}}
```

A second `initialize` is `-32600` `"Already initialized"`. Every other request is `-32600`
`"Server not initialized"` until the client has sent the `notifications/initialized` notification after a
successful `initialize`. In the ready state, unknown methods are `-32601` `"Method not found"`.

**Tools.** `tools/list` returns exactly:

```json
{"tools":[{"name":"add","description":"Add two numbers","inputSchema":{"type":"object","properties":{"a":{"type":"number"},"b":{"type":"number"}},"required":["a","b"]}},{"name":"divide","description":"Divide a by b","inputSchema":{"type":"object","properties":{"a":{"type":"number"},"b":{"type":"number"}},"required":["a","b"]}},{"name":"echo","description":"Echo text back","inputSchema":{"type":"object","properties":{"text":{"type":"string"}},"required":["text"]}}]}
```

`tools/call` needs `params` to be an object with a string `name` and, if present, an object `arguments`
(else `-32602` `"Invalid params"`); an unknown name is `-32602` `"Unknown tool: NAME"`. Arguments are then
checked field by field in schema order (`a` then `b`, or `text`): a missing field gives a tool error with text
`Invalid arguments: missing FIELD`, a wrong type gives `Invalid arguments: FIELD must be a number` (or
`a string`). `add` returns the sum, `divide` returns `a / b` or the tool error `Division by zero` when `b` is
0, `echo` returns the text. Numbers are formatted the way the provided `dump` prints them. A tool result is

```json
{"content":[{"type":"text","text":T}],"isError":false}
```

with `"isError":true` for tool errors.

**Resources.** `resources/list` returns
`{"resources":[{"uri":"memo://readme","name":"README","mimeType":"text/plain"},{"uri":"memo://todo","name":"TODO list","mimeType":"text/plain"}]}`.
`resources/read` needs a string `params.uri` (else `-32602` `"Invalid params"`); an unknown URI is `-32002`
`"Resource not found"`; otherwise it returns `{"contents":[{"uri":U,"mimeType":"text/plain","text":T}]}` where
the README text is `Lab server: add, divide and echo tools.` and the TODO text is `1. write tests`, a newline,
`2. ship`.

**Prompts.** `prompts/list` returns
`{"prompts":[{"name":"review","description":"Review a file","arguments":[{"name":"file","description":"Path to review","required":true}]}]}`.
`prompts/get` needs a string `params.name` (else `-32602` `"Invalid params"`); an unknown name is `-32602`
`"Unknown prompt: NAME"`; a missing or non-string `params.arguments.file` is `-32602`
`"Missing required argument: file"`; otherwise it returns
`{"description":"Review a file","messages":[{"role":"user","content":{"type":"text","text":"Please review FILE and list any bugs."}}]}`.

```cpp starter
#include <cctype>
#include <cstdio>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

// ---- compact JSON (provided: parse with parseJson, print with dump) ----
struct Json {
    enum class T { Null, Bool, Num, Str, Arr, Obj };
    T t = T::Null;
    bool b = false;
    double n = 0;
    std::string s;
    std::vector<Json> a;
    std::vector<std::pair<std::string, Json>> o;   // keeps insertion order
    const Json* get(const std::string& key) const {
        for (const auto& kv : o) if (kv.first == key) return &kv.second;
        return nullptr;
    }
    Json& set(const std::string& key, Json v) {
        for (auto& kv : o) if (kv.first == key) return kv.second = std::move(v);
        o.emplace_back(key, std::move(v));
        return o.back().second;
    }
    static Json str(std::string v) { Json j; j.t = T::Str; j.s = std::move(v); return j; }
    static Json num(double v) { Json j; j.t = T::Num; j.n = v; return j; }
    static Json boolean(bool v) { Json j; j.t = T::Bool; j.b = v; return j; }
    static Json object() { Json j; j.t = T::Obj; return j; }
    static Json array() { Json j; j.t = T::Arr; return j; }
};

struct JsonParser {
    const std::string& src;
    std::size_t i = 0;
    [[noreturn]] void fail() { throw std::runtime_error("bad json"); }
    void ws() { while (i < src.size() && std::isspace(static_cast<unsigned char>(src[i]))) ++i; }
    bool eat(char c) { ws(); if (i < src.size() && src[i] == c) { ++i; return true; } return false; }
    void lit(const char* w) { for (; *w; ++w) if (i >= src.size() || src[i++] != *w) fail(); }
    static void utf8(std::string& out, unsigned cp) {
        if (cp < 0x80) out += char(cp);
        else if (cp < 0x800) { out += char(0xC0 | (cp >> 6)); out += char(0x80 | (cp & 0x3F)); }
        else if (cp < 0x10000) { out += char(0xE0 | (cp >> 12)); out += char(0x80 | ((cp >> 6) & 0x3F)); out += char(0x80 | (cp & 0x3F)); }
        else { out += char(0xF0 | (cp >> 18)); out += char(0x80 | ((cp >> 12) & 0x3F)); out += char(0x80 | ((cp >> 6) & 0x3F)); out += char(0x80 | (cp & 0x3F)); }
    }
    unsigned hex4() {
        if (i + 4 > src.size()) fail();
        unsigned v = 0;
        for (int k = 0; k < 4; ++k) {
            char c = src[i++];
            v <<= 4;
            if (c >= '0' && c <= '9') v |= unsigned(c - '0');
            else if (c >= 'a' && c <= 'f') v |= unsigned(c - 'a' + 10);
            else if (c >= 'A' && c <= 'F') v |= unsigned(c - 'A' + 10);
            else fail();
        }
        return v;
    }
    std::string str() {
        if (!eat('"')) fail();
        std::string out;
        while (true) {
            if (i >= src.size()) fail();
            char c = src[i++];
            if (c == '"') return out;
            if (static_cast<unsigned char>(c) < 0x20) fail();
            if (c != '\\') { out += c; continue; }
            if (i >= src.size()) fail();
            char e = src[i++];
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
                    if (cp >= 0xD800 && cp < 0xDC00 && i + 1 < src.size() && src[i] == '\\' && src[i + 1] == 'u') {
                        i += 2;
                        unsigned lo = hex4();
                        cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                    }
                    utf8(out, cp);
                    break;
                }
                default: fail();
            }
        }
    }
    Json value() {
        ws();
        if (i >= src.size()) fail();
        Json j;
        char c = src[i];
        if (c == '{') {
            ++i;
            j.t = Json::T::Obj;
            if (eat('}')) return j;
            do {
                ws();
                std::string k = str();
                if (!eat(':')) fail();
                j.set(k, value());
            } while (eat(','));
            if (!eat('}')) fail();
        } else if (c == '[') {
            ++i;
            j.t = Json::T::Arr;
            if (eat(']')) return j;
            do j.a.push_back(value()); while (eat(','));
            if (!eat(']')) fail();
        } else if (c == '"') {
            j.t = Json::T::Str;
            j.s = str();
        } else if (c == 't') { lit("true"); j.t = Json::T::Bool; j.b = true; }
        else if (c == 'f') { lit("false"); j.t = Json::T::Bool; }
        else if (c == 'n') { lit("null"); }
        else {
            std::size_t start = i;
            if (src[i] == '-') ++i;
            while (i < src.size() && (std::isdigit(static_cast<unsigned char>(src[i])) || src[i] == '.' || src[i] == 'e' || src[i] == 'E' || src[i] == '+' || src[i] == '-')) ++i;
            if (start == i) fail();
            try { j.n = std::stod(src.substr(start, i - start)); } catch (...) { fail(); }
            j.t = Json::T::Num;
        }
        return j;
    }
};

// Throws std::runtime_error on malformed input or trailing garbage.
Json parseJson(const std::string& text) {
    JsonParser p{text};
    Json j = p.value();
    p.ws();
    if (p.i != text.size()) p.fail();
    return j;
}

void dumpTo(std::string& out, const Json& j) {
    switch (j.t) {
        case Json::T::Null: out += "null"; break;
        case Json::T::Bool: out += j.b ? "true" : "false"; break;
        case Json::T::Num: {
            if (j.n == static_cast<double>(static_cast<long long>(j.n)) && j.n > -1e15 && j.n < 1e15) out += std::to_string(static_cast<long long>(j.n));
            else { std::ostringstream os; os.precision(15); os << j.n; out += os.str(); }
            break;
        }
        case Json::T::Str: {
            out += '"';
            for (unsigned char c : j.s) {
                if (c == '"') out += "\\\"";
                else if (c == '\\') out += "\\\\";
                else if (c == '\n') out += "\\n";
                else if (c == '\r') out += "\\r";
                else if (c == '\t') out += "\\t";
                else if (c < 0x20) { char buf[8]; std::snprintf(buf, sizeof buf, "\\u%04x", c); out += buf; }
                else out += char(c);
            }
            out += '"';
            break;
        }
        case Json::T::Arr: {
            out += '[';
            for (std::size_t k = 0; k < j.a.size(); ++k) { if (k) out += ','; dumpTo(out, j.a[k]); }
            out += ']';
            break;
        }
        case Json::T::Obj: {
            out += '{';
            for (std::size_t k = 0; k < j.o.size(); ++k) {
                if (k) out += ',';
                dumpTo(out, Json::str(j.o[k].first));
                out += ':';
                dumpTo(out, j.o[k].second);
            }
            out += '}';
            break;
        }
    }
}
// Compact JSON text, object keys in insertion order, no spaces.
std::string dump(const Json& j) { std::string s; dumpTo(s, j); return s; }
// ---- end of provided JSON ----

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <cctype>
#include <cstdio>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

// ---- compact JSON (provided: parse with parseJson, print with dump) ----
struct Json {
    enum class T { Null, Bool, Num, Str, Arr, Obj };
    T t = T::Null;
    bool b = false;
    double n = 0;
    std::string s;
    std::vector<Json> a;
    std::vector<std::pair<std::string, Json>> o;   // keeps insertion order
    const Json* get(const std::string& key) const {
        for (const auto& kv : o) if (kv.first == key) return &kv.second;
        return nullptr;
    }
    Json& set(const std::string& key, Json v) {
        for (auto& kv : o) if (kv.first == key) return kv.second = std::move(v);
        o.emplace_back(key, std::move(v));
        return o.back().second;
    }
    static Json str(std::string v) { Json j; j.t = T::Str; j.s = std::move(v); return j; }
    static Json num(double v) { Json j; j.t = T::Num; j.n = v; return j; }
    static Json boolean(bool v) { Json j; j.t = T::Bool; j.b = v; return j; }
    static Json object() { Json j; j.t = T::Obj; return j; }
    static Json array() { Json j; j.t = T::Arr; return j; }
};

struct JsonParser {
    const std::string& src;
    std::size_t i = 0;
    [[noreturn]] void fail() { throw std::runtime_error("bad json"); }
    void ws() { while (i < src.size() && std::isspace(static_cast<unsigned char>(src[i]))) ++i; }
    bool eat(char c) { ws(); if (i < src.size() && src[i] == c) { ++i; return true; } return false; }
    void lit(const char* w) { for (; *w; ++w) if (i >= src.size() || src[i++] != *w) fail(); }
    static void utf8(std::string& out, unsigned cp) {
        if (cp < 0x80) out += char(cp);
        else if (cp < 0x800) { out += char(0xC0 | (cp >> 6)); out += char(0x80 | (cp & 0x3F)); }
        else if (cp < 0x10000) { out += char(0xE0 | (cp >> 12)); out += char(0x80 | ((cp >> 6) & 0x3F)); out += char(0x80 | (cp & 0x3F)); }
        else { out += char(0xF0 | (cp >> 18)); out += char(0x80 | ((cp >> 12) & 0x3F)); out += char(0x80 | ((cp >> 6) & 0x3F)); out += char(0x80 | (cp & 0x3F)); }
    }
    unsigned hex4() {
        if (i + 4 > src.size()) fail();
        unsigned v = 0;
        for (int k = 0; k < 4; ++k) {
            char c = src[i++];
            v <<= 4;
            if (c >= '0' && c <= '9') v |= unsigned(c - '0');
            else if (c >= 'a' && c <= 'f') v |= unsigned(c - 'a' + 10);
            else if (c >= 'A' && c <= 'F') v |= unsigned(c - 'A' + 10);
            else fail();
        }
        return v;
    }
    std::string str() {
        if (!eat('"')) fail();
        std::string out;
        while (true) {
            if (i >= src.size()) fail();
            char c = src[i++];
            if (c == '"') return out;
            if (static_cast<unsigned char>(c) < 0x20) fail();
            if (c != '\\') { out += c; continue; }
            if (i >= src.size()) fail();
            char e = src[i++];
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
                    if (cp >= 0xD800 && cp < 0xDC00 && i + 1 < src.size() && src[i] == '\\' && src[i + 1] == 'u') {
                        i += 2;
                        unsigned lo = hex4();
                        cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                    }
                    utf8(out, cp);
                    break;
                }
                default: fail();
            }
        }
    }
    Json value() {
        ws();
        if (i >= src.size()) fail();
        Json j;
        char c = src[i];
        if (c == '{') {
            ++i;
            j.t = Json::T::Obj;
            if (eat('}')) return j;
            do {
                ws();
                std::string k = str();
                if (!eat(':')) fail();
                j.set(k, value());
            } while (eat(','));
            if (!eat('}')) fail();
        } else if (c == '[') {
            ++i;
            j.t = Json::T::Arr;
            if (eat(']')) return j;
            do j.a.push_back(value()); while (eat(','));
            if (!eat(']')) fail();
        } else if (c == '"') {
            j.t = Json::T::Str;
            j.s = str();
        } else if (c == 't') { lit("true"); j.t = Json::T::Bool; j.b = true; }
        else if (c == 'f') { lit("false"); j.t = Json::T::Bool; }
        else if (c == 'n') { lit("null"); }
        else {
            std::size_t start = i;
            if (src[i] == '-') ++i;
            while (i < src.size() && (std::isdigit(static_cast<unsigned char>(src[i])) || src[i] == '.' || src[i] == 'e' || src[i] == 'E' || src[i] == '+' || src[i] == '-')) ++i;
            if (start == i) fail();
            try { j.n = std::stod(src.substr(start, i - start)); } catch (...) { fail(); }
            j.t = Json::T::Num;
        }
        return j;
    }
};

// Throws std::runtime_error on malformed input or trailing garbage.
Json parseJson(const std::string& text) {
    JsonParser p{text};
    Json j = p.value();
    p.ws();
    if (p.i != text.size()) p.fail();
    return j;
}

void dumpTo(std::string& out, const Json& j) {
    switch (j.t) {
        case Json::T::Null: out += "null"; break;
        case Json::T::Bool: out += j.b ? "true" : "false"; break;
        case Json::T::Num: {
            if (j.n == static_cast<double>(static_cast<long long>(j.n)) && j.n > -1e15 && j.n < 1e15) out += std::to_string(static_cast<long long>(j.n));
            else { std::ostringstream os; os.precision(15); os << j.n; out += os.str(); }
            break;
        }
        case Json::T::Str: {
            out += '"';
            for (unsigned char c : j.s) {
                if (c == '"') out += "\\\"";
                else if (c == '\\') out += "\\\\";
                else if (c == '\n') out += "\\n";
                else if (c == '\r') out += "\\r";
                else if (c == '\t') out += "\\t";
                else if (c < 0x20) { char buf[8]; std::snprintf(buf, sizeof buf, "\\u%04x", c); out += buf; }
                else out += char(c);
            }
            out += '"';
            break;
        }
        case Json::T::Arr: {
            out += '[';
            for (std::size_t k = 0; k < j.a.size(); ++k) { if (k) out += ','; dumpTo(out, j.a[k]); }
            out += ']';
            break;
        }
        case Json::T::Obj: {
            out += '{';
            for (std::size_t k = 0; k < j.o.size(); ++k) {
                if (k) out += ',';
                dumpTo(out, Json::str(j.o[k].first));
                out += ':';
                dumpTo(out, j.o[k].second);
            }
            out += '}';
            break;
        }
    }
}
// Compact JSON text, object keys in insertion order, no spaces.
std::string dump(const Json& j) { std::string s; dumpTo(s, j); return s; }
// ---- end of provided JSON ----

void send(const Json& id, const char* key, const Json& value) {
    Json r = Json::object();
    r.set("jsonrpc", Json::str("2.0"));
    r.set("id", id);
    r.set(key, value);
    std::cout << dump(r) << '\n' << std::flush;
}

void sendError(const Json& id, int code, const std::string& message) {
    Json e = Json::object();
    e.set("code", Json::num(code));
    e.set("message", Json::str(message));
    send(id, "error", e);
}

bool isInt(const Json& j) { return j.t == Json::T::Num && j.n == static_cast<double>(static_cast<long long>(j.n)); }
bool validId(const Json* id) { return id && (id->t == Json::T::Str || isInt(*id)); }

Json fromText(const std::string& text) { return parseJson(text); }   // fixed results, written as JSON text

Json toolResult(const std::string& text, bool isError) {
    Json block = Json::object();
    block.set("type", Json::str("text"));
    block.set("text", Json::str(text));
    Json r = Json::object();
    Json content = Json::array();
    content.a.push_back(block);
    r.set("content", content);
    r.set("isError", Json::boolean(isError));
    return r;
}

const Json* member(const Json* obj, const char* key) {
    return obj && obj->t == Json::T::Obj ? obj->get(key) : nullptr;
}

// Returns an error text for a tool, or "" when the arguments are fine.
std::string checkArgs(const Json& args, const std::vector<std::pair<std::string, Json::T>>& fields) {
    for (const auto& [name, type] : fields) {
        const Json* v = args.get(name);
        if (!v) return "Invalid arguments: missing " + name;
        if (v->t != type) return "Invalid arguments: " + name + (type == Json::T::Num ? " must be a number" : " must be a string");
    }
    return "";
}

int main() {
    const std::string schemaAB = R"({"type":"object","properties":{"a":{"type":"number"},"b":{"type":"number"}},"required":["a","b"]})";
    const Json toolsList = fromText(R"({"tools":[{"name":"add","description":"Add two numbers","inputSchema":)" + schemaAB +
                                    R"(},{"name":"divide","description":"Divide a by b","inputSchema":)" + schemaAB +
                                    R"(},{"name":"echo","description":"Echo text back","inputSchema":{"type":"object","properties":{"text":{"type":"string"}},"required":["text"]}}]})");
    const Json resourcesList = fromText(R"({"resources":[{"uri":"memo://readme","name":"README","mimeType":"text/plain"},{"uri":"memo://todo","name":"TODO list","mimeType":"text/plain"}]})");
    const Json promptsList = fromText(R"({"prompts":[{"name":"review","description":"Review a file","arguments":[{"name":"file","description":"Path to review","required":true}]}]})");

    std::string state = "new";
    std::string line;
    while (std::getline(std::cin, line)) {
        Json m;
        try {
            m = parseJson(line);
        } catch (const std::exception&) {
            sendError(Json(), -32700, "Parse error");
            continue;
        }
        if (m.t != Json::T::Obj) {
            sendError(Json(), -32600, "Invalid Request");
            continue;
        }
        const Json* id = m.get("id");
        const Json* ver = m.get("jsonrpc");
        const Json* method = m.get("method");
        bool versionOk = ver && ver->t == Json::T::Str && ver->s == "2.0";
        if (versionOk && !method && (m.get("result") || m.get("error"))) continue;   // a client response
        if (!versionOk || !method || method->t != Json::T::Str) {
            sendError(validId(id) ? *id : Json(), -32600, "Invalid Request");
            continue;
        }
        if (!id) {
            if (method->s == "notifications/initialized" && state == "initializing") state = "ready";
            continue;
        }
        if (!validId(id)) {
            sendError(Json(), -32600, "Invalid Request");
            continue;
        }
        const std::string& name = method->s;
        const Json* params = m.get("params");
        if (name == "ping") {
            send(*id, "result", Json::object());
        } else if (name == "initialize") {
            if (state != "new") { sendError(*id, -32600, "Already initialized"); continue; }
            const Json* pv = member(params, "protocolVersion");
            if (!pv || pv->t != Json::T::Str) { sendError(*id, -32602, "Invalid params"); continue; }
            std::string v = pv->s == "2025-03-26" ? pv->s : "2025-06-18";
            send(*id, "result", fromText(R"({"protocolVersion":")" + v +
                                         R"(","capabilities":{"tools":{},"resources":{},"prompts":{}},"serverInfo":{"name":"lab-server","version":"0.1.0"}})"));
            state = "initializing";
        } else if (state != "ready") {
            sendError(*id, -32600, "Server not initialized");
        } else if (name == "tools/list") {
            send(*id, "result", toolsList);
        } else if (name == "tools/call") {
            const Json* tool = member(params, "name");
            const Json* args = member(params, "arguments");
            if (!tool || tool->t != Json::T::Str || (args && args->t != Json::T::Obj)) { sendError(*id, -32602, "Invalid params"); continue; }
            Json noArgs = Json::object();
            const Json& a = args ? *args : noArgs;
            const std::string& t = tool->s;
            if (t == "add" || t == "divide") {
                std::string bad = checkArgs(a, {{"a", Json::T::Num}, {"b", Json::T::Num}});
                if (!bad.empty()) send(*id, "result", toolResult(bad, true));
                else if (t == "add") send(*id, "result", toolResult(dump(Json::num(a.get("a")->n + a.get("b")->n)), false));
                else if (a.get("b")->n == 0) send(*id, "result", toolResult("Division by zero", true));
                else send(*id, "result", toolResult(dump(Json::num(a.get("a")->n / a.get("b")->n)), false));
            } else if (t == "echo") {
                std::string bad = checkArgs(a, {{"text", Json::T::Str}});
                send(*id, "result", bad.empty() ? toolResult(a.get("text")->s, false) : toolResult(bad, true));
            } else {
                sendError(*id, -32602, "Unknown tool: " + t);
            }
        } else if (name == "resources/list") {
            send(*id, "result", resourcesList);
        } else if (name == "resources/read") {
            const Json* uri = member(params, "uri");
            if (!uri || uri->t != Json::T::Str) { sendError(*id, -32602, "Invalid params"); continue; }
            std::string text;
            if (uri->s == "memo://readme") text = "Lab server: add, divide and echo tools.";
            else if (uri->s == "memo://todo") text = "1. write tests\n2. ship";
            else { sendError(*id, -32002, "Resource not found"); continue; }
            Json c = Json::object();
            c.set("uri", Json::str(uri->s));
            c.set("mimeType", Json::str("text/plain"));
            c.set("text", Json::str(text));
            Json r = Json::object();
            r.set("contents", Json::array()).a.push_back(c);
            send(*id, "result", r);
        } else if (name == "prompts/list") {
            send(*id, "result", promptsList);
        } else if (name == "prompts/get") {
            const Json* pname = member(params, "name");
            if (!pname || pname->t != Json::T::Str) { sendError(*id, -32602, "Invalid params"); continue; }
            if (pname->s != "review") { sendError(*id, -32602, "Unknown prompt: " + pname->s); continue; }
            const Json* file = member(member(params, "arguments"), "file");
            if (!file || file->t != Json::T::Str) { sendError(*id, -32602, "Missing required argument: file"); continue; }
            Json r = fromText(R"({"description":"Review a file","messages":[{"role":"user","content":{"type":"text","text":""}}]})");
            r.o[1].second.a[0].o[1].second.o[1].second = Json::str("Please review " + file->s + " and list any bugs.");
            send(*id, "result", r);
        } else {
            sendError(*id, -32601, "Method not found");
        }
    }
}
```

```hint
Write the fixed results (the tool list, the resource list) once as JSON text and parse them at startup with
the provided `parseJson`; that is much less error-prone than building them field by field.
```

```hint
Decide the message kind before anything else: parse error, invalid request, client response (ignore),
notification (no reply), request. Only requests reach the method dispatch.
```

```hint
Keep the protocol errors (`-32602` for an unknown tool) separate from tool errors (a normal result with
`isError: true` for bad arguments or division by zero).
```

```stdin
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"add","arguments":{"a":2,"b":3.5}}}
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"divide","arguments":{"a":1,"b":0}}}
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"echo","arguments":{"text":"hi \"there\""}}}
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"rm","arguments":{}}}
{"jsonrpc":"2.0","id":7,"method":"resources/read","params":{"uri":"memo://todo"}}
{"jsonrpc":"2.0","id":8,"method":"prompts/get","params":{"name":"review","arguments":{"file":"src/main.cpp"}}}
```

```expected
{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{},"resources":{},"prompts":{}},"serverInfo":{"name":"lab-server","version":"0.1.0"}}}
{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"add","description":"Add two numbers","inputSchema":{"type":"object","properties":{"a":{"type":"number"},"b":{"type":"number"}},"required":["a","b"]}},{"name":"divide","description":"Divide a by b","inputSchema":{"type":"object","properties":{"a":{"type":"number"},"b":{"type":"number"}},"required":["a","b"]}},{"name":"echo","description":"Echo text back","inputSchema":{"type":"object","properties":{"text":{"type":"string"}},"required":["text"]}}]}}
{"jsonrpc":"2.0","id":3,"result":{"content":[{"type":"text","text":"5.5"}],"isError":false}}
{"jsonrpc":"2.0","id":4,"result":{"content":[{"type":"text","text":"Division by zero"}],"isError":true}}
{"jsonrpc":"2.0","id":5,"result":{"content":[{"type":"text","text":"hi \"there\""}],"isError":false}}
{"jsonrpc":"2.0","id":6,"error":{"code":-32602,"message":"Unknown tool: rm"}}
{"jsonrpc":"2.0","id":7,"result":{"contents":[{"uri":"memo://todo","mimeType":"text/plain","text":"1. write tests\n2. ship"}]}}
{"jsonrpc":"2.0","id":8,"result":{"description":"Review a file","messages":[{"role":"user","content":{"type":"text","text":"Please review src/main.cpp and list any bugs."}}]}}
```

```stdin
{"jsonrpc":"2.0","id":"a","method":"tools/list"}
{"jsonrpc":"2.0","id":"b","method":"ping"}
{"jsonrpc":"2.0","id":"c","method":"initialize","params":{"protocolVersion":"2024-01-01"}}
{"jsonrpc":"2.0","id":"d","method":"tools/list"}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":"e","method":"initialize","params":{"protocolVersion":"2025-06-18"}}
{"jsonrpc":"2.0","id":"f","method":"resources/list"}
{"jsonrpc":"2.0","id":"g","method":"prompts/list"}
{"jsonrpc":"2.0","id":"h","method":"sampling/createMessage"}
```

```expected
{"jsonrpc":"2.0","id":"a","error":{"code":-32600,"message":"Server not initialized"}}
{"jsonrpc":"2.0","id":"b","result":{}}
{"jsonrpc":"2.0","id":"c","result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{},"resources":{},"prompts":{}},"serverInfo":{"name":"lab-server","version":"0.1.0"}}}
{"jsonrpc":"2.0","id":"d","error":{"code":-32600,"message":"Server not initialized"}}
{"jsonrpc":"2.0","id":"e","error":{"code":-32600,"message":"Already initialized"}}
{"jsonrpc":"2.0","id":"f","result":{"resources":[{"uri":"memo://readme","name":"README","mimeType":"text/plain"},{"uri":"memo://todo","name":"TODO list","mimeType":"text/plain"}]}}
{"jsonrpc":"2.0","id":"g","result":{"prompts":[{"name":"review","description":"Review a file","arguments":[{"name":"file","description":"Path to review","required":true}]}]}}
{"jsonrpc":"2.0","id":"h","error":{"code":-32601,"message":"Method not found"}}
```

```stdin
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{bad json
[1]
{"jsonrpc":"2.0","id":2}
{"jsonrpc":"1.0","id":3,"method":"ping"}
{"jsonrpc":"2.0","id":null,"method":"ping"}
{"jsonrpc":"2.0","id":4,"result":{}}
{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"add","arguments":{"a":1}}}
{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"add","arguments":{"a":"1","b":2}}}
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"echo"}}
{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"arguments":{}}}
{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"divide","arguments":{"a":7,"b":-2}}}
{"jsonrpc":"2.0","id":10,"method":"resources/read","params":{"uri":"memo://nope"}}
{"jsonrpc":"2.0","id":11,"method":"resources/read","params":{}}
{"jsonrpc":"2.0","id":12,"method":"prompts/get","params":{"name":"review","arguments":{}}}
{"jsonrpc":"2.0","id":13,"method":"prompts/get","params":{"name":"summarize"}}
{"jsonrpc":"2.0","method":"tools/list"}
```

```expected hidden
{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-03-26","capabilities":{"tools":{},"resources":{},"prompts":{}},"serverInfo":{"name":"lab-server","version":"0.1.0"}}}
{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}
{"jsonrpc":"2.0","id":null,"error":{"code":-32600,"message":"Invalid Request"}}
{"jsonrpc":"2.0","id":2,"error":{"code":-32600,"message":"Invalid Request"}}
{"jsonrpc":"2.0","id":3,"error":{"code":-32600,"message":"Invalid Request"}}
{"jsonrpc":"2.0","id":null,"error":{"code":-32600,"message":"Invalid Request"}}
{"jsonrpc":"2.0","id":5,"result":{"content":[{"type":"text","text":"Invalid arguments: missing b"}],"isError":true}}
{"jsonrpc":"2.0","id":6,"result":{"content":[{"type":"text","text":"Invalid arguments: a must be a number"}],"isError":true}}
{"jsonrpc":"2.0","id":7,"result":{"content":[{"type":"text","text":"Invalid arguments: missing text"}],"isError":true}}
{"jsonrpc":"2.0","id":8,"error":{"code":-32602,"message":"Invalid params"}}
{"jsonrpc":"2.0","id":9,"result":{"content":[{"type":"text","text":"-3.5"}],"isError":false}}
{"jsonrpc":"2.0","id":10,"error":{"code":-32002,"message":"Resource not found"}}
{"jsonrpc":"2.0","id":11,"error":{"code":-32602,"message":"Invalid params"}}
{"jsonrpc":"2.0","id":12,"error":{"code":-32602,"message":"Missing required argument: file"}}
{"jsonrpc":"2.0","id":13,"error":{"code":-32602,"message":"Unknown prompt: summarize"}}
```
:::

:::exercise Id-remapping JSON-RPC proxy {hard}
A host lets several agents share one connection to an MCP server. Each agent picks its own request ids, so
they can clash. Write the proxy in between: it renumbers requests on the way to the server and restores
the original ids on the way back.

**Input:** one message per line, either `client NAME JSON` (from agent `NAME`) or `server JSON` (from the
server). The JSON is the rest of the line. Clients send only requests and notifications; the server sends
only responses and notifications. A client counts as *known* from its first line on.

**Client messages:**

- unparseable: `to NAME {"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}`
- a request (has `method` and `id`): if this client already has a pending request with the same id
  (compare the ids' compact JSON), answer it directly:
  `to NAME {"jsonrpc":"2.0","id":ID,"error":{"code":-32600,"message":"Duplicate request id"}}`. Otherwise
  give it the next proxy id (1, 2, 3, ...), replace its `id` (the key keeps its position) and print
  `to server JSON`.
- `notifications/cancelled` with `params.requestId`: if that id is pending for this client, replace
  `requestId` with the proxy id, forward it (`to server JSON`), and forget the pending request (it becomes
  *cancelled*). Otherwise print `drop cancel from NAME for unknown request ID`.
- any other notification: forward unchanged.

**Server messages:**

- a response whose id is a pending proxy id: restore the client's original id and print `to NAME JSON`; the
  request is no longer pending
- a response for a cancelled proxy id: `drop response PID (cancelled)`; for any other id:
  `drop response PID (unknown)` (the id printed as compact JSON)
- a notification: forward unchanged to every known client, in order of first appearance

All JSON is printed compactly with the original key order.

```cpp starter
#include <cctype>
#include <cstdio>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

// ---- compact JSON (provided: parse with parseJson, print with dump) ----
struct Json {
    enum class T { Null, Bool, Num, Str, Arr, Obj };
    T t = T::Null;
    bool b = false;
    double n = 0;
    std::string s;
    std::vector<Json> a;
    std::vector<std::pair<std::string, Json>> o;   // keeps insertion order
    const Json* get(const std::string& key) const {
        for (const auto& kv : o) if (kv.first == key) return &kv.second;
        return nullptr;
    }
    Json& set(const std::string& key, Json v) {
        for (auto& kv : o) if (kv.first == key) return kv.second = std::move(v);
        o.emplace_back(key, std::move(v));
        return o.back().second;
    }
    static Json str(std::string v) { Json j; j.t = T::Str; j.s = std::move(v); return j; }
    static Json num(double v) { Json j; j.t = T::Num; j.n = v; return j; }
    static Json boolean(bool v) { Json j; j.t = T::Bool; j.b = v; return j; }
    static Json object() { Json j; j.t = T::Obj; return j; }
    static Json array() { Json j; j.t = T::Arr; return j; }
};

struct JsonParser {
    const std::string& src;
    std::size_t i = 0;
    [[noreturn]] void fail() { throw std::runtime_error("bad json"); }
    void ws() { while (i < src.size() && std::isspace(static_cast<unsigned char>(src[i]))) ++i; }
    bool eat(char c) { ws(); if (i < src.size() && src[i] == c) { ++i; return true; } return false; }
    void lit(const char* w) { for (; *w; ++w) if (i >= src.size() || src[i++] != *w) fail(); }
    static void utf8(std::string& out, unsigned cp) {
        if (cp < 0x80) out += char(cp);
        else if (cp < 0x800) { out += char(0xC0 | (cp >> 6)); out += char(0x80 | (cp & 0x3F)); }
        else if (cp < 0x10000) { out += char(0xE0 | (cp >> 12)); out += char(0x80 | ((cp >> 6) & 0x3F)); out += char(0x80 | (cp & 0x3F)); }
        else { out += char(0xF0 | (cp >> 18)); out += char(0x80 | ((cp >> 12) & 0x3F)); out += char(0x80 | ((cp >> 6) & 0x3F)); out += char(0x80 | (cp & 0x3F)); }
    }
    unsigned hex4() {
        if (i + 4 > src.size()) fail();
        unsigned v = 0;
        for (int k = 0; k < 4; ++k) {
            char c = src[i++];
            v <<= 4;
            if (c >= '0' && c <= '9') v |= unsigned(c - '0');
            else if (c >= 'a' && c <= 'f') v |= unsigned(c - 'a' + 10);
            else if (c >= 'A' && c <= 'F') v |= unsigned(c - 'A' + 10);
            else fail();
        }
        return v;
    }
    std::string str() {
        if (!eat('"')) fail();
        std::string out;
        while (true) {
            if (i >= src.size()) fail();
            char c = src[i++];
            if (c == '"') return out;
            if (static_cast<unsigned char>(c) < 0x20) fail();
            if (c != '\\') { out += c; continue; }
            if (i >= src.size()) fail();
            char e = src[i++];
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
                    if (cp >= 0xD800 && cp < 0xDC00 && i + 1 < src.size() && src[i] == '\\' && src[i + 1] == 'u') {
                        i += 2;
                        unsigned lo = hex4();
                        cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                    }
                    utf8(out, cp);
                    break;
                }
                default: fail();
            }
        }
    }
    Json value() {
        ws();
        if (i >= src.size()) fail();
        Json j;
        char c = src[i];
        if (c == '{') {
            ++i;
            j.t = Json::T::Obj;
            if (eat('}')) return j;
            do {
                ws();
                std::string k = str();
                if (!eat(':')) fail();
                j.set(k, value());
            } while (eat(','));
            if (!eat('}')) fail();
        } else if (c == '[') {
            ++i;
            j.t = Json::T::Arr;
            if (eat(']')) return j;
            do j.a.push_back(value()); while (eat(','));
            if (!eat(']')) fail();
        } else if (c == '"') {
            j.t = Json::T::Str;
            j.s = str();
        } else if (c == 't') { lit("true"); j.t = Json::T::Bool; j.b = true; }
        else if (c == 'f') { lit("false"); j.t = Json::T::Bool; }
        else if (c == 'n') { lit("null"); }
        else {
            std::size_t start = i;
            if (src[i] == '-') ++i;
            while (i < src.size() && (std::isdigit(static_cast<unsigned char>(src[i])) || src[i] == '.' || src[i] == 'e' || src[i] == 'E' || src[i] == '+' || src[i] == '-')) ++i;
            if (start == i) fail();
            try { j.n = std::stod(src.substr(start, i - start)); } catch (...) { fail(); }
            j.t = Json::T::Num;
        }
        return j;
    }
};

// Throws std::runtime_error on malformed input or trailing garbage.
Json parseJson(const std::string& text) {
    JsonParser p{text};
    Json j = p.value();
    p.ws();
    if (p.i != text.size()) p.fail();
    return j;
}

void dumpTo(std::string& out, const Json& j) {
    switch (j.t) {
        case Json::T::Null: out += "null"; break;
        case Json::T::Bool: out += j.b ? "true" : "false"; break;
        case Json::T::Num: {
            if (j.n == static_cast<double>(static_cast<long long>(j.n)) && j.n > -1e15 && j.n < 1e15) out += std::to_string(static_cast<long long>(j.n));
            else { std::ostringstream os; os.precision(15); os << j.n; out += os.str(); }
            break;
        }
        case Json::T::Str: {
            out += '"';
            for (unsigned char c : j.s) {
                if (c == '"') out += "\\\"";
                else if (c == '\\') out += "\\\\";
                else if (c == '\n') out += "\\n";
                else if (c == '\r') out += "\\r";
                else if (c == '\t') out += "\\t";
                else if (c < 0x20) { char buf[8]; std::snprintf(buf, sizeof buf, "\\u%04x", c); out += buf; }
                else out += char(c);
            }
            out += '"';
            break;
        }
        case Json::T::Arr: {
            out += '[';
            for (std::size_t k = 0; k < j.a.size(); ++k) { if (k) out += ','; dumpTo(out, j.a[k]); }
            out += ']';
            break;
        }
        case Json::T::Obj: {
            out += '{';
            for (std::size_t k = 0; k < j.o.size(); ++k) {
                if (k) out += ',';
                dumpTo(out, Json::str(j.o[k].first));
                out += ':';
                dumpTo(out, j.o[k].second);
            }
            out += '}';
            break;
        }
    }
}
// Compact JSON text, object keys in insertion order, no spaces.
std::string dump(const Json& j) { std::string s; dumpTo(s, j); return s; }
// ---- end of provided JSON ----

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <algorithm>
#include <cctype>
#include <cstdio>
#include <iostream>
#include <map>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

// ---- compact JSON (provided: parse with parseJson, print with dump) ----
struct Json {
    enum class T { Null, Bool, Num, Str, Arr, Obj };
    T t = T::Null;
    bool b = false;
    double n = 0;
    std::string s;
    std::vector<Json> a;
    std::vector<std::pair<std::string, Json>> o;   // keeps insertion order
    const Json* get(const std::string& key) const {
        for (const auto& kv : o) if (kv.first == key) return &kv.second;
        return nullptr;
    }
    Json& set(const std::string& key, Json v) {
        for (auto& kv : o) if (kv.first == key) return kv.second = std::move(v);
        o.emplace_back(key, std::move(v));
        return o.back().second;
    }
    static Json str(std::string v) { Json j; j.t = T::Str; j.s = std::move(v); return j; }
    static Json num(double v) { Json j; j.t = T::Num; j.n = v; return j; }
    static Json boolean(bool v) { Json j; j.t = T::Bool; j.b = v; return j; }
    static Json object() { Json j; j.t = T::Obj; return j; }
    static Json array() { Json j; j.t = T::Arr; return j; }
};

struct JsonParser {
    const std::string& src;
    std::size_t i = 0;
    [[noreturn]] void fail() { throw std::runtime_error("bad json"); }
    void ws() { while (i < src.size() && std::isspace(static_cast<unsigned char>(src[i]))) ++i; }
    bool eat(char c) { ws(); if (i < src.size() && src[i] == c) { ++i; return true; } return false; }
    void lit(const char* w) { for (; *w; ++w) if (i >= src.size() || src[i++] != *w) fail(); }
    static void utf8(std::string& out, unsigned cp) {
        if (cp < 0x80) out += char(cp);
        else if (cp < 0x800) { out += char(0xC0 | (cp >> 6)); out += char(0x80 | (cp & 0x3F)); }
        else if (cp < 0x10000) { out += char(0xE0 | (cp >> 12)); out += char(0x80 | ((cp >> 6) & 0x3F)); out += char(0x80 | (cp & 0x3F)); }
        else { out += char(0xF0 | (cp >> 18)); out += char(0x80 | ((cp >> 12) & 0x3F)); out += char(0x80 | ((cp >> 6) & 0x3F)); out += char(0x80 | (cp & 0x3F)); }
    }
    unsigned hex4() {
        if (i + 4 > src.size()) fail();
        unsigned v = 0;
        for (int k = 0; k < 4; ++k) {
            char c = src[i++];
            v <<= 4;
            if (c >= '0' && c <= '9') v |= unsigned(c - '0');
            else if (c >= 'a' && c <= 'f') v |= unsigned(c - 'a' + 10);
            else if (c >= 'A' && c <= 'F') v |= unsigned(c - 'A' + 10);
            else fail();
        }
        return v;
    }
    std::string str() {
        if (!eat('"')) fail();
        std::string out;
        while (true) {
            if (i >= src.size()) fail();
            char c = src[i++];
            if (c == '"') return out;
            if (static_cast<unsigned char>(c) < 0x20) fail();
            if (c != '\\') { out += c; continue; }
            if (i >= src.size()) fail();
            char e = src[i++];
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
                    if (cp >= 0xD800 && cp < 0xDC00 && i + 1 < src.size() && src[i] == '\\' && src[i + 1] == 'u') {
                        i += 2;
                        unsigned lo = hex4();
                        cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                    }
                    utf8(out, cp);
                    break;
                }
                default: fail();
            }
        }
    }
    Json value() {
        ws();
        if (i >= src.size()) fail();
        Json j;
        char c = src[i];
        if (c == '{') {
            ++i;
            j.t = Json::T::Obj;
            if (eat('}')) return j;
            do {
                ws();
                std::string k = str();
                if (!eat(':')) fail();
                j.set(k, value());
            } while (eat(','));
            if (!eat('}')) fail();
        } else if (c == '[') {
            ++i;
            j.t = Json::T::Arr;
            if (eat(']')) return j;
            do j.a.push_back(value()); while (eat(','));
            if (!eat(']')) fail();
        } else if (c == '"') {
            j.t = Json::T::Str;
            j.s = str();
        } else if (c == 't') { lit("true"); j.t = Json::T::Bool; j.b = true; }
        else if (c == 'f') { lit("false"); j.t = Json::T::Bool; }
        else if (c == 'n') { lit("null"); }
        else {
            std::size_t start = i;
            if (src[i] == '-') ++i;
            while (i < src.size() && (std::isdigit(static_cast<unsigned char>(src[i])) || src[i] == '.' || src[i] == 'e' || src[i] == 'E' || src[i] == '+' || src[i] == '-')) ++i;
            if (start == i) fail();
            try { j.n = std::stod(src.substr(start, i - start)); } catch (...) { fail(); }
            j.t = Json::T::Num;
        }
        return j;
    }
};

// Throws std::runtime_error on malformed input or trailing garbage.
Json parseJson(const std::string& text) {
    JsonParser p{text};
    Json j = p.value();
    p.ws();
    if (p.i != text.size()) p.fail();
    return j;
}

void dumpTo(std::string& out, const Json& j) {
    switch (j.t) {
        case Json::T::Null: out += "null"; break;
        case Json::T::Bool: out += j.b ? "true" : "false"; break;
        case Json::T::Num: {
            if (j.n == static_cast<double>(static_cast<long long>(j.n)) && j.n > -1e15 && j.n < 1e15) out += std::to_string(static_cast<long long>(j.n));
            else { std::ostringstream os; os.precision(15); os << j.n; out += os.str(); }
            break;
        }
        case Json::T::Str: {
            out += '"';
            for (unsigned char c : j.s) {
                if (c == '"') out += "\\\"";
                else if (c == '\\') out += "\\\\";
                else if (c == '\n') out += "\\n";
                else if (c == '\r') out += "\\r";
                else if (c == '\t') out += "\\t";
                else if (c < 0x20) { char buf[8]; std::snprintf(buf, sizeof buf, "\\u%04x", c); out += buf; }
                else out += char(c);
            }
            out += '"';
            break;
        }
        case Json::T::Arr: {
            out += '[';
            for (std::size_t k = 0; k < j.a.size(); ++k) { if (k) out += ','; dumpTo(out, j.a[k]); }
            out += ']';
            break;
        }
        case Json::T::Obj: {
            out += '{';
            for (std::size_t k = 0; k < j.o.size(); ++k) {
                if (k) out += ',';
                dumpTo(out, Json::str(j.o[k].first));
                out += ':';
                dumpTo(out, j.o[k].second);
            }
            out += '}';
            break;
        }
    }
}
// Compact JSON text, object keys in insertion order, no spaces.
std::string dump(const Json& j) { std::string s; dumpTo(s, j); return s; }
// ---- end of provided JSON ----

struct Pending {
    std::string client;
    Json originalId;
};

int main() {
    std::vector<std::string> clients;
    std::map<long long, Pending> pending;                          // proxy id -> origin
    std::map<std::pair<std::string, std::string>, long long> byClient;   // (client, id json) -> proxy id
    std::set<long long> cancelled;
    long long nextId = 1;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string who;
        in >> who;
        std::string name;
        if (who == "client") in >> name;
        std::string text;
        std::getline(in, text);
        if (who == "client" && std::find(clients.begin(), clients.end(), name) == clients.end()) clients.push_back(name);
        Json m;
        bool ok = true;
        try { m = parseJson(text); } catch (const std::exception&) { ok = false; }
        if (who == "client") {
            if (!ok) {
                std::cout << "to " << name << R"( {"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}})" << '\n';
                continue;
            }
            const Json* id = m.get("id");
            const Json* method = m.get("method");
            if (id) {
                auto key = std::make_pair(name, dump(*id));
                if (byClient.count(key)) {
                    std::cout << "to " << name << R"( {"jsonrpc":"2.0","id":)" << dump(*id)
                              << R"(,"error":{"code":-32600,"message":"Duplicate request id"}})" << '\n';
                    continue;
                }
                long long pid = nextId++;
                pending[pid] = {name, *id};
                byClient[key] = pid;
                m.set("id", Json::num(static_cast<double>(pid)));
                std::cout << "to server " << dump(m) << '\n';
            } else if (method && method->t == Json::T::Str && method->s == "notifications/cancelled") {
                Json* params = nullptr;
                for (auto& kv : m.o)
                    if (kv.first == "params" && kv.second.t == Json::T::Obj) params = &kv.second;
                const Json* rid = params ? params->get("requestId") : nullptr;
                auto it = rid ? byClient.find({name, dump(*rid)}) : byClient.end();
                if (it == byClient.end()) {
                    std::cout << "drop cancel from " << name << " for unknown request " << (rid ? dump(*rid) : "null") << '\n';
                    continue;
                }
                long long pid = it->second;
                byClient.erase(it);
                pending.erase(pid);
                cancelled.insert(pid);
                params->set("requestId", Json::num(static_cast<double>(pid)));
                std::cout << "to server " << dump(m) << '\n';
            } else {
                std::cout << "to server " << dump(m) << '\n';
            }
        } else {
            if (!ok) continue;
            const Json* id = m.get("id");
            if (!id) {
                for (const auto& c : clients) std::cout << "to " << c << ' ' << dump(m) << '\n';
                continue;
            }
            long long pid = id->t == Json::T::Num ? static_cast<long long>(id->n) : -1;
            auto it = pending.find(pid);
            if (it == pending.end() || id->t != Json::T::Num) {
                std::cout << "drop response " << dump(*id) << (cancelled.count(pid) ? " (cancelled)" : " (unknown)") << '\n';
                continue;
            }
            Pending p = it->second;
            pending.erase(it);
            byClient.erase({p.client, dump(p.originalId)});
            m.set("id", p.originalId);
            std::cout << "to " << p.client << ' ' << dump(m) << '\n';
        }
    }
}
```

```hint
Keep two maps: proxy id -> (client, original id) for responses, and (client, original id as JSON text) ->
proxy id for duplicate detection and cancellation. Remove from both when a request completes.
```

```hint
`Json::set` replaces an existing key in place, so `m.set("id", ...)` keeps `id` where it was. To modify the
nested `params` object, find it in `m.o` and work on a reference to it.
```

```stdin
client lead {"jsonrpc":"2.0","id":1,"method":"tools/list"}
client coder {"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"read"}}
server {"jsonrpc":"2.0","id":2,"result":{"content":[]}}
server {"jsonrpc":"2.0","id":1,"result":{"tools":[]}}
server {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}
client lead {"jsonrpc":"2.0","id":1,"method":"ping"}
```

```expected
to server {"jsonrpc":"2.0","id":1,"method":"tools/list"}
to server {"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"read"}}
to coder {"jsonrpc":"2.0","id":1,"result":{"content":[]}}
to lead {"jsonrpc":"2.0","id":1,"result":{"tools":[]}}
to lead {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}
to coder {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}
to server {"jsonrpc":"2.0","id":3,"method":"ping"}
```

```stdin
client a {"jsonrpc":"2.0","id":"x","method":"slow/op"}
client a {"jsonrpc":"2.0","id":"x","method":"other"}
client a {"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":"x","reason":"user"}}
server {"jsonrpc":"2.0","id":1,"result":{}}
server {"jsonrpc":"2.0","id":99,"result":{}}
client a {"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":"x"}}
client a {"jsonrpc":"2.0","id":"x","method":"retry"}
```

```expected
to server {"jsonrpc":"2.0","id":1,"method":"slow/op"}
to a {"jsonrpc":"2.0","id":"x","error":{"code":-32600,"message":"Duplicate request id"}}
to server {"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":1,"reason":"user"}}
drop response 1 (cancelled)
drop response 99 (unknown)
drop cancel from a for unknown request "x"
to server {"jsonrpc":"2.0","id":2,"method":"retry"}
```

```stdin
client b not json
client c {"jsonrpc":"2.0","method":"notifications/initialized"}
server {"jsonrpc":"2.0","method":"notifications/message","params":{"level":"info"}}
client c {"jsonrpc":"2.0","id":7,"method":"a"}
client b {"jsonrpc":"2.0","id":7,"method":"b"}
server {"jsonrpc":"2.0","id":2,"error":{"code":-32601,"message":"Method not found"}}
server {"jsonrpc":"2.0","id":"1","result":{}}
server {"jsonrpc":"2.0","id":1,"result":{"ok":true}}
server {"jsonrpc":"2.0","id":1,"result":{"ok":true}}
```

```expected hidden
to b {"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}
to server {"jsonrpc":"2.0","method":"notifications/initialized"}
to b {"jsonrpc":"2.0","method":"notifications/message","params":{"level":"info"}}
to c {"jsonrpc":"2.0","method":"notifications/message","params":{"level":"info"}}
to server {"jsonrpc":"2.0","id":1,"method":"a"}
to server {"jsonrpc":"2.0","id":2,"method":"b"}
to b {"jsonrpc":"2.0","id":7,"error":{"code":-32601,"message":"Method not found"}}
drop response "1" (unknown)
to c {"jsonrpc":"2.0","id":7,"result":{"ok":true}}
drop response 1 (unknown)
```
:::

:::exercise Deadlock detection between agents {hard}
Agents block while waiting for replies from other agents. Maintain the **wait-for graph** and refuse any
wait that would close a cycle.

**Input:** one event per line, with times in non-decreasing order:

- `T wait A B`: agent `A` starts waiting for a reply from `B` (an agent may wait on several agents at once)
- `T reply B A`: `B` replies to `A`, ending `A`'s wait on `B`
- `T done A`: agent `A` finishes; it stops waiting on anyone, and anyone waiting on it will never get a reply

**Rules:**

- `wait`: if `A` already waits on `B`, print `t=T A already waits on B`. Otherwise, if `A == B` or there is a
  path of waits from `B` back to `A`, the new wait would deadlock: print `t=T deadlock: A -> B -> ... -> A`
  using the **shortest** such path, found by breadth-first search from `B` that visits each agent's
  targets in alphabetical order (for `A == B` the cycle is `A -> A`), then `t=T abort A -> B`, and do not
  add the wait. Otherwise add it and print `t=T A waits on B`.
- `reply`: if `A` waits on `B`, remove that wait and print `t=T B replied to A`, else `t=T stray reply B -> A`.
- `done`: print `t=T done A`, remove `A`'s own waits, then for every agent `X` waiting on `A`, in
  alphabetical order, print `t=T orphaned X (was waiting on A)` and remove that wait.

**Output:** those lines, then `blocked: X(on Y,Z) ...` listing every agent that still waits, alphabetically,
with its targets alphabetically, or `blocked: none`.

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
#include <algorithm>
#include <iostream>
#include <map>
#include <queue>
#include <set>
#include <sstream>
#include <string>
#include <vector>

std::map<std::string, std::set<std::string>> waits;   // A -> agents A waits on

// Shortest path from `from` to `to` along waits (alphabetical BFS), empty if none.
std::vector<std::string> path(const std::string& from, const std::string& to) {
    std::map<std::string, std::string> parent;
    std::queue<std::string> q;
    q.push(from);
    parent[from] = from;
    while (!q.empty()) {
        std::string cur = q.front();
        q.pop();
        if (cur == to) {
            std::vector<std::string> p{cur};
            while (p.back() != from) p.push_back(parent[p.back()]);
            std::reverse(p.begin(), p.end());
            return p;
        }
        for (const auto& next : waits[cur])
            if (!parent.count(next)) {
                parent[next] = cur;
                q.push(next);
            }
    }
    return {};
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string t, kind, a, b;
        if (!(in >> t >> kind >> a)) continue;
        in >> b;
        if (kind == "wait") {
            if (waits[a].count(b)) {
                std::cout << "t=" << t << ' ' << a << " already waits on " << b << '\n';
                continue;
            }
            std::vector<std::string> cycle;
            if (a == b) cycle = {a};
            else cycle = path(b, a);
            if (!cycle.empty()) {
                std::cout << "t=" << t << " deadlock: " << a;
                for (const auto& x : cycle) std::cout << " -> " << x;
                std::cout << "\nt=" << t << " abort " << a << " -> " << b << '\n';
                continue;
            }
            waits[a].insert(b);
            std::cout << "t=" << t << ' ' << a << " waits on " << b << '\n';
        } else if (kind == "reply") {   // "reply B A": a = B (replier), b = A (waiter)
            if (waits[b].erase(a)) std::cout << "t=" << t << ' ' << a << " replied to " << b << '\n';
            else std::cout << "t=" << t << " stray reply " << a << " -> " << b << '\n';
        } else if (kind == "done") {
            std::cout << "t=" << t << " done " << a << '\n';
            waits[a].clear();
            for (auto& [x, targets] : waits)
                if (targets.erase(a)) std::cout << "t=" << t << " orphaned " << x << " (was waiting on " << a << ")\n";
        }
    }
    std::cout << "blocked:";
    bool any = false;
    for (const auto& [x, targets] : waits) {
        if (targets.empty()) continue;
        any = true;
        std::cout << ' ' << x << "(on ";
        bool first = true;
        for (const auto& y : targets) {
            std::cout << (first ? "" : ",") << y;
            first = false;
        }
        std::cout << ')';
    }
    if (!any) std::cout << " none";
    std::cout << '\n';
}
```

```hint
The new wait `A -> B` closes a cycle exactly when `A` is reachable from `B`. Breadth-first search with a
parent map finds the shortest path, and iterating a `std::set` of targets gives the alphabetical order.
```

```hint
Careful with the argument order of `reply B A`: the replier comes first.
```

```stdin
1 wait lead researcher
2 wait researcher coder
3 wait coder lead
4 reply coder researcher
5 wait coder lead
6 wait lead coder
```

```expected
t=1 lead waits on researcher
t=2 researcher waits on coder
t=3 deadlock: coder -> lead -> researcher -> coder
t=3 abort coder -> lead
t=4 coder replied to researcher
t=5 coder waits on lead
t=6 deadlock: lead -> coder -> lead
t=6 abort lead -> coder
blocked: coder(on lead) lead(on researcher)
```

```stdin
1 wait a b
1 wait a c
2 wait b d
2 wait c d
3 wait d a
4 wait a b
5 reply x a
6 done d
7 wait e e
```

```expected
t=1 a waits on b
t=1 a waits on c
t=2 b waits on d
t=2 c waits on d
t=3 deadlock: d -> a -> b -> d
t=3 abort d -> a
t=4 a already waits on b
t=5 stray reply x -> a
t=6 done d
t=6 orphaned b (was waiting on d)
t=6 orphaned c (was waiting on d)
t=7 deadlock: e -> e
t=7 abort e -> e
blocked: a(on b,c)
```

```stdin
1 wait x y
2 wait y z
3 wait z w
4 wait w y
5 wait w x
6 reply y x
7 wait w x
```

```expected hidden
t=1 x waits on y
t=2 y waits on z
t=3 z waits on w
t=4 deadlock: w -> y -> z -> w
t=4 abort w -> y
t=5 deadlock: w -> x -> y -> z -> w
t=5 abort w -> x
t=6 y replied to x
t=7 w waits on x
blocked: w(on x) y(on z) z(on w)
```

```stdin
1 reply a b
```

```expected hidden
t=1 stray reply a -> b
blocked: none
```
:::

:::exercise Glob and grep tools {hard}
Implement the two read-only search tools every coding agent has, over an in-memory file tree.

**Input:** files, each introduced by `=== PATH` and followed by its content lines; then commands, each on a
line starting with `$ `:

- `$ glob PATTERN`: print `glob PATTERN: N files` and then the matching paths, sorted
- `$ grep GLOB REGEX`: search every file whose path matches `GLOB` for lines matching `REGEX` (ECMAScript
  syntax, matching anywhere in the line, as `std::regex_search` does). Print `PATH:LINE:TEXT` for each
  match (files sorted by path, lines in order, numbered from 1), then `N matches`. If `REGEX` is not a valid
  regular expression, print `grep: invalid regex` instead. The regex is everything after the glob and one
  space.

**Glob syntax.** Paths and patterns are split on `/` into segments. A pattern segment that is exactly `**`
matches zero or more whole path segments. In any other segment, `*` matches any run of characters
(possibly empty), `?` matches exactly one character, and `[...]` matches one character from a set, with
ranges like `a-z` and `!` right after `[` for negation (`[!0-9]`); a `[` with no closing `]` is a literal
`[`. Everything else matches itself. A path matches when the whole path matches the whole pattern.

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
#include <map>
#include <regex>
#include <sstream>
#include <string>
#include <vector>

std::vector<std::string> split(const std::string& s) {
    std::vector<std::string> out;
    std::stringstream ss(s);
    for (std::string part; std::getline(ss, part, '/');) out.push_back(part);
    return out;
}

// Match one character class starting at p[i] == '['. Sets `next` to the index after ']'.
bool matchClass(const std::string& p, std::size_t i, char c, std::size_t& next, bool& valid) {
    std::size_t j = i + 1;
    bool negate = j < p.size() && p[j] == '!';
    if (negate) ++j;
    std::size_t close = p.find(']', j);
    valid = close != std::string::npos;
    if (!valid) return false;
    bool hit = false;
    for (std::size_t k = j; k < close; ++k) {
        if (k + 2 < close && p[k + 1] == '-') {
            if (c >= p[k] && c <= p[k + 2]) hit = true;
            k += 2;
        } else if (p[k] == c) {
            hit = true;
        }
    }
    next = close + 1;
    return hit != negate;
}

bool matchSegment(const std::string& p, std::size_t pi, const std::string& s, std::size_t si) {
    while (pi < p.size()) {
        char c = p[pi];
        if (c == '*') {
            while (pi < p.size() && p[pi] == '*') ++pi;
            for (std::size_t k = si; k <= s.size(); ++k)
                if (matchSegment(p, pi, s, k)) return true;
            return false;
        }
        if (si >= s.size()) return false;
        if (c == '?') { ++pi; ++si; continue; }
        if (c == '[') {
            std::size_t next = 0;
            bool valid = false;
            bool hit = matchClass(p, pi, s[si], next, valid);
            if (valid) {
                if (!hit) return false;
                pi = next;
                ++si;
                continue;
            }
        }
        if (c != s[si]) return false;
        ++pi;
        ++si;
    }
    return si == s.size();
}

bool matchPath(const std::vector<std::string>& pat, std::size_t pi, const std::vector<std::string>& path, std::size_t si) {
    if (pi == pat.size()) return si == path.size();
    if (pat[pi] == "**") {
        for (std::size_t k = si; k <= path.size(); ++k)
            if (matchPath(pat, pi + 1, path, k)) return true;
        return false;
    }
    if (si == path.size() || !matchSegment(pat[pi], 0, path[si], 0)) return false;
    return matchPath(pat, pi + 1, path, si + 1);
}

bool glob(const std::string& pattern, const std::string& path) { return matchPath(split(pattern), 0, split(path), 0); }

int main() {
    std::map<std::string, std::vector<std::string>> files;
    std::vector<std::string> commands;
    std::string line, current;
    while (std::getline(std::cin, line)) {
        if (line.rfind("=== ", 0) == 0) {
            current = line.substr(4);
            files[current];
        } else if (line.rfind("$ ", 0) == 0) {
            commands.push_back(line.substr(2));
        } else if (!current.empty()) {
            files[current].push_back(line);
        }
    }
    for (const auto& cmd : commands) {
        if (cmd.rfind("glob ", 0) == 0) {
            std::string pattern = cmd.substr(5);
            std::vector<std::string> hits;
            for (const auto& [path, lines] : files)
                if (glob(pattern, path)) hits.push_back(path);
            std::cout << "glob " << pattern << ": " << hits.size() << " files\n";
            for (const auto& h : hits) std::cout << h << '\n';
        } else if (cmd.rfind("grep ", 0) == 0) {
            std::string rest = cmd.substr(5);
            auto space = rest.find(' ');
            std::string pattern = rest.substr(0, space);
            std::string expr = space == std::string::npos ? "" : rest.substr(space + 1);
            std::regex re;
            try {
                re = std::regex(expr, std::regex::ECMAScript);
            } catch (const std::regex_error&) {
                std::cout << "grep: invalid regex\n";
                continue;
            }
            int matches = 0;
            for (const auto& [path, lines] : files) {
                if (!glob(pattern, path)) continue;
                for (std::size_t i = 0; i < lines.size(); ++i)
                    if (std::regex_search(lines[i], re)) {
                        std::cout << path << ':' << i + 1 << ':' << lines[i] << '\n';
                        ++matches;
                    }
            }
            std::cout << matches << " matches\n";
        }
    }
}
```

```hint
Match in two layers: a recursive function over path *segments* that handles `**` by trying every possible
number of skipped segments, and a recursive function over *characters* within one segment for `*`, `?` and
`[...]`.
```

```hint
`*` inside a segment never crosses a `/`, because segments were split on `/` before matching.
```

```hint
Construct the `std::regex` inside a `try` block: an invalid pattern throws `std::regex_error`.
```

```stdin
=== README.md
# Demo
TODO: write docs
=== src/main.cpp
int main() {
    // TODO handle errors
    return run();
}
=== src/net/http.cpp
// retry with backoff
int retries = 3; // TODO tune
=== tests/test_http.cpp
TEST(http, retries) {}
$ glob **/*.cpp
$ glob src/*
$ glob *.md
$ grep ** TODO
$ grep src/** retr(y|ies)
```

```expected
glob **/*.cpp: 3 files
src/main.cpp
src/net/http.cpp
tests/test_http.cpp
glob src/*: 1 files
src/main.cpp
glob *.md: 1 files
README.md
README.md:2:TODO: write docs
src/main.cpp:2:    // TODO handle errors
src/net/http.cpp:2:int retries = 3; // TODO tune
3 matches
src/net/http.cpp:1:// retry with backoff
src/net/http.cpp:2:int retries = 3; // TODO tune
2 matches
```

```stdin
=== a1.txt
x
=== a2.txt
y
=== ab.txt
z
=== b/a3.txt
w
$ glob a?.txt
$ glob a[0-9].txt
$ glob a[!0-9].txt
$ glob **/a3.txt
$ glob **
$ grep ** (
```

```expected
glob a?.txt: 3 files
a1.txt
a2.txt
ab.txt
glob a[0-9].txt: 2 files
a1.txt
a2.txt
glob a[!0-9].txt: 1 files
ab.txt
glob **/a3.txt: 1 files
b/a3.txt
glob **: 4 files
a1.txt
a2.txt
ab.txt
b/a3.txt
grep: invalid regex
```

```stdin
=== [odd].txt
bracket
=== x/y/z/deep.cpp
deep
=== x/deep.cpp
shallow
$ glob [odd].txt
$ glob [odd*
$ glob x/**/deep.cpp
$ glob x/*/deep.cpp
$ grep x/** ^(deep|shallow)$
$ grep *.txt nothing
```

```expected hidden
glob [odd].txt: 0 files
glob [odd*: 1 files
[odd].txt
glob x/**/deep.cpp: 2 files
x/deep.cpp
x/y/z/deep.cpp
glob x/*/deep.cpp: 0 files
x/deep.cpp:1:shallow
x/y/z/deep.cpp:1:deep
2 matches
0 matches
```
:::

:::exercise Hooks and rules permission pipeline {hard}
Combine `PreToolUse`-style hooks with allow/ask/deny rules into one decision per tool call. (The semantics
here are fully specified for this exercise; real products document their own.)

**Input** lines, in any order (hooks and rules apply to calls that come after them):

- `hook MATCHER block SUBSTR REASON...`: decide **deny** if the input contains `SUBSTR`
- `hook MATCHER ask SUBSTR`: decide **ask** if the input contains `SUBSTR`
- `hook MATCHER approve PREFIX`: decide **allow** if the input starts with `PREFIX`
- `hook MATCHER rewrite OLD NEW`: replace every occurrence of `OLD` in the input with `NEW` (later hooks and
  the rules see the rewritten input); this hook makes no decision
- `rule allow|ask|deny TOOL PREFIX`: a permission rule matching calls to `TOOL` whose input starts with
  `PREFIX` (`*` as the prefix matches any input)
- `call TOOL INPUT...`

`MATCHER` is `*` or tool names separated by `|`. `SUBSTR`, `PREFIX`, `OLD` and `NEW` are single tokens;
inputs and reasons keep single spaces between words.

**Evaluation of a call:** run the matching hooks in order on the current input, collecting decisions. Then
the first of these that applies is the result:

1. a hook decided deny: `deny (hook N: REASON)` for the first such hook
2. a `deny` rule matches the final input: `deny (rule)`
3. a hook decided ask: `ask (hook N)` for the first such hook
4. a hook decided allow: `allow (hook N)` for the first such hook
5. an `ask` rule matches: `ask (rule)`; otherwise an `allow` rule matches: `allow (rule)`
6. nothing applies: `ask (default)`

Hooks are numbered from 1 in input order among all hooks. **Output:** one line per call:
`TOOL INPUT => DECISION` with the final input, and ` [rewritten]` appended if a rewrite changed it.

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
#include <sstream>
#include <string>
#include <vector>

struct Hook {
    std::vector<std::string> tools;   // empty = any
    std::string kind, a, b;           // b = NEW for rewrite, reason for block
};
struct Rule {
    std::string kind, tool, prefix;
};

std::string restOf(std::istringstream& in) {
    std::string out, w;
    while (in >> w) out += (out.empty() ? "" : " ") + w;
    return out;
}

std::string replaceAll(const std::string& s, const std::string& from, const std::string& to) {
    std::string out;
    std::size_t pos = 0;
    for (std::size_t p = s.find(from); p != std::string::npos; p = s.find(from, pos)) {
        out += s.substr(pos, p - pos) + to;
        pos = p + from.size();
    }
    return out + s.substr(pos);
}

int main() {
    std::vector<Hook> hooks;
    std::vector<Rule> rules;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string kind;
        if (!(in >> kind)) continue;
        if (kind == "hook") {
            std::string matcher;
            Hook h;
            in >> matcher >> h.kind >> h.a;
            if (h.kind == "rewrite") in >> h.b;
            else if (h.kind == "block") h.b = restOf(in);
            if (matcher != "*") {
                std::stringstream ms(matcher);
                for (std::string t; std::getline(ms, t, '|');) h.tools.push_back(t);
            }
            hooks.push_back(h);
        } else if (kind == "rule") {
            Rule r;
            in >> r.kind >> r.tool >> r.prefix;
            rules.push_back(r);
        } else if (kind == "call") {
            std::string tool;
            in >> tool;
            std::string original = restOf(in), input = original;
            int denyHook = 0, askHook = 0, allowHook = 0;
            std::string reason;
            for (std::size_t i = 0; i < hooks.size(); ++i) {
                const Hook& h = hooks[i];
                bool match = h.tools.empty();
                for (const auto& t : h.tools) match = match || t == tool;
                if (!match) continue;
                int n = static_cast<int>(i) + 1;
                if (h.kind == "rewrite") input = replaceAll(input, h.a, h.b);
                else if (h.kind == "block" && input.find(h.a) != std::string::npos && !denyHook) { denyHook = n; reason = h.b; }
                else if (h.kind == "ask" && input.find(h.a) != std::string::npos && !askHook) askHook = n;
                else if (h.kind == "approve" && input.rfind(h.a, 0) == 0 && !allowHook) allowHook = n;
            }
            auto ruleMatches = [&](const std::string& k) {
                for (const Rule& r : rules)
                    if (r.kind == k && r.tool == tool && (r.prefix == "*" || input.rfind(r.prefix, 0) == 0)) return true;
                return false;
            };
            std::string decision;
            if (denyHook) decision = "deny (hook " + std::to_string(denyHook) + ": " + reason + ")";
            else if (ruleMatches("deny")) decision = "deny (rule)";
            else if (askHook) decision = "ask (hook " + std::to_string(askHook) + ")";
            else if (allowHook) decision = "allow (hook " + std::to_string(allowHook) + ")";
            else if (ruleMatches("ask")) decision = "ask (rule)";
            else if (ruleMatches("allow")) decision = "allow (rule)";
            else decision = "ask (default)";
            std::cout << tool << ' ' << input << " => " << decision << (input != original ? " [rewritten]" : "") << '\n';
        }
    }
}
```

```hint
Run the hooks first and only record *which* hook first decided each of deny, ask and allow; then apply the
six-step precedence once, at the end.
```

```hint
Deny rules are checked against the **rewritten** input, so a rewrite hook can't be used to sneak a command
past a deny rule, and it can turn a safe-looking command into one that a rule denies.
```

```stdin
rule allow Bash npm
rule deny Bash rm
rule ask Bash git
hook Bash block --force Force pushes are not allowed
hook Bash approve npm
hook Bash|Write ask .env
call Bash npm test
call Bash git push --force
call Bash git status
call Bash rm -rf build
call Bash npm run build .env
call Read src/main.cpp
call Write .env SECRET=1
```

```expected
Bash npm test => allow (hook 2)
Bash git push --force => deny (hook 1: Force pushes are not allowed)
Bash git status => ask (rule)
Bash rm -rf build => deny (rule)
Bash npm run build .env => ask (hook 3)
Read src/main.cpp => ask (default)
Write .env SECRET=1 => ask (hook 3)
```

```stdin
hook Bash rewrite python python3
rule deny Bash python3
call Bash python script.py
hook * approve ls
call Bash ls -la
rule ask Bash ls
call Bash ls -la
call Grep ls
```

```expected
Bash python3 script.py => deny (rule) [rewritten]
Bash ls -la => allow (hook 2)
Bash ls -la => allow (hook 2)
Grep ls => allow (hook 2)
```

```stdin
hook * rewrite a b
hook * block bb double b
hook Edit ask b
call Edit aa
call Edit c
rule allow Edit *
call Edit c
call Edit ab
```

```expected hidden
Edit bb => deny (hook 2: double b) [rewritten]
Edit c => ask (default)
Edit c => allow (rule)
Edit bb => deny (hook 2: double b) [rewritten]
```
:::
