---
title: Anatomy of a Messages API Call
summary: The HTTP request and JSON response of Claude's Messages API field by field, content blocks, usage and errors, and how the same ideas appear in other providers' APIs.
---

Everything an agent does goes through one endpoint: `POST https://api.anthropic.com/v1/messages`. The
SDKs are thin wrappers around it, so once you can read and write its JSON, you understand every layer
above it. This module works with the raw JSON, and builds the C++ pieces to produce and consume it.

> **Note:** APIs evolve quickly. The shapes here match the current Claude API (version `2026-10-21`),
> but always check the [API reference](https://platform.claude.com/docs/en/api/messages/create) for the
> fields your model supports.

## The request

```bash
curl https://api.anthropic.com/v1/messages \
  -H "content-type: application/json" \
  -H "x-api-key: $ANTHROPIC_API_KEY" \
  -H "anthropic-version: 2026-10-21" \
  -d '{
    "model": "claude-opus-5-5",
    "max_tokens": 1024,
    "system": "You are a concise assistant.",
    "messages": [
      {"role": "user", "content": "What is the capital of France?"}
    ]
  }'
```

Three headers are always needed: the **API key** (`x-api-key`), the **API version** (`anthropic-version`,
which pins the request/response format so your code doesn't break when the API changes), and the
content type. Beta features additionally need an `anthropic-beta` header naming them.

The body's most important fields:

| Field | Required | Meaning |
| --- | --- | --- |
| `model` | yes | which model, e.g. `claude-opus-5-5` |
| `max_tokens` | yes | upper bound on the number of tokens to generate |
| `messages` | yes | the conversation: alternating `user` / `assistant` messages |
| `system` | no | the system prompt (a string, or an array of text blocks) |
| `tools` | no | tool definitions the model may call (lesson 3) |
| `tool_choice` | no | whether and how the model may use tools |
| `stream` | no | `true` to receive the response as server-sent events (lesson 5) |
| `stop_sequences` | no | strings that end generation when the model produces them |
| `thinking` | no | thinking configuration, e.g. `{"type": "adaptive"}` |
| `output_config` | no | `effort` (how thorough to be, from `low` to `max`) and `format` (structured outputs) |

On the newest models, thinking is adaptive: the model decides how much to reason before and between tool
calls, and you steer the trade-off between thoroughness and token use with `output_config.effort`
instead of a token budget.

## The response

```json
{
  "id": "msg_01XFDUDYJgAACzvnptvVoYEL",
  "type": "message",
  "role": "assistant",
  "model": "claude-opus-5-5",
  "content": [
    {"type": "text", "text": "The capital of France is Paris."}
  ],
  "stop_reason": "end_turn",
  "stop_sequence": null,
  "usage": {
    "input_tokens": 21,
    "output_tokens": 11,
    "cache_creation_input_tokens": 0,
    "cache_read_input_tokens": 0
  }
}
```

- `content` is an **array of blocks**, not a string. Never assume it has exactly one text block: it can
  hold several text blocks, thinking blocks and tool calls, in order. To get "the answer", concatenate
  the `text` blocks.
- `stop_reason` says **why** generation ended. Your agent loop branches on it (lesson 4).
- `usage` gives the exact token counts for billing and budgets.

To continue the conversation, append this message to `messages` as an assistant turn, **with its whole
`content` array unchanged**, then add the next user message.

## Content blocks

| Block | Appears in | Fields |
| --- | --- | --- |
| `text` | user, assistant | `text` |
| `image`, `document` | user | a `source` (base64 data, URL or uploaded file id) |
| `tool_use` | assistant | `id`, `name`, `input` (a JSON object) |
| `tool_result` | user | `tool_use_id`, `content`, optional `is_error` |
| `thinking` | assistant | the reasoning (may be summarized or omitted) and a `signature` |
| `server_tool_use` and server result blocks | assistant | calls the API ran itself (web search, code execution) |

Thinking blocks carry a cryptographic `signature`. When you send the conversation back, pass them back
exactly as you received them; don't edit or reorder them.

## Errors

A failed request returns a non-200 HTTP status and an error object:

```json
{
  "type": "error",
  "error": {
    "type": "invalid_request_error",
    "message": "messages: roles must alternate between \"user\" and \"assistant\""
  },
  "request_id": "req_011CSHoEeqs5C35K2UUqR7Fy"
}
```

The status code tells you what to do: `400` (invalid request), `401` (bad key), `403`, `404` and `413`
are your bug and retrying won't help; `429` (rate limit), `500` and `529` (overloaded) are usually
transient and worth retrying with backoff (module 3 builds that).

## Other providers

The same anatomy shows up everywhere, with different names. Some APIs put the system prompt in the
message list, call the stop reason `finish_reason`, wrap the reply in a `choices` array, or deliver tool
arguments as a JSON-encoded **string** that you must parse yourself instead of an object. Once you know
which field plays which role, switching providers is a mapping exercise.

:::quiz
A response's `content` is `[{"type": "text", "text": "Let me check."}, {"type": "tool_use", ...}]`. What
should your code append to `messages` before sending the tool result?

- [ ] `{"role": "assistant", "content": "Let me check."}`
- [x] `{"role": "assistant", "content": <the whole content array, unchanged>}`
- [ ] Only the `tool_use` block, since the text was already shown to the user
- [ ] Nothing: the API remembers its own replies

Append the assistant turn exactly as returned. Dropping the `tool_use` block would leave the following
`tool_result` pointing at a call that isn't in the conversation.
:::

:::quiz
Which HTTP status codes are worth retrying automatically? Select all that apply.

- [ ] 400 invalid request
- [ ] 401 authentication error
- [x] 429 rate limit
- [x] 529 overloaded
- [x] 500 API error

A 400 or 401 will fail the same way every time: fix the request or the key. Rate limits, overloads and
internal errors are usually transient.
:::

:::exercise Escape a JSON string {easy}
Building request bodies by hand means turning arbitrary text into a valid JSON string literal. The rules
(RFC 8259):

| Character | Written as |
| --- | --- |
| `"` | `\"` |
| `\` | `\\` |
| tab | `\t` |
| any other byte below `0x20` | `\u00XX` with two lowercase hex digits |
| everything else (including UTF-8 multi-byte characters) | unchanged |

**Input:** lines of text.
**Output:** each line as a JSON string literal (with the surrounding quotes), one per line.

```cpp starter
#include <iostream>
#include <string>

std::string quote(const std::string& s) {
    return "\"" + s + "\"";   // TODO: escape
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) std::cout << quote(line) << '\n';
}
```

```cpp solution
#include <iostream>
#include <string>

std::string quote(const std::string& s) {
    std::string out = "\"";
    for (char c : s) {
        if (c == '"') out += "\\\"";
        else if (c == '\\') out += "\\\\";
        else if (c == '\t') out += "\\t";
        else if (static_cast<unsigned char>(c) < 0x20) {
            const char* hex = "0123456789abcdef";
            out += "\\u00";
            out += hex[(c >> 4) & 0xF];
            out += hex[c & 0xF];
        } else {
            out += c;   // includes the bytes of UTF-8 characters, which are all >= 0x80
        }
    }
    return out + "\"";
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) std::cout << quote(line) << '\n';
}
```

```hint
Compare as `static_cast<unsigned char>(c) < 0x20`: on most platforms `char` is signed, so UTF-8 bytes like
`0xC3` would be negative and wrongly look "below 0x20".
```

```hint
In C++ source, the two characters `\"` are written `"\\\""`.
```

```stdin
hello
say "hi"
C:\temp\new
```

```expected
"hello"
"say \"hi\""
"C:\\temp\\new"
```

```stdin
tab	here
café ☕
```

```expected
"tab\there"
"café ☕"
```

```stdin

"\"
```

```expected hidden
""
"\"\\\""
```
:::

:::exercise Build a request body {medium}
Turn a simple line-based description of a request into the exact compact JSON body to send.

**Input:** lines `KEY VALUE` (the value is the rest of the line after the first space):

- `model NAME` and `max_tokens N`: always present, once each
- `system TEXT`: optional, at most once
- `user TEXT` / `assistant TEXT`: the messages, in order
- `stream` (no value): optional; adds `"stream":true`

**Output:** one line of compact JSON (no spaces outside strings) with keys in this order: `model`,
`max_tokens` (a number), `system` (only if given), `messages` (each `{"role":...,"content":...}` with the
text as a string), and `stream` (only if given). Escape strings as in the previous exercise.

```cpp starter
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "{}\n";
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>
#include <vector>

std::string quote(const std::string& s) {
    std::string out = "\"";
    for (char c : s) {
        if (c == '"') out += "\\\"";
        else if (c == '\\') out += "\\\\";
        else if (c == '\t') out += "\\t";
        else if (static_cast<unsigned char>(c) < 0x20) {
            const char* hex = "0123456789abcdef";
            out += "\\u00";
            out += hex[(c >> 4) & 0xF];
            out += hex[c & 0xF];
        } else {
            out += c;
        }
    }
    return out + "\"";
}

int main() {
    std::string model, maxTokens, system;
    bool hasSystem = false, stream = false;
    std::vector<std::pair<std::string, std::string>> messages;
    std::string line;
    while (std::getline(std::cin, line)) {
        auto space = line.find(' ');
        std::string key = line.substr(0, space);
        std::string value = space == std::string::npos ? "" : line.substr(space + 1);
        if (key == "model") model = value;
        else if (key == "max_tokens") maxTokens = value;
        else if (key == "system") {
            system = value;
            hasSystem = true;
        } else if (key == "user" || key == "assistant") messages.emplace_back(key, value);
        else if (key == "stream") stream = true;
    }
    std::string out = "{\"model\":" + quote(model) + ",\"max_tokens\":" + maxTokens;
    if (hasSystem) out += ",\"system\":" + quote(system);
    out += ",\"messages\":[";
    for (std::size_t i = 0; i < messages.size(); ++i) {
        if (i) out += ',';
        out += "{\"role\":" + quote(messages[i].first) + ",\"content\":" + quote(messages[i].second) + "}";
    }
    out += "]";
    if (stream) out += ",\"stream\":true";
    std::cout << out << "}\n";
}
```

```hint
Split each line at the **first** space only: message texts contain spaces of their own.
```

```hint
Build the output as a string in the fixed key order. A comma goes *between* array elements, so add it
before every element except the first.
```

```stdin
model claude-opus-5-5
max_tokens 1024
system You are terse.
user What is the capital of France?
```

```expected
{"model":"claude-opus-5-5","max_tokens":1024,"system":"You are terse.","messages":[{"role":"user","content":"What is the capital of France?"}]}
```

```stdin
model claude-haiku-5-5
max_tokens 256
user Say "hi"
assistant "hi"
user Now in a tab:	done
stream
```

```expected
{"model":"claude-haiku-5-5","max_tokens":256,"messages":[{"role":"user","content":"Say \"hi\""},{"role":"assistant","content":"\"hi\""},{"role":"user","content":"Now in a tab:\tdone"}],"stream":true}
```

```stdin
model claude-sonnet-5-5
max_tokens 16000
```

```expected hidden
{"model":"claude-sonnet-5-5","max_tokens":16000,"messages":[]}
```

```stdin
max_tokens 5
user a\b
model m
system
```

```expected hidden
{"model":"m","max_tokens":5,"system":"","messages":[{"role":"user","content":"a\\b"}]}
```
:::
