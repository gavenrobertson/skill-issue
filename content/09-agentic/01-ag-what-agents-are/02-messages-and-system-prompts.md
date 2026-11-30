---
title: Messages and System Prompts
summary: The chat format every LLM API uses, roles and turns, where the system prompt goes, why the API is stateless and what that costs, and which prompt tricks newer models no longer accept.
---

Chat models are trained on conversations, so their APIs take a **list of messages** instead of one big
string. Every major provider uses the same basic idea with different field names. This lesson uses
Claude's Messages API as the concrete example; the next module dissects it field by field.

## Roles

Each message has a **role** and **content**:

| Role | Who writes it | Holds |
| --- | --- | --- |
| `user` | your application (often relaying a person) | requests, documents, and later **tool results** |
| `assistant` | the model | its replies, and later its **tool calls** |
| system | you, the developer/operator | standing instructions: who the model is, rules, context, output format |

In Claude's API the system prompt is **not** a message: it's a separate top-level `system` field.
(Some other APIs put it in the list as a message with role `system` or `developer`. Same concept.)

```json
{
  "model": "claude-opus-5-5",
  "max_tokens": 1024,
  "system": "You are a terse assistant for a bike shop. Answer in at most two sentences.",
  "messages": [
    {"role": "user", "content": "Do you fix tubeless tires?"}
  ]
}
```

`content` can be a plain string (shorthand) or an array of **content blocks**, such as
`{"type": "text", "text": "..."}`. Blocks let one message carry several pieces: text plus an image, or
(later) several tool results. These two are equivalent:

```json
{"role": "user", "content": "Hello"}
{"role": "user", "content": [{"type": "text", "text": "Hello"}]}
```

## The API is stateless

The model remembers nothing between calls. A "conversation" is an illusion your code maintains: to
continue it, you send the **entire history** again, with the new user message at the end.

```json
"messages": [
  {"role": "user", "content": "Do you fix tubeless tires?"},
  {"role": "assistant", "content": "Yes, same day if you drop it off before noon."},
  {"role": "user", "content": "How much does it cost?"}
]
```

Without the earlier turns, "How much does *it* cost?" would be meaningless to the model. This has two
big consequences for agents:

- **You own the transcript.** Your code stores it, decides what to keep, and can edit, summarize or
  truncate it (carefully, as later modules show).
- **Long conversations get expensive.** Call number `k` re-sends everything from calls `1` to `k - 1`,
  so the total number of input tokens grows roughly with the *square* of the number of turns. Prompt
  caching (module 4) exists largely to make this affordable.

## Turn order

Messages alternate between `user` and `assistant`. When your code has two things to say in a row (for
example a tool result and a note), put them in **one** `user` message with two content blocks rather than
two consecutive `user` messages. A tidy harness normalizes its transcript before every call: it merges
consecutive same-role messages and checks the order.

The conversation you send normally **ends with a user message**: the model's job is to write the next
assistant turn. Older APIs let you end with a partial assistant message to "prefill" the start of the
reply (a trick for forcing JSON). Recent Claude models reject a prefilled final assistant turn with a
400 error; use **structured outputs** for guaranteed formats instead (next module). Earlier assistant
messages are still fine, for example as few-shot examples.

## What goes in a system prompt

The system prompt is your strongest lever on behavior. A good one for an agent typically covers:

- **Role and goal:** what the agent is for and who it serves.
- **Context:** facts about the environment it can't infer (the product, the codebase, the user's
  situation).
- **How to work:** when to use which tool, when to ask for clarification, what "done" means.
- **Constraints:** what never to do, what needs confirmation.
- **Output format:** what the final answer should look like.

Write it like a briefing for a smart new colleague: explain *why* rules exist, not just the rules, and
avoid shouting ("CRITICAL!!! YOU MUST..."); modern models follow the system prompt closely, and
over-emphasis tends to make them over-apply a rule.

> **Tip:** Keep the system prompt **byte-for-byte stable** across calls. Don't interpolate the current
> time, a request id or the user's name into it. Prompt caching matches the request from the start, so a
> changing system prompt makes every call pay full price (module 4). Put changing information later,
> in the messages. Recent Claude models also accept `{"role": "system", ...}` messages *inside*
> `messages` for instructions that arrive mid-conversation, which leaves the cached prefix intact.

:::quiz
Your chatbot forgets what the user said two messages ago. What is the most likely bug?

- [ ] The context window is too small for three messages
- [x] The code sends only the latest user message instead of the whole history
- [ ] The system prompt is missing
- [ ] The model's memory needs to be reset

The API is stateless: the model only knows what is in the current request. Each call must include the
earlier turns.
:::

:::quiz
Where does the system prompt go in a Claude Messages API request?

- [ ] As the first message, with `"role": "system"`
- [x] In the top-level `system` field, next to `model` and `messages`
- [ ] In an HTTP header
- [ ] Inside the first user message, prefixed with `SYSTEM:`

Claude's API keeps the initial system prompt in its own top-level field. (Some other providers use a
system-role message; the concept is the same.)
:::

:::exercise Normalize a conversation {easy}
Before every model call, our harness normalizes its transcript:

- lines with role `system` are collected into the **system prompt** (in order, joined with a single
  space), wherever they appear;
- **consecutive** `user` or `assistant` lines (ignoring system lines in between) are merged into one
  message whose texts are joined with ` | ` (space, bar, space).

**Input:** lines `role: text` until the end of input (`role` is `system`, `user` or `assistant`; the
text follows `": "` and may contain spaces).
**Output:** first `system: <prompt>` (or `system: (none)`), then one line per merged message,
`role: text`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        // split "role: text"
    }
    std::cout << "system: (none)\n";
}
```

```cpp solution
#include <iostream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::string system;
    std::vector<std::pair<std::string, std::string>> messages;   // (role, text)
    std::string line;
    while (std::getline(std::cin, line)) {
        auto colon = line.find(": ");
        if (colon == std::string::npos) continue;
        std::string role = line.substr(0, colon);
        std::string text = line.substr(colon + 2);
        if (role == "system") {
            system += (system.empty() ? "" : " ") + text;
        } else if (!messages.empty() && messages.back().first == role) {
            messages.back().second += " | " + text;
        } else {
            messages.emplace_back(role, text);
        }
    }
    std::cout << "system: " << (system.empty() ? "(none)" : system) << '\n';
    for (const auto& [role, text] : messages) std::cout << role << ": " << text << '\n';
}
```

```hint
`line.find(": ")` locates the separator; `substr` gives the role before it and the text after it.
```

```hint
Merge into `messages.back()` when the new line has the same role. System lines never break a run, because
they don't go into `messages` at all.
```

```stdin
system: You are terse.
user: Hi there
user: I need help with my bike
assistant: Sure, what's wrong?
user: Flat tire
```

```expected
system: You are terse.
user: Hi there | I need help with my bike
assistant: Sure, what's wrong?
user: Flat tire
```

```stdin
user: one
system: Answer in French.
user: two
assistant: un
assistant: deux
system: Be brief.
```

```expected
system: Answer in French. Be brief.
user: one | two
assistant: un | deux
```

```stdin
assistant: Hello! How can I help?
user: Hi: I have a question
```

```expected hidden
system: (none)
assistant: Hello! How can I help?
user: Hi: I have a question
```
:::

:::exercise Check the turn order {medium}
After normalizing, our harness checks a transcript before sending it. The rules, each producing one
error message:

| Rule | Error |
| --- | --- |
| there is at least one user or assistant line | `empty conversation` |
| the first message is from the user | `first message must be from the user` |
| no message has empty text (nothing, or only spaces, after `": "`) | `message N is empty` (N counts merged messages from 1) |
| the last message is from the user (a trailing assistant turn would be a prefill) | `last message must be from the user` |

Merge consecutive same-role lines exactly like the previous exercise (system lines are removed). A merged
message is empty only if **all** of its lines were empty.

**Input:** lines `role: text`.
**Output:** each error that applies, in the order of the table (the empty-message error once per empty
message, in order), or `ok` if there are none. If the conversation is empty, print only
`empty conversation`.

```cpp starter
#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
    }
    std::cout << "ok\n";
}
```

```cpp solution
#include <iostream>
#include <string>
#include <vector>

struct Message {
    std::string role;
    bool hasText = false;
};

int main() {
    std::vector<Message> messages;
    std::string line;
    while (std::getline(std::cin, line)) {
        auto colon = line.find(':');
        if (colon == std::string::npos) continue;
        std::string role = line.substr(0, colon);
        std::string text = line.substr(colon + 1);
        if (!text.empty() && text[0] == ' ') text.erase(0, 1);
        if (role == "system") continue;
        bool nonBlank = text.find_first_not_of(' ') != std::string::npos;
        if (messages.empty() || messages.back().role != role) messages.push_back({role, false});
        messages.back().hasText = messages.back().hasText || nonBlank;
    }

    if (messages.empty()) {
        std::cout << "empty conversation\n";
        return 0;
    }
    std::vector<std::string> errors;
    if (messages.front().role != "user") errors.push_back("first message must be from the user");
    for (std::size_t i = 0; i < messages.size(); ++i)
        if (!messages[i].hasText) errors.push_back("message " + std::to_string(i + 1) + " is empty");
    if (messages.back().role != "user") errors.push_back("last message must be from the user");

    if (errors.empty()) std::cout << "ok\n";
    for (const auto& e : errors) std::cout << e << '\n';
}
```

```hint
Track, per merged message, its role and whether **any** of its lines had non-blank text.
`text.find_first_not_of(' ') != std::string::npos` tests for non-blank text.
```

```hint
An empty line like `user:` has nothing after the colon at all. Split at `':'` and drop one following
space if there is one, so both `user:` and `user: ` are handled.
```

```stdin
system: Be helpful.
user: What is 2 + 2?
assistant: 4
user: And times 3?
```

```expected
ok
```

```stdin
assistant: Welcome!
user: hi
assistant: Here's the JSON: {
```

```expected
first message must be from the user
last message must be from the user
```

```stdin
system: only instructions
```

```expected hidden
empty conversation
```

```stdin
user:
user:   
assistant: ok
user: 
user: real question
```

```expected hidden
message 1 is empty
```

```stdin
user: a
assistant:
```

```expected hidden
message 2 is empty
last message must be from the user
```
:::

:::exercise The cost of statelessness {medium}
Because the API is stateless, call `k` of a conversation sends the system prompt, **all** earlier user
and assistant messages, and the new user message. Compute how many input tokens that adds up to.

**Input:** `S` (tokens in the system prompt), `n` (number of calls), then `n` lines `u a`: the tokens of
the user message sent in that call and of the assistant reply it produced.
**Output:** one line per call, `call k: in=I out=A`, where `I` is the call's input tokens, then a line
`total: in=X out=Y`. Values can exceed 32-bit integers.

```cpp starter
#include <iostream>

int main() {
    long long s;
    int n;
    std::cin >> s >> n;
    for (int k = 1; k <= n; ++k) {
        long long u, a;
        std::cin >> u >> a;
    }
}
```

```cpp solution
#include <iostream>

int main() {
    long long s;
    int n;
    std::cin >> s >> n;
    long long history = 0, totalIn = 0, totalOut = 0;
    for (int k = 1; k <= n; ++k) {
        long long u, a;
        std::cin >> u >> a;
        long long in = s + history + u;   // everything so far, plus the new message
        std::cout << "call " << k << ": in=" << in << " out=" << a << '\n';
        totalIn += in;
        totalOut += a;
        history += u + a;                 // both become part of the next call's history
    }
    std::cout << "total: in=" << totalIn << " out=" << totalOut << '\n';
}
```

```hint
Keep a running `history` total. Call `k` sends `S + history + u`; afterwards both `u` and `a` join the
history.
```

```stdin
100 3
20 50
10 40
30 60
```

```expected
call 1: in=120 out=50
call 2: in=180 out=40
call 3: in=250 out=60
total: in=550 out=150
```

```stdin
0 1
5 7
```

```expected
call 1: in=5 out=7
total: in=5 out=7
```

```stdin
2000000000 2
1000000000 1000000000
1000000000 1
```

```expected hidden
call 1: in=3000000000 out=1000000000
call 2: in=5000000000 out=1
total: in=8000000000 out=1000000001
```
:::
