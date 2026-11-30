---
title: "MCP: The Model Context Protocol"
summary: How MCP connects agents to tools and data - hosts, clients and servers, JSON-RPC 2.0 framing, the initialize handshake and capability negotiation, tools, resources and prompts, error codes, and the stdio and Streamable HTTP transports.
---

Every agent needs tools, and every team ends up writing the same integrations (GitHub, a database, the
file system, a ticket tracker) for every agent framework. The **Model Context Protocol (MCP)** is an open
standard that fixes this: an integration is written once as an **MCP server**, and any MCP-capable
application can use it. Claude Code, Claude Desktop, IDEs and many agent frameworks speak it.

The specification lives at [modelcontextprotocol.io](https://modelcontextprotocol.io). It is versioned by
date (for example `2025-06-18`) and still evolving, so check the current revision before relying on a detail.
This lesson teaches the stable core.

## Hosts, clients and servers

- The **host** is the application the user runs: Claude Code, a desktop app, your own agent.
- The host creates one **client** per server connection. A client speaks the protocol to exactly one
  server.
- A **server** exposes capabilities: **tools** the model can call, **resources** the application can read,
  and **prompts** the user can invoke. It might be a local process (a filesystem server) or a remote
  service (a hosted GitHub server).

```text
host (e.g. Claude Code)
 ├── client ──► server "github"      (remote, Streamable HTTP)
 ├── client ──► server "postgres"    (local process, stdio)
 └── client ──► server "filesystem"  (local process, stdio)
```

## JSON-RPC 2.0 framing

Every MCP message is a [JSON-RPC 2.0](https://www.jsonrpc.org/specification) message. There are exactly
three kinds:

```json
{"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
{"jsonrpc": "2.0", "id": 1, "result": {"tools": []}}
{"jsonrpc": "2.0", "method": "notifications/initialized"}
```

- A **request** has `jsonrpc: "2.0"`, an `id`, a `method` and optional `params`. In MCP the id is a string
  or an integer, never `null`, and a sender never reuses an id within a session.
- A **response** has the same `id` and **exactly one** of `result` or `error`.
- A **notification** has a `method` but **no `id`**, and it never gets a response. That is how you tell them
  apart: the presence of `id`.

An error response carries an `error` object with an integer `code`, a string `message` and optional `data`:

```json
{"jsonrpc": "2.0", "id": 7, "error": {"code": -32601, "message": "Method not found"}}
```

| Code | Name | Meaning |
| --- | --- | --- |
| -32700 | Parse error | the text was not valid JSON (the response `id` is `null`, since it couldn't be read) |
| -32600 | Invalid Request | valid JSON, but not a valid request object (or not valid right now) |
| -32601 | Method not found | the method doesn't exist or isn't available |
| -32602 | Invalid params | wrong or missing parameters, e.g. an unknown tool name |
| -32603 | Internal error | the server failed while handling it |
| -32000 to -32099 | server errors | reserved for implementation-defined errors; MCP itself uses some (e.g. -32002 for "resource not found") |

> **Note:** JSON-RPC also defines *batches* (an array of messages). The 2025-06-18 revision of MCP removed
> batch support, so each message is a single JSON object.

## Lifecycle: initialize, initialized, operate

A connection starts with a handshake that agrees on a protocol version and on **capabilities**:

```json
{"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
  "protocolVersion": "2025-06-18",
  "capabilities": {"roots": {"listChanged": true}, "sampling": {}},
  "clientInfo": {"name": "my-agent", "version": "0.3.0"}}}
```

```json
{"jsonrpc": "2.0", "id": 1, "result": {
  "protocolVersion": "2025-06-18",
  "capabilities": {"tools": {"listChanged": true}, "resources": {"subscribe": true}, "logging": {}},
  "serverInfo": {"name": "tickets", "version": "2.1.0"},
  "instructions": "Use search_tickets before creating a ticket."}}
```

```json
{"jsonrpc": "2.0", "method": "notifications/initialized"}
```

1. The client sends `initialize` with the newest protocol version it supports, its capabilities and its
   `clientInfo`.
2. The server answers with a version: the same one if it supports it, otherwise another version it does
   support (normally its newest). If the client can't speak that version, it disconnects.
3. The client sends the `notifications/initialized` notification. Now normal operation begins.

Until the handshake completes, neither side should send requests other than `ping` (which is answered with
an empty result `{}`); the server may also send logging notifications. **Capabilities** declare which optional features each side has. A server that didn't
declare `tools` must not be asked for `tools/list`; a server that declared `tools.listChanged` may send
`notifications/tools/list_changed` when its tool set changes, and the client should re-fetch the list.
Client capabilities include `roots` (which directories the server may work in), `sampling` (the server may
ask the host's model for a completion) and `elicitation` (the server may ask the user for input).

## Tools: model-controlled actions

```json
{"jsonrpc": "2.0", "id": 2, "method": "tools/list"}
```

```json
{"jsonrpc": "2.0", "id": 2, "result": {"tools": [{
  "name": "search_tickets",
  "description": "Search tickets by text. Call this before creating a ticket to avoid duplicates.",
  "inputSchema": {"type": "object",
                  "properties": {"query": {"type": "string"}, "limit": {"type": "integer"}},
                  "required": ["query"]},
  "annotations": {"readOnlyHint": true}}],
  "nextCursor": "page-2"}}
```

A tool definition has a `name`, a `description` (which the model reads to decide when to call it), an
`inputSchema` (JSON Schema for the arguments) and optional `annotations` such as `readOnlyHint` or
`destructiveHint`. Long lists are **paginated**: if `nextCursor` is present, call `tools/list` again with
`{"cursor": "page-2"}`. Cursors are opaque strings; don't parse them.

The host turns these definitions into tools for the model (Claude Code names them
`mcp__<server>__<tool>`). When the model calls one, the client sends:

```json
{"jsonrpc": "2.0", "id": 3, "method": "tools/call",
 "params": {"name": "search_tickets", "arguments": {"query": "login timeout"}}}
```

```json
{"jsonrpc": "2.0", "id": 3, "result": {
  "content": [{"type": "text", "text": "2 tickets: #481 Login times out, #502 SSO timeout"}],
  "isError": false}}
```

The result's `content` is a list of blocks (`text`, `image`, `audio`, links to or embedded resources), and a
tool can also return machine-readable `structuredContent`. There are **two kinds of failure**, and keeping
them apart matters:

- **Protocol errors** (a JSON-RPC `error`): the request itself was wrong, such as an unknown tool name
  (-32602) or an unknown method. These usually indicate a bug in the host.
- **Tool execution errors** (a normal `result` with `isError: true` and the error text in `content`): the
  tool ran and failed ("ticket #999 does not exist", "API rate limit exceeded"). These go back to the model
  as a tool result, so it can read the error and try something else.

## Resources: application-controlled data

Resources are data identified by a URI that the **application** decides to read and put into context
(files, database rows, API objects):

```json
{"jsonrpc": "2.0", "id": 4, "method": "resources/list"}
{"jsonrpc": "2.0", "id": 4, "result": {"resources": [
  {"uri": "tickets://481", "name": "Ticket 481", "mimeType": "text/markdown"}]}}
{"jsonrpc": "2.0", "id": 5, "method": "resources/read", "params": {"uri": "tickets://481"}}
{"jsonrpc": "2.0", "id": 5, "result": {"contents": [
  {"uri": "tickets://481", "mimeType": "text/markdown", "text": "# Login times out\n..."}]}}
```

Servers can also offer URI templates (`resources/templates/list`) and, with the `subscribe` capability,
notify the client when a resource changes.

## Prompts: user-controlled templates

Prompts are reusable message templates the **user** picks explicitly (they often show up as slash commands):
`prompts/list` returns names, descriptions and arguments, and `prompts/get` with `{"name": ..., "arguments":
{...}}` returns ready-to-send `messages`.

| Primitive | Who decides to use it | Example |
| --- | --- | --- |
| Tools | the model | `create_ticket`, `run_query` |
| Resources | the application | a file, a ticket, a schema |
| Prompts | the user | "/summarize-ticket 481" |

## Transports

**stdio.** The host launches the server as a subprocess and talks to it over its standard input and
output. Each message is one JSON object on **one line** (newline-delimited, so a message must not contain
a raw newline; newlines inside strings are escaped as `\n`). The server may write logs to **stderr**, and it
must never print anything to stdout that isn't a protocol message: a stray debug `printf` corrupts the
stream.

**Streamable HTTP.** For remote servers. The server exposes one HTTP endpoint. The client POSTs each
message to it; for a request, the server answers either with a single JSON response or with a
`text/event-stream` (SSE) stream that can carry several messages (progress notifications, then the result).
The server may assign a session id in an `Mcp-Session-Id` header that the client sends back on later
requests. Remote servers typically require OAuth-based authorization. (This replaced an older "HTTP+SSE"
transport.)

## MCP in Claude's products

- **Claude Code** connects to local and remote servers you add with `claude mcp add` or a project
  `.mcp.json` file; their tools appear as `mcp__<server>__<tool>` and can be targeted by permission rules.
- The **Claude API** has an MCP connector (a beta feature) that lets the API itself connect to a remote MCP
  server and expose its tools to the model in a Messages request.
- **Claude Managed Agents** agents can list MCP servers in their configuration, with credentials kept in a
  vault rather than in the agent definition.

Details such as beta header names change; see [platform.claude.com/docs](https://platform.claude.com/docs)
and [code.claude.com/docs](https://code.claude.com/docs).

> **Warning:** An MCP server is code (or a service) you are trusting. Its tool descriptions go straight
> into your model's context and its results are untrusted input. Module 7 covers what that means.

## The JSON helper used in these exercises

The exercises in this module give you a compact JSON library in the starter so you can focus on the
protocol. Its interface:

```cpp
Json j = parseJson(line);          // throws std::runtime_error on malformed JSON
j.t                                // Json::T::Null, Bool, Num, Str, Arr or Obj
j.b, j.n, j.s, j.a, j.o            // bool, double, string, vector<Json>, vector<pair<string, Json>>
const Json* p = j.get("method");   // object member or nullptr
Json r = Json::object();           // also Json::str(...), Json::num(...), Json::boolean(...), Json::array()
r.set("jsonrpc", Json::str("2.0")); // keys keep insertion order
std::string text = dump(r);        // compact: {"jsonrpc":"2.0"}
```

:::quiz
Which of these is a **notification**?

- [ ] `{"jsonrpc":"2.0","id":5,"method":"ping"}`
- [x] `{"jsonrpc":"2.0","method":"notifications/tools/list_changed"}`
- [ ] `{"jsonrpc":"2.0","id":5,"result":{}}`
- [ ] `{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}`

A notification is a message with a `method` and no `id`. It is never answered.
:::

:::quiz
A tool call reaches a ticket server, which tries to fetch ticket #999 and finds it doesn't exist. How should
the server report this?

- [ ] A JSON-RPC error with code -32601
- [ ] A JSON-RPC error with code -32700
- [x] A normal result with `isError: true` and a text block explaining that #999 doesn't exist
- [ ] No response, so the client times out

The tool ran and failed in a way the model can act on, so it is a tool execution error inside a `result`.
JSON-RPC errors are for broken requests (unknown method, unknown tool, malformed params).
:::

:::exercise Classify JSON-RPC messages {easy}
Classify each line as a JSON-RPC request, notification, response or error response, or say why it is
invalid.

**Input:** one candidate message per line.

**Rules**, checked in this order:

1. Not valid JSON: `invalid: parse error`
2. Not a JSON object: `invalid: not an object`
3. `jsonrpc` missing or not the string `"2.0"`: `invalid: jsonrpc must be "2.0"`
4. If it has a `method` member:
   - `method` not a string: `invalid: method must be a string`
   - no `id`: `notification method=M`
   - `id` not a string and not an integer number: `invalid: id must be a string or integer`
   - otherwise `request id=ID method=M`
5. Otherwise it must have exactly one of `result` and `error`, else
   `invalid: needs exactly one of result or error`.
   - with `result`: the `id` must be a string or integer (else the `id` error above); print `response id=ID`
   - with `error`: the `id` may also be `null`; `error` must be an object with an integer `code` and a string
     `message`, else `invalid: error needs integer code and string message`; print
     `error response id=ID code=C`

`ID` is printed as JSON (strings in quotes, `null` as `null`). An integer number is a number with no
fractional part.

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
        // classify the message on this line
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

bool isInteger(const Json& j) { return j.t == Json::T::Num && j.n == static_cast<double>(static_cast<long long>(j.n)); }
bool validId(const Json* id) { return id && (id->t == Json::T::Str || isInteger(*id)); }

std::string classify(const std::string& line) {
    Json m;
    try {
        m = parseJson(line);
    } catch (const std::exception&) {
        return "invalid: parse error";
    }
    if (m.t != Json::T::Obj) return "invalid: not an object";
    const Json* v = m.get("jsonrpc");
    if (!v || v->t != Json::T::Str || v->s != "2.0") return "invalid: jsonrpc must be \"2.0\"";
    const Json* id = m.get("id");
    if (const Json* method = m.get("method")) {
        if (method->t != Json::T::Str) return "invalid: method must be a string";
        if (!id) return "notification method=" + method->s;
        if (!validId(id)) return "invalid: id must be a string or integer";
        return "request id=" + dump(*id) + " method=" + method->s;
    }
    const Json* result = m.get("result");
    const Json* error = m.get("error");
    if ((result != nullptr) == (error != nullptr)) return "invalid: needs exactly one of result or error";
    if (result) {
        if (!validId(id)) return "invalid: id must be a string or integer";
        return "response id=" + dump(*id);
    }
    if (!validId(id) && !(id && id->t == Json::T::Null)) return "invalid: id must be a string or integer";
    const Json* code = error->t == Json::T::Obj ? error->get("code") : nullptr;
    const Json* msg = error->t == Json::T::Obj ? error->get("message") : nullptr;
    if (!code || !isInteger(*code) || !msg || msg->t != Json::T::Str) return "invalid: error needs integer code and string message";
    return "error response id=" + dump(*id) + " code=" + dump(*code);
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) std::cout << classify(line) << '\n';
}
```

```hint
Write a `classify` function that returns the output line, so each rule can be an early `return`.
```

```hint
`m.get("id")` returns `nullptr` when there is no `id`; a present `null` id is a `Json` whose `t` is
`Json::T::Null`. Those are different cases.
```

```stdin
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}
{"jsonrpc":"2.0","id":"abc","error":{"code":-32601,"message":"Method not found"}}
{"jsonrpc":"2.0","id":2,"method":"tools/list"
[1,2,3]
{"jsonrpc":"1.0","id":3,"method":"ping"}
```

```expected
request id=1 method=initialize
notification method=notifications/initialized
response id=1
error response id="abc" code=-32601
invalid: parse error
invalid: not an object
invalid: jsonrpc must be "2.0"
```

```stdin
{"jsonrpc":"2.0","id":null,"method":"ping"}
{"jsonrpc":"2.0","id":1.5,"result":{}}
{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}
{"jsonrpc":"2.0","id":4,"result":{},"error":{"code":1,"message":"x"}}
{"jsonrpc":"2.0","id":5}
{"jsonrpc":"2.0","id":6,"method":42}
{"jsonrpc":"2.0","id":7,"error":{"code":"bad","message":"x"}}
{"jsonrpc":"2.0","id":8,"error":"oops"}
{"jsonrpc":2.0,"id":9,"method":"ping"}
"just a string"
```

```expected hidden
invalid: id must be a string or integer
invalid: id must be a string or integer
error response id=null code=-32700
invalid: needs exactly one of result or error
invalid: needs exactly one of result or error
invalid: method must be a string
invalid: error needs integer code and string message
invalid: error needs integer code and string message
invalid: jsonrpc must be "2.0"
invalid: not an object
```
:::

:::exercise Lifecycle gatekeeper {medium}
Implement the lifecycle part of an MCP server: it must refuse normal requests until the handshake is done.

**Input:** one client message per line (every line is valid JSON except possibly some that are not).

**Server states:** `new` -> (after answering a valid `initialize`) `initializing` -> (after receiving the
notification `notifications/initialized`) `ready`.

**Responses** (one compact JSON line per request, keys in the order shown; notifications never get a
response):

- unparseable line: `{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}`
- `ping` in any state: `{"jsonrpc":"2.0","id":ID,"result":{}}`
- `initialize` in state `new`: if `params.protocolVersion` is missing or not a string, error `-32602`
  `"Invalid params"`. Otherwise reply with the requested version if it is one of `2025-06-18`, `2025-03-26`,
  `2024-11-05`, else with `2025-06-18`:
  `{"jsonrpc":"2.0","id":ID,"result":{"protocolVersion":V,"capabilities":{"tools":{"listChanged":false}},"serverInfo":{"name":"demo-server","version":"1.0.0"}}}`
  and move to `initializing`
- `initialize` in any other state: error `-32600` `"Already initialized"`
- any other request before `ready`: error `-32600` `"Server not initialized"`
- in `ready`: `tools/list` returns `{"tools":[]}`; anything else is error `-32601` `"Method not found"`

Errors look like `{"jsonrpc":"2.0","id":ID,"error":{"code":C,"message":M}}`. A `notifications/initialized`
received in any state other than `initializing` is ignored, as are all other notifications.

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
    std::string state = "new";
    std::string line;
    while (std::getline(std::cin, line)) {
        // parse, then respond according to the state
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

Json response(const Json& id) {
    Json r = Json::object();
    r.set("jsonrpc", Json::str("2.0"));
    r.set("id", id);
    return r;
}

std::string error(const Json& id, int code, const std::string& message) {
    Json r = response(id);
    Json e = Json::object();
    e.set("code", Json::num(code));
    e.set("message", Json::str(message));
    r.set("error", e);
    return dump(r);
}

std::string result(const Json& id, const Json& value) {
    Json r = response(id);
    r.set("result", value);
    return dump(r);
}

int main() {
    std::string state = "new";
    std::string line;
    while (std::getline(std::cin, line)) {
        Json m;
        try {
            m = parseJson(line);
        } catch (const std::exception&) {
            std::cout << error(Json(), -32700, "Parse error") << '\n';
            continue;
        }
        const Json* method = m.get("method");
        const Json* id = m.get("id");
        if (!method || method->t != Json::T::Str) continue;
        if (!id) {   // notification
            if (method->s == "notifications/initialized" && state == "initializing") state = "ready";
            continue;
        }
        const std::string& name = method->s;
        if (name == "ping") {
            std::cout << result(*id, Json::object()) << '\n';
        } else if (name == "initialize") {
            if (state != "new") {
                std::cout << error(*id, -32600, "Already initialized") << '\n';
                continue;
            }
            const Json* params = m.get("params");
            const Json* pv = params && params->t == Json::T::Obj ? params->get("protocolVersion") : nullptr;
            if (!pv || pv->t != Json::T::Str) {
                std::cout << error(*id, -32602, "Invalid params") << '\n';
                continue;
            }
            std::string version = "2025-06-18";
            if (pv->s == "2025-03-26" || pv->s == "2024-11-05") version = pv->s;
            Json res = Json::object();
            res.set("protocolVersion", Json::str(version));
            Json tools = Json::object();
            tools.set("listChanged", Json::boolean(false));
            Json caps = Json::object();
            caps.set("tools", tools);
            res.set("capabilities", caps);
            Json info = Json::object();
            info.set("name", Json::str("demo-server"));
            info.set("version", Json::str("1.0.0"));
            res.set("serverInfo", info);
            std::cout << result(*id, res) << '\n';
            state = "initializing";
        } else if (state != "ready") {
            std::cout << error(*id, -32600, "Server not initialized") << '\n';
        } else if (name == "tools/list") {
            Json res = Json::object();
            res.set("tools", Json::array());
            std::cout << result(*id, res) << '\n';
        } else {
            std::cout << error(*id, -32601, "Method not found") << '\n';
        }
    }
}
```

```hint
Write two helpers, `result(id, value)` and `error(id, code, message)`, that build and `dump` the whole
response. Every branch then becomes one line.
```

```hint
Tell requests from notifications by whether `id` is present, before looking at the method name.
```

```stdin
{"jsonrpc":"2.0","id":1,"method":"tools/list"}
{"jsonrpc":"2.0","id":2,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}}
{"jsonrpc":"2.0","id":3,"method":"tools/list"}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":4,"method":"tools/list"}
{"jsonrpc":"2.0","id":5,"method":"resources/list"}
```

```expected
{"jsonrpc":"2.0","id":1,"error":{"code":-32600,"message":"Server not initialized"}}
{"jsonrpc":"2.0","id":2,"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{"listChanged":false}},"serverInfo":{"name":"demo-server","version":"1.0.0"}}}
{"jsonrpc":"2.0","id":3,"error":{"code":-32600,"message":"Server not initialized"}}
{"jsonrpc":"2.0","id":4,"result":{"tools":[]}}
{"jsonrpc":"2.0","id":5,"error":{"code":-32601,"message":"Method not found"}}
```

```stdin
{"jsonrpc":"2.0","id":"a","method":"ping"}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":"b","method":"initialize","params":{}}
{"jsonrpc":"2.0","id":"c","method":"initialize","params":{"protocolVersion":"2099-01-01"}}
{"jsonrpc":"2.0","id":"d","method":"initialize","params":{"protocolVersion":"2024-11-05"}}
not json at all
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":"e","method":"ping"}
{"jsonrpc":"2.0","id":"f","method":"tools/list"}
```

```expected
{"jsonrpc":"2.0","id":"a","result":{}}
{"jsonrpc":"2.0","id":"b","error":{"code":-32602,"message":"Invalid params"}}
{"jsonrpc":"2.0","id":"c","result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{"listChanged":false}},"serverInfo":{"name":"demo-server","version":"1.0.0"}}}
{"jsonrpc":"2.0","id":"d","error":{"code":-32600,"message":"Already initialized"}}
{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}
{"jsonrpc":"2.0","id":"e","result":{}}
{"jsonrpc":"2.0","id":"f","result":{"tools":[]}}
```

```stdin
{"jsonrpc":"2.0","id":10,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}
{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":10}}
{"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"x"}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":12,"method":"tools/call","params":{"name":"x"}}
```

```expected hidden
{"jsonrpc":"2.0","id":10,"result":{"protocolVersion":"2025-03-26","capabilities":{"tools":{"listChanged":false}},"serverInfo":{"name":"demo-server","version":"1.0.0"}}}
{"jsonrpc":"2.0","id":11,"error":{"code":-32600,"message":"Server not initialized"}}
{"jsonrpc":"2.0","id":12,"error":{"code":-32601,"message":"Method not found"}}
```
:::
