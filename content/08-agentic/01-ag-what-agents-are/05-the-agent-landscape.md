---
title: The Agent Landscape
summary: The layers you can build an agent on, from raw HTTP and your own loop through SDK tool runners and agent SDKs to hosted agents, which side runs each tool, and how to choose.
---

You can build an agent at several levels of abstraction. They all run the same loop underneath (call
the model, run the tools it asks for, send the results back, repeat), so understanding the bottom layer
makes every higher one less magical. This track builds the bottom layer yourself; this lesson maps out
what sits above it, using Anthropic's stack as the concrete example. Other providers and open-source
frameworks offer similar layers under different names.

## Layer 1: the raw API and your own loop

You send HTTP requests to `POST /v1/messages` (directly or through an official SDK's
`messages.create`), and **you** write the loop: inspect the response, run tools, append results, call
again. You own everything: transport, retries, the transcript, tool execution, limits, logging.

Choose it when you need full control of the request shape or loop structure, or when no SDK exists for
your language (C++ included, which is why it's the layer this track teaches). The cost: you must get
every detail right yourself.

## Layer 2: SDK tool runners

The official SDKs (Python, TypeScript, Java, Go, Ruby, PHP and C#) include a **tool runner** (in beta at
the time of writing): you declare tools as functions with schemas, and the runner calls the API, executes
the requested tools, feeds results back, and repeats until the model stops asking for tools. It isn't a
black box: each iteration yields the assistant message *before* tools run, so you can approve or deny
calls, modify results, and bound the loop with a maximum iteration count. For a custom-tool agent on the
Messages API, the runner is the recommended default over a hand-written loop.

## Layer 3: agent SDKs and harnesses

An **agent harness** is a complete, production-grade loop plus the tools and policies around it.
**Claude Code** is Anthropic's agentic coding tool, and the **Claude Agent SDK** (Python and TypeScript)
exposes the same harness as a library: built-in tools for reading, writing and editing files, running
shell commands and searching, plus permission modes, hooks around tool calls, subagents, MCP server
support and automatic context management. You provide a prompt and options; the harness runs the loop on
your own machine or infrastructure.

Choose it when your agent looks like "work on files and run commands", or when you want proven context
management and permissions instead of writing them.

## Layer 4: hosted agents

With a hosted agent service, the provider runs the loop **and** the environment the tools execute in.
In **Claude Managed Agents** (beta at the time of writing) you create a versioned **agent** configuration
once (model, system prompt, tools, MCP servers, skills), then start a **session** for each run. Anthropic
runs the agent loop and provisions a container per session where its tools execute; your application
streams the session's events and sends in user messages, results for your own custom tools, and approvals.

Choose it for long-running or background agents when you'd rather not host sandboxes and orchestration
yourself.

## Who runs a tool?

Even at layer 1, not every tool runs in your code:

| Kind | Examples | Who executes it | What you see |
| --- | --- | --- | --- |
| **Client tools** you define | `get_weather`, `query_orders` | your code | `tool_use` blocks; you reply with `tool_result` |
| **Anthropic-defined client tools** | bash, text editor, memory | your code, using a schema the model was trained on | `tool_use` blocks, as above |
| **Server tools** | web search, web fetch, code execution | Anthropic's infrastructure | `server_tool_use` and result blocks already in the response |

Server tools run inside the API call itself, in a server-side loop. If that loop hits its iteration limit
(10 by default), the response comes back with `stop_reason: "pause_turn"`; you continue by sending the
conversation back **unchanged**, with that assistant response appended, and the server resumes. Don't add
a "please continue" user message. Cap how many times you'll continue, so a runaway turn can't loop
forever.

## Choosing a layer

| You need... | Start with |
| --- | --- |
| a few well-defined custom tools, in a language with an SDK | the SDK tool runner |
| full control over every request, or a language with no SDK | the raw API and your own loop |
| an agent that edits files and runs commands | the Claude Agent SDK |
| long-running agents without hosting sandboxes yourself | a hosted service such as Managed Agents |

Whatever you pick, the concepts in this track carry over: the message format, tool schemas, stop
reasons, budgets, context management, and testing against mocks. And since APIs evolve quickly, check
[the official docs](https://platform.claude.com/docs) for current names, betas and model support.

> **Note:** **MCP** (the Model Context Protocol) is an open standard for packaging tools and data
> sources as servers that any compatible agent can connect to. It plugs into all four layers and gets
> its own module later in this track.

:::quiz
A response contains a `server_tool_use` block for `web_search` followed by its search results. What must
your code do with it?

- [ ] Run the web search yourself and send a `tool_result`
- [x] Nothing special: the server already ran it; keep the blocks in the transcript like any other content
- [ ] Remove the blocks before the next request, since they were only for the server
- [ ] Retry the request without the web search tool

Server tools execute on Anthropic's side inside the same API call. Your code doesn't answer them; it just
keeps the assistant content intact when it continues the conversation.
:::

:::quiz
A response comes back with `stop_reason: "pause_turn"`. How do you continue?

- [ ] Send a new user message saying "Continue."
- [ ] Re-send the original request exactly as before, without the paused response
- [x] Append the paused assistant response to the messages and send the request again
- [ ] Nothing; the turn is complete

The server-side loop paused at its iteration limit. Sending the conversation back with the paused
response appended lets the server pick up where it left off. An extra "continue" message isn't needed.
:::

:::exercise Resume a paused turn {easy}
A request with server tools runs at most **10** server-side iterations; if the work isn't finished, it
returns `pause_turn` and your harness sends the conversation back to continue. Your harness allows at most
`M` continuations (re-sends after a pause).

**Input:** one job per line, `K M`: the job needs `K` server iterations in total (`K >= 1`), and at most
`M` continuations are allowed.
**Output:** for each job `J` (from 1), a line `job J:`, then one line per request,
`  request R: N iterations -> pause_turn` or `-> end_turn` (two leading spaces), then
`  done after R requests` or, if it is still paused when no continuation is left,
`  stopped: continuation limit reached`.

```cpp starter
#include <iostream>

int main() {
    long long k, m;
    int job = 0;
    while (std::cin >> k >> m) {
        std::cout << "job " << ++job << ":\n";
    }
}
```

```cpp solution
#include <algorithm>
#include <iostream>

int main() {
    const long long PER_REQUEST = 10;   // the server-side iteration limit per request
    long long k, m;
    int job = 0;
    while (std::cin >> k >> m) {
        std::cout << "job " << ++job << ":\n";
        long long remaining = k, continuations = 0;
        int request = 0;
        while (true) {
            long long n = std::min(remaining, PER_REQUEST);
            remaining -= n;
            ++request;
            bool paused = remaining > 0;
            std::cout << "  request " << request << ": " << n << " iterations -> "
                      << (paused ? "pause_turn" : "end_turn") << '\n';
            if (!paused) {
                std::cout << "  done after " << request << " requests\n";
                break;
            }
            if (continuations == m) {
                std::cout << "  stopped: continuation limit reached\n";
                break;
            }
            ++continuations;
        }
    }
}
```

```hint
Each request does `min(remaining, 10)` iterations. If something remains, it paused: continue only if you
haven't used all `M` continuations yet.
```

```stdin
23 5
10 0
```

```expected
job 1:
  request 1: 10 iterations -> pause_turn
  request 2: 10 iterations -> pause_turn
  request 3: 3 iterations -> end_turn
  done after 3 requests
job 2:
  request 1: 10 iterations -> end_turn
  done after 1 requests
```

```stdin
35 2
1 0
```

```expected hidden
job 1:
  request 1: 10 iterations -> pause_turn
  request 2: 10 iterations -> pause_turn
  request 3: 10 iterations -> pause_turn
  stopped: continuation limit reached
job 2:
  request 1: 1 iterations -> end_turn
  done after 1 requests
```
:::

:::exercise Who runs this tool? {medium}
Given the tools a request declared and the content blocks of the response, decide what your harness must
do with each block.

**Input:** declaration lines `tool NAME KIND` (`KIND` is `custom`, `anthropic-client` or `server`), then a
line `response`, then one content block per line:

- `text ...` and `thinking` → ignore
- `tool_use ID NAME` → if `NAME` is a declared `custom` or `anthropic-client` tool: `ID: run NAME locally`;
  otherwise `ID: unknown tool NAME, answer with is_error`
- `server_tool_use ID NAME` → `ID: NAME already ran on the server`
- any other block type (such as `web_search_tool_result ID`) → ignore

**Output:** a line per `tool_use` or `server_tool_use` block, in order, then a final line: every
`tool_use` block needs exactly one `tool_result`, even an unknown one, so print
`send N tool_result blocks` if there were `N > 0` `tool_use` blocks, or `no tool results: the turn is
finished` otherwise.

```cpp starter
#include <iostream>
#include <map>
#include <sstream>
#include <string>

int main() {
    std::string line;
    while (std::getline(std::cin, line) && line != "response") {
    }
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <iostream>
#include <map>
#include <sstream>
#include <string>

int main() {
    std::map<std::string, std::string> kinds;   // tool name -> kind
    std::string line;
    while (std::getline(std::cin, line) && line != "response") {
        std::istringstream in(line);
        std::string word, name, kind;
        if (in >> word >> name >> kind && word == "tool") kinds[name] = kind;
    }
    int toolResults = 0;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string type, id, name;
        in >> type >> id >> name;
        if (type == "tool_use") {
            ++toolResults;   // every tool_use is answered, known or not
            auto it = kinds.find(name);
            if (it != kinds.end() && it->second != "server") std::cout << id << ": run " << name << " locally\n";
            else std::cout << id << ": unknown tool " << name << ", answer with is_error\n";
        } else if (type == "server_tool_use") {
            std::cout << id << ": " << name << " already ran on the server\n";
        }
    }
    if (toolResults > 0) std::cout << "send " << toolResults << " tool_result blocks\n";
    else std::cout << "no tool results: the turn is finished\n";
}
```

```hint
Store the declarations in a `std::map<std::string, std::string>` from name to kind, then read the blocks
with an `std::istringstream` per line.
```

```hint
A `tool_use` that names a tool you never declared (or a server tool) still gets a `tool_result`, with
`is_error` set, so the model can recover.
```

```stdin
tool get_weather custom
tool web_search server
tool bash anthropic-client
response
text Let me check a few things.
server_tool_use srvtoolu_1 web_search
web_search_tool_result srvtoolu_1
tool_use toolu_1 get_weather
tool_use toolu_2 bash
```

```expected
srvtoolu_1: web_search already ran on the server
toolu_1: run get_weather locally
toolu_2: run bash locally
send 2 tool_result blocks
```

```stdin
tool web_search server
response
thinking
server_tool_use srvtoolu_9 web_search
text Here is what I found.
```

```expected
srvtoolu_9: web_search already ran on the server
no tool results: the turn is finished
```

```stdin
tool lookup custom
tool web_fetch server
response
tool_use toolu_a lookup
tool_use toolu_b delete_everything
tool_use toolu_c web_fetch
```

```expected hidden
toolu_a: run lookup locally
toolu_b: unknown tool delete_everything, answer with is_error
toolu_c: unknown tool web_fetch, answer with is_error
send 3 tool_result blocks
```
:::
