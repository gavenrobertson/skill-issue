---
title: Building an MCP Server and Client
summary: The structure of a stdio MCP server (read loop, dispatch, tool registry, argument validation, clean stdout), testing it against a scripted client, and the host side - aggregating many servers' tools with namespacing, conflicts and routing.
---

An MCP server over stdio is a surprisingly small program: read a line, parse it, dispatch on the method,
write one line back. Everything interesting is in the details the previous lesson listed: lifecycle state,
the difference between protocol errors and tool errors, and never writing junk to stdout.

## Anatomy of a stdio server

```cpp
// Sketch of the structure (the full program is a challenge at the end of this module).
struct Tool {
    std::string description;
    Json inputSchema;
    std::function<Json(const Json& args)> run;   // returns a CallToolResult
};

int main() {
    std::map<std::string, Tool> tools = makeTools();
    std::string state = "new";                  // new -> initializing -> ready
    std::string line;
    while (std::getline(std::cin, line)) {      // one JSON-RPC message per line
        Json msg;
        try { msg = parseJson(line); }
        catch (...) { send(errorResponse(Json(), -32700, "Parse error")); continue; }

        const Json* id = msg.get("id");
        if (!id) { handleNotification(msg, state); continue; }   // never answer notifications

        try { send(dispatch(msg, state, tools)); }               // exactly one response per request
        catch (const std::exception& e) {
            std::cerr << "internal error: " << e.what() << '\n'; // logs go to stderr
            send(errorResponse(*id, -32603, "Internal error"));
        }
    }
}

void send(const Json& response) {
    std::cout << dump(response) << '\n' << std::flush;           // one line, flushed immediately
}
```

Points that bite people:

- **Flush after every message.** stdout is buffered when it's a pipe. Without a flush the client waits
  forever for a response that is sitting in your buffer.
- **Never print anything else to stdout.** Debug output goes to `std::cerr`. One stray line and the client
  fails to parse the stream.
- **One response per request, none per notification.** Even when a handler throws, answer with an error.
- **Validate arguments against the tool's `inputSchema`** before running it (your JSON-Schema validator from
  module 2). An unknown tool name is a protocol error (`-32602`). For arguments that fail validation, recent
  spec revisions lean towards returning a tool execution error (`isError: true`) so the model sees the
  message and can fix its call; check the revision you target and be consistent.
- **Catch tool failures and return them as `isError: true` results**, with a message written for the model
  ("ticket 999 not found; use search_tickets to find ids") rather than a stack trace.

You rarely write the framing by hand in production. The official SDKs (TypeScript, Python, and others) do
it for you; in Python a whole server can be this short:

```python
from mcp.server.fastmcp import FastMCP

mcp = FastMCP("tickets")

@mcp.tool()
def search_tickets(query: str, limit: int = 5) -> str:
    """Search tickets by text. Call this before creating a ticket to avoid duplicates."""
    return "\n".join(t.title for t in db.search(query)[:limit])

if __name__ == "__main__":
    mcp.run()   # stdio transport by default
```

The SDK derives the `inputSchema` from the type hints and the description from the docstring. Knowing what
it does underneath is what lets you debug it.

## Testing a server

A stdio server is a pure function from input lines to output lines, which makes it very easy to test: write
a **scripted client** (a file of requests), pipe it in, and compare the output with a golden file. That is
exactly how the exercises here are graded. For interactive poking, the MCP project provides an inspector
tool that connects to a server and lets you call its tools by hand.

## The host side: aggregating many servers

A host connected to several servers has to present **one** tool list to the model. That takes four jobs.

**1. Namespace the names.** Two servers can both have a tool called `search`. Claude Code solves this by
prefixing: `mcp__<server>__<tool>`, e.g. `mcp__github__create_issue`. The prefix also tells the router where
to send a call.

**2. Respect the model API's naming rules.** The Claude API requires tool names to match
`^[a-zA-Z0-9_-]{1,64}$`. A server called `my.server` or a tool called `create issue` must be
**sanitised** (replace disallowed characters, e.g. with `_`), and names that end up too long must be
skipped or shortened deterministically.

**3. Handle conflicts.** Sanitising can make two different tools collide (`a.b` and `a_b` both become `a_b`).
Pick a deterministic rule (first registered wins), and **log the conflict** rather than silently dropping a
tool or, worse, routing calls to the wrong one.

**4. Keep the catalog fresh.** On `notifications/tools/list_changed`, re-fetch that server's list and
replace its entries. When a server disconnects, remove its tools so the model can't call a dead endpoint.

When the model calls a tool, the router looks the namespaced name up, sends `tools/call` with the
**original** tool name to the owning server, and converts the result into a tool result for the model,
mapping `isError` to the API's `is_error`:

```json
{"type": "tool_result", "tool_use_id": "toolu_01A...", "is_error": false,
 "content": [{"type": "text", "text": "2 tickets: #481 Login times out, #502 SSO timeout"}]}
```

```cpp run
#include <iostream>
#include <string>

// Build a model-facing tool name from an MCP server name and tool name.
std::string sanitize(const std::string& s) {
    std::string out;
    for (char c : s) {
        bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-';
        out += ok ? c : '_';
    }
    return out;
}

std::string namespaced(const std::string& server, const std::string& tool) {
    return "mcp__" + sanitize(server) + "__" + sanitize(tool);
}

int main() {
    std::cout << namespaced("github", "create_issue") << '\n';
    std::cout << namespaced("my.tickets", "search tickets") << '\n';
    std::cout << namespaced("a.b", "x") << " vs " << namespaced("a_b", "x") << "  (collision!)\n";
}
```

```output
mcp__github__create_issue
mcp__my_tickets__search_tickets
mcp__a_b__x vs mcp__a_b__x  (collision!)
```

:::quiz
Your stdio MCP server works when you type requests into it by hand but hangs when a host launches it. What
is the most likely cause?

- [ ] The host uses a different JSON library
- [x] Responses are not flushed, so they sit in stdout's buffer when stdout is a pipe
- [ ] The server must use Streamable HTTP when launched by a host
- [ ] Notifications need responses

A terminal is line-buffered; a pipe is fully buffered. Flush after every message (`std::flush` or
`std::endl`).
:::

:::exercise Paginate tools/list {medium}
Serve `tools/list` with cursor-based pagination.

**Input:** the first line is `page_size P` (`P >= 1`). Then lines `tool NAME DESCRIPTION...`, then a line
`---`, then one JSON-RPC message per line. (This server skips the lifecycle so you can focus on paging.)

**Behaviour:**

- `tools/list` with no `params` or no `cursor`: the first page. With a `cursor`: it must be a string of
  decimal digits encoding a start index `S` with `0 < S < N` (`N` = number of tools), otherwise answer error
  `-32602` `"Invalid cursor"`.
- A page holds up to `P` tools from index `S`. The result is
  `{"tools":[{"name":...,"description":...,"inputSchema":{"type":"object"}},...]}` plus
  `"nextCursor":"K"` (after `tools`) when tools remain, where `K` is the index of the next tool.
- Any other request: error `-32601` `"Method not found"`. Notifications get no response.

Responses are compact JSON lines: `{"jsonrpc":"2.0","id":ID,"result":...}` or
`{"jsonrpc":"2.0","id":ID,"error":{"code":C,"message":M}}`. Descriptions keep single spaces between words.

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
    std::getline(std::cin, line);   // page_size P
    // read tools until "---", then answer requests
}
```

```cpp solution
#include <algorithm>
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

std::string reply(const Json& id, const char* key, const Json& value) {
    Json r = Json::object();
    r.set("jsonrpc", Json::str("2.0"));
    r.set("id", id);
    r.set(key, value);
    return dump(r);
}

Json err(int code, const std::string& message) {
    Json e = Json::object();
    e.set("code", Json::num(code));
    e.set("message", Json::str(message));
    return e;
}

int main() {
    std::string line, word;
    std::getline(std::cin, line);
    std::size_t pageSize = 1;
    std::istringstream(line) >> word >> pageSize;
    std::vector<std::pair<std::string, std::string>> tools;
    while (std::getline(std::cin, line) && line != "---") {
        std::istringstream in(line);
        std::string name, desc, w;
        if (!(in >> word >> name)) continue;
        while (in >> w) desc += (desc.empty() ? "" : " ") + w;
        tools.emplace_back(name, desc);
    }
    while (std::getline(std::cin, line)) {
        Json m;
        try { m = parseJson(line); } catch (const std::exception&) { continue; }
        const Json* id = m.get("id");
        const Json* method = m.get("method");
        if (!id || !method || method->t != Json::T::Str) continue;
        if (method->s != "tools/list") {
            std::cout << reply(*id, "error", err(-32601, "Method not found")) << '\n';
            continue;
        }
        std::size_t start = 0;
        const Json* params = m.get("params");
        const Json* cursor = params && params->t == Json::T::Obj ? params->get("cursor") : nullptr;
        if (cursor) {
            bool ok = cursor->t == Json::T::Str && !cursor->s.empty() && cursor->s.size() < 10;
            for (char c : cursor->s) ok = ok && std::isdigit(static_cast<unsigned char>(c));
            if (ok) start = std::stoul(cursor->s);
            if (!ok || start == 0 || start >= tools.size()) {
                std::cout << reply(*id, "error", err(-32602, "Invalid cursor")) << '\n';
                continue;
            }
        }
        Json list = Json::array();
        std::size_t end = std::min(tools.size(), start + pageSize);
        for (std::size_t i = start; i < end; ++i) {
            Json t = Json::object();
            t.set("name", Json::str(tools[i].first));
            t.set("description", Json::str(tools[i].second));
            Json schema = Json::object();
            schema.set("type", Json::str("object"));
            t.set("inputSchema", schema);
            list.a.push_back(t);
        }
        Json result = Json::object();
        result.set("tools", list);
        if (end < tools.size()) result.set("nextCursor", Json::str(std::to_string(end)));
        std::cout << reply(*id, "result", result) << '\n';
    }
}
```

```hint
The cursor is just the index of the next tool, as a string. Validate it fully (string, digits only, in
range) before using it; clients are supposed to treat cursors as opaque, but servers must not trust them.
```

```hint
Build the page with `Json::array()` and `push_back` into its `a` member; add `nextCursor` only when
`end < N`.
```

```stdin
page_size 2
tool search_tickets Search tickets by text
tool get_ticket Fetch one ticket by id
tool create_ticket Create a new ticket
---
{"jsonrpc":"2.0","id":1,"method":"tools/list"}
{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{"cursor":"2"}}
{"jsonrpc":"2.0","id":3,"method":"tools/list","params":{"cursor":"7"}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_ticket"}}
```

```expected
{"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"search_tickets","description":"Search tickets by text","inputSchema":{"type":"object"}},{"name":"get_ticket","description":"Fetch one ticket by id","inputSchema":{"type":"object"}}],"nextCursor":"2"}}
{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"create_ticket","description":"Create a new ticket","inputSchema":{"type":"object"}}]}}
{"jsonrpc":"2.0","id":3,"error":{"code":-32602,"message":"Invalid cursor"}}
{"jsonrpc":"2.0","id":4,"error":{"code":-32601,"message":"Method not found"}}
```

```stdin
page_size 5
---
{"jsonrpc":"2.0","id":"x","method":"tools/list","params":{}}
{"jsonrpc":"2.0","id":"y","method":"tools/list","params":{"cursor":"0"}}
```

```expected
{"jsonrpc":"2.0","id":"x","result":{"tools":[]}}
{"jsonrpc":"2.0","id":"y","error":{"code":-32602,"message":"Invalid cursor"}}
```

```stdin
page_size 1
tool a first
tool b second
---
{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"cursor":"1"}}
{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{"cursor":1}}
{"jsonrpc":"2.0","id":3,"method":"tools/list","params":{"cursor":"-1"}}
{"jsonrpc":"2.0","id":4,"method":"tools/list","params":{"cursor":""}}
{"jsonrpc":"2.0","id":5,"method":"tools/list"}
```

```expected hidden
{"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"b","description":"second","inputSchema":{"type":"object"}}]}}
{"jsonrpc":"2.0","id":2,"error":{"code":-32602,"message":"Invalid cursor"}}
{"jsonrpc":"2.0","id":3,"error":{"code":-32602,"message":"Invalid cursor"}}
{"jsonrpc":"2.0","id":4,"error":{"code":-32602,"message":"Invalid cursor"}}
{"jsonrpc":"2.0","id":5,"result":{"tools":[{"name":"a","description":"first","inputSchema":{"type":"object"}}],"nextCursor":"1"}}
```
:::

:::exercise Client-side tool aggregator {hard}
Write the host-side catalog that merges several MCP servers' tools into one namespaced list and routes the
model's calls.

**Input:** one JSON object per line. Unparseable lines and objects matching none of the forms below print
`error: bad message`.

- `{"server":S,"tools":[{"name":T,"description":D},...]}`: (re)register server `S`. First remove every catalog
  entry owned by `S`. Then, for each tool in order, build `FULL = "mcp__" + sanitize(S) + "__" + sanitize(T)`,
  where `sanitize` replaces every character outside `A-Z a-z 0-9 _ -` with `_`.
  - if `FULL` is longer than 64 characters: print `skip S/T: name too long`
  - else if `FULL` is already in the catalog: print `conflict: FULL from S/T ignored (owned by S2/T2)`
  - else add it, owned by `S/T`. A missing `description` becomes `(no description)`.

  Then print `registered S: N tools` with the number added.
- `{"remove":S}`: remove `S`'s entries and print `removed S: N tools`.
- `{"call":FULL,"arguments":{...}}`: print `route FULL -> S/T ARGS` with `ARGS` the compact JSON of
  `arguments` (`{}` if absent), or `error: unknown tool FULL`.
- `{"list":true}`: print `catalog (N):` and then one line per entry, sorted by `FULL`:
  `- FULL: DESCRIPTION`.

`S` and `T` in messages are printed exactly as the server sent them (unsanitised).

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
#include <map>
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

struct Entry {
    std::string server, tool, description;
};

std::string sanitize(const std::string& s) {
    std::string out;
    for (char c : s) out += (std::isalnum(static_cast<unsigned char>(c)) || c == '_' || c == '-') ? c : '_';
    return out;
}

int removeServer(std::map<std::string, Entry>& catalog, const std::string& server) {
    int n = 0;
    for (auto it = catalog.begin(); it != catalog.end();) {
        if (it->second.server == server) {
            it = catalog.erase(it);
            ++n;
        } else {
            ++it;
        }
    }
    return n;
}

int main() {
    std::map<std::string, Entry> catalog;   // FULL -> owner
    std::string line;
    while (std::getline(std::cin, line)) {
        Json m;
        try { m = parseJson(line); } catch (const std::exception&) { std::cout << "error: bad message\n"; continue; }
        if (m.t != Json::T::Obj) { std::cout << "error: bad message\n"; continue; }
        const Json* server = m.get("server");
        const Json* tools = m.get("tools");
        const Json* remove = m.get("remove");
        const Json* call = m.get("call");
        const Json* list = m.get("list");
        if (server && server->t == Json::T::Str && tools && tools->t == Json::T::Arr) {
            const std::string& s = server->s;
            removeServer(catalog, s);
            int added = 0;
            for (const Json& t : tools->a) {
                const Json* name = t.t == Json::T::Obj ? t.get("name") : nullptr;
                if (!name || name->t != Json::T::Str) continue;
                const Json* desc = t.get("description");
                std::string full = "mcp__" + sanitize(s) + "__" + sanitize(name->s);
                if (full.size() > 64) {
                    std::cout << "skip " << s << '/' << name->s << ": name too long\n";
                } else if (auto it = catalog.find(full); it != catalog.end()) {
                    std::cout << "conflict: " << full << " from " << s << '/' << name->s << " ignored (owned by "
                              << it->second.server << '/' << it->second.tool << ")\n";
                } else {
                    catalog[full] = {s, name->s, desc && desc->t == Json::T::Str ? desc->s : "(no description)"};
                    ++added;
                }
            }
            std::cout << "registered " << s << ": " << added << " tools\n";
        } else if (remove && remove->t == Json::T::Str) {
            std::cout << "removed " << remove->s << ": " << removeServer(catalog, remove->s) << " tools\n";
        } else if (call && call->t == Json::T::Str) {
            auto it = catalog.find(call->s);
            if (it == catalog.end()) {
                std::cout << "error: unknown tool " << call->s << '\n';
                continue;
            }
            const Json* args = m.get("arguments");
            std::cout << "route " << call->s << " -> " << it->second.server << '/' << it->second.tool << ' '
                      << (args ? dump(*args) : std::string("{}")) << '\n';
        } else if (list) {
            std::cout << "catalog (" << catalog.size() << "):\n";
            for (const auto& [full, e] : catalog) std::cout << "- " << full << ": " << e.description << '\n';
        } else {
            std::cout << "error: bad message\n";
        }
    }
}
```

```hint
A `std::map<std::string, Entry>` keyed by the namespaced name gives you conflict detection (`find`), routing
and the sorted listing for free. Each entry remembers its server and original tool name.
```

```hint
Re-registering a server must first delete that server's old entries, otherwise its own tools would conflict
with themselves. Conflicts are checked against everything else, including tools added earlier in the same
list.
```

```stdin
{"server":"github","tools":[{"name":"create_issue","description":"Open an issue"},{"name":"search","description":"Search code"}]}
{"server":"tickets","tools":[{"name":"search","description":"Search tickets"}]}
{"list":true}
{"call":"mcp__tickets__search","arguments":{"query":"login"}}
{"call":"mcp__jira__search"}
{"server":"github","tools":[{"name":"search","description":"Search code v2"}]}
{"call":"mcp__github__create_issue","arguments":{}}
{"list":true}
```

```expected
registered github: 2 tools
registered tickets: 1 tools
catalog (3):
- mcp__github__create_issue: Open an issue
- mcp__github__search: Search code
- mcp__tickets__search: Search tickets
route mcp__tickets__search -> tickets/search {"query":"login"}
error: unknown tool mcp__jira__search
registered github: 1 tools
error: unknown tool mcp__github__create_issue
catalog (2):
- mcp__github__search: Search code v2
- mcp__tickets__search: Search tickets
```

```stdin
{"server":"my.tools","tools":[{"name":"a.b"},{"name":"a_b","description":"second"},{"name":"run it"}]}
{"server":"my_tools","tools":[{"name":"a_b","description":"other server"}]}
{"server":"x","tools":[{"name":"this_tool_name_is_definitely_far_too_long_for_the_api_limit"},{"name":"ok"}]}
{"list":true}
```

```expected
conflict: mcp__my_tools__a_b from my.tools/a_b ignored (owned by my.tools/a.b)
registered my.tools: 2 tools
conflict: mcp__my_tools__a_b from my_tools/a_b ignored (owned by my.tools/a.b)
registered my_tools: 0 tools
skip x/this_tool_name_is_definitely_far_too_long_for_the_api_limit: name too long
registered x: 1 tools
catalog (3):
- mcp__my_tools__a_b: (no description)
- mcp__my_tools__run_it: (no description)
- mcp__x__ok: (no description)
```

```stdin
{"remove":"ghost"}
{"server":"s","tools":[]}
{"server":"s","tools":[{"name":"t","description":"d"}]}
{"call":"mcp__s__t","arguments":{"n":1,"tags":["a","b"]}}
{"remove":"s"}
{"call":"mcp__s__t"}
[1,2]
{"hello":"world"}
oops
{"list":true}
```

```expected hidden
removed ghost: 0 tools
registered s: 0 tools
registered s: 1 tools
route mcp__s__t -> s/t {"n":1,"tags":["a","b"]}
removed s: 1 tools
error: unknown tool mcp__s__t
error: bad message
error: bad message
error: bad message
catalog (0):
```
:::
