---
title: Cost and Latency
summary: How LLM calls are priced and why agents are dominated by input tokens, where latency comes from, and how to count tokens, roughly in your own code and exactly with the count_tokens endpoint.
---

An agent that works but costs a dollar and two minutes per task may still be useless. Cost and latency
are design constraints from day one, and both are measured in **tokens**.

## How calls are priced

Providers charge per token, quoted per **million tokens** (MTok), with separate prices for **input**
(everything you send) and **output** (everything the model generates, including any thinking it does).
Output tokens cost several times more than input tokens. For example, at the time of writing:

| Model | Input | Output |
| --- | --- | --- |
| Claude Opus 5.5 (`claude-opus-5-5`) | $4 / MTok | $20 / MTok |
| Claude Sonnet 5.5 (`claude-sonnet-5-5`) | $2 / MTok | $10 / MTok |
| Claude Haiku 5.5 (`claude-haiku-5-5`) | $0.10 / MTok (prompts up to 100K tokens) | $0.50 / MTok |

Prices change; the [pricing page](https://platform.claude.com/docs/en/about-claude/pricing) is the source
of truth. The cost of one call is simply:

```
cost = input_tokens * input_price / 1e6  +  output_tokens * output_price / 1e6
```

Every response tells you the exact counts in its `usage` object, so you can bill or budget after the
fact:

```json
"usage": {"input_tokens": 2095, "output_tokens": 503,
          "cache_creation_input_tokens": 0, "cache_read_input_tokens": 0}
```

## Why agents are dominated by input

An agent loop calls the model again after every tool round, and (because the API is stateless) each call
re-sends the system prompt, the tool definitions and the whole transcript so far. A 20-step agent with a
10K-token prefix and 2K new tokens per step sends about 10K + 12K + 14K + ... + 48K ≈ 580K input tokens,
while generating maybe 20K output tokens. Three levers address this:

- **Prompt caching:** repeated prefixes are billed at a fraction of the input price when they're read
  from the cache (writing them costs a bit more than normal input once). For agents this is often the
  single biggest saving; module 4 covers it in depth.
- **Smaller context:** drop stale tool results, summarize, retrieve only what's needed.
- **The right model and effort:** a cheaper model for simple subtasks, and a lower `effort` setting
  where thoroughness matters less. For work that isn't urgent, the Message Batches API processes requests
  asynchronously at a discount.

## Where latency comes from

| Component | What it is | What helps |
| --- | --- | --- |
| **Time to first token** (TTFT) | network + processing the whole prompt before the first output token | shorter prompts, prompt caching (cached prefixes are processed faster) |
| **Output speed** | tokens generated per second | fewer output tokens, a faster model |
| **Round trips** | one model call per loop iteration, plus tool execution time | fewer, better-chosen tool calls; parallel tool calls in one turn |

For an agent, round trips usually dominate: ten sequential iterations of 5 seconds each is almost a minute
before tool time. **Streaming** (next module) doesn't make the total faster, but lets a user see progress
immediately.

## Counting tokens

You often need a token count **before** sending: to decide whether a document fits, how much history to
keep, or whether a request is within budget. Two approaches:

- **Estimate locally.** Dividing the number of characters by about 4 is a rough rule for English prose.
  It's fast and fine for coarse decisions, but can be badly off for code, non-English text, and between
  models (tokenizers are model-specific; never use another vendor's tokenizer library for Claude).
- **Ask the API.** `POST /v1/messages/count_tokens` takes the same `model`, `system`, `messages` and
  `tools` you'd send to `/v1/messages`, and returns the exact input token count without generating
  anything:

```bash
curl https://api.anthropic.com/v1/messages/count_tokens \
  -H "content-type: application/json" \
  -H "x-api-key: $ANTHROPIC_API_KEY" \
  -H "anthropic-version: 2026-10-21" \
  -d '{
    "model": "claude-opus-5-5",
    "messages": [{"role": "user", "content": "Hello, Claude"}]
  }'
```

```json
{"input_tokens": 14}
```

(That number is sample output.) The count is model-specific, so pass the model you'll actually use. A
practical harness combines both: estimate cheaply, and call `count_tokens` only when the estimate is
close to a limit.

:::quiz
An agent runs 30 iterations. Which part of its cost usually grows fastest as the run gets longer?

- [ ] Output tokens, because the model writes longer replies over time
- [x] Input tokens, because every call re-sends the growing transcript
- [ ] The per-request fee
- [ ] Tool execution

Each iteration re-sends everything so far, so total input grows roughly quadratically with the number of
iterations. That's exactly what prompt caching and context management attack.
:::

:::quiz
Why shouldn't you rely only on "characters divided by 4" to check whether a prompt fits a hard limit?

- [ ] It's too slow to compute
- [x] It's only an estimate: the true count depends on the text and on the model's tokenizer
- [ ] Tokens are always exactly one word
- [ ] The API counts characters, not tokens

The rule of thumb can be far off for code or other languages. Use it for coarse decisions and use
`count_tokens` (or the `usage` of a real response) when you need the exact number.
:::

:::exercise Price the requests {easy}
**Input:** the input and output prices in dollars per million tokens, then lines
`input_tokens output_tokens`, one per request.
**Output:** one line per request, `request N: $C`, and a final line `total: $T`, with costs printed with
exactly 6 digits after the decimal point.

```cpp starter
#include <iomanip>
#include <iostream>

int main() {
    double priceIn, priceOut;
    std::cin >> priceIn >> priceOut;
    long long in, out;
    while (std::cin >> in >> out) {
    }
}
```

```cpp solution
#include <iomanip>
#include <iostream>

int main() {
    double priceIn, priceOut;
    std::cin >> priceIn >> priceOut;
    std::cout << std::fixed << std::setprecision(6);
    long long in, out;
    int n = 0;
    double total = 0;
    while (std::cin >> in >> out) {
        double cost = in * priceIn / 1e6 + out * priceOut / 1e6;   // prices are per million tokens
        total += cost;
        std::cout << "request " << ++n << ": $" << cost << '\n';
    }
    std::cout << "total: $" << total << '\n';
}
```

```hint
Prices are per **million** tokens: divide by `1e6`.
```

```stdin
4 20
2095 503
120000 1500
```

```expected
request 1: $0.018440
request 2: $0.510000
total: $0.528440
```

```stdin
0.10 0.50
50000 2000
```

```expected
request 1: $0.006000
total: $0.006000
```

```stdin
2 10
0 0
1000000 1000000
```

```expected hidden
request 1: $0.000000
request 2: $12.000000
total: $12.000000
```
:::

:::exercise Estimate before you send {medium}
A harness estimates every request with a cheap rule and only pays for an exact count when the estimate is
close to the limit. The estimate of a message is `ceil(bytes / 4)`, where `bytes` is the length of its
line; a request's estimate is the sum over its messages. With limit `L`:

- `estimate * 10 < L * 9` (below 90% of the limit) → `send`
- `estimate * 10 > L * 11` (above 110% of the limit) → `too big`
- otherwise → `count exactly`

**Input:** the limit `L` on the first line, then requests: each request is one or more message lines,
and requests are separated by lines containing exactly `---`.
**Output:** one line per request: `request N: ~E tokens -> decision`.

```cpp starter
#include <iostream>
#include <string>

int main() {
    long long limit;
    std::cin >> limit;
    std::string line;
    std::getline(std::cin, line);   // end of the first line
    while (std::getline(std::cin, line)) {
    }
}
```

```cpp solution
#include <iostream>
#include <string>

int main() {
    long long limit;
    std::cin >> limit;
    std::string line;
    std::getline(std::cin, line);

    int request = 0;
    long long estimate = 0;
    bool open = false;
    auto finish = [&] {
        if (!open) return;
        std::string decision = estimate * 10 < limit * 9    ? "send"
                               : estimate * 10 > limit * 11 ? "too big"
                                                            : "count exactly";
        std::cout << "request " << ++request << ": ~" << estimate << " tokens -> " << decision << '\n';
        estimate = 0;
        open = false;
    };
    while (std::getline(std::cin, line)) {
        if (line == "---") {
            finish();
            continue;
        }
        estimate += (static_cast<long long>(line.size()) + 3) / 4;   // ceil(bytes / 4)
        open = true;
    }
    finish();
}
```

```hint
`ceil(b / 4)` for non-negative integers is `(b + 3) / 4`.
```

```hint
Finish a request when you see `---` **and** at the end of the input. A small lambda that prints and
resets keeps that in one place.
```

```stdin
20
Summarize this.
Also list the action items.
---
This message is quite a bit longer than the others, so it will take more tokens.
---
Hi
```

```expected
request 1: ~11 tokens -> send
request 2: ~20 tokens -> count exactly
request 3: ~1 tokens -> send
```

```stdin
10
abcdefghijklmnopqrstuvwxyzabcdefghijklmn
```

```expected
request 1: ~10 tokens -> count exactly
```

```stdin
10
abcdefghijklmnopqrstuvwxyzabcdefghijklmnopq
---
abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstu
---
abcdefghijklmnopqrstuvwxyzabcdefghijkl
```

```expected hidden
request 1: ~11 tokens -> count exactly
request 2: ~12 tokens -> too big
request 3: ~10 tokens -> count exactly
```
:::

:::exercise The price of a loop {medium}
Compare an agent run with and without prompt caching, using a simple model of caching that matches a
healthy agent loop: every call writes its whole prompt to the cache, and the next call **reads** the
previous call's whole prompt from it and **writes** only what was appended.

Call `i` (from 1) sends `I_i = P + U + sum of (a_j + r_j) for j < i` input tokens, where `P` is the
system prompt plus tool definitions, `U` the user's task, `a_j` the output tokens of call `j`, and `r_j`
the tool-result tokens appended after call `j`.

- Without caching, call `i` costs `I_i * in + a_i * out`.
- With caching, call `i` reads `R_i = I_(i-1)` tokens (`R_1 = 0`) and writes `W_i = I_i - R_i`; it costs
  `R_i * in * readMult + W_i * in * writeMult + a_i * out`.

Prices `in` and `out` are per million tokens.

**Input:** `in out writeMult readMult`, then `P U n`, then `n` lines `a r`.
**Output:** one line per call, `call i: input=I read=R write=W`, then `no cache: $X`, `with cache: $Y`
(4 digits after the decimal point) and `saved: Z%` (1 digit after the decimal point), where
`Z = 100 * (X - Y) / X`.

```cpp starter
#include <iomanip>
#include <iostream>

int main() {
    double in, out, writeMult, readMult;
    long long p, u;
    int n;
    std::cin >> in >> out >> writeMult >> readMult >> p >> u >> n;
}
```

```cpp solution
#include <iomanip>
#include <iostream>

int main() {
    double in, out, writeMult, readMult;
    long long p, u;
    int n;
    std::cin >> in >> out >> writeMult >> readMult >> p >> u >> n;

    long long input = p + u, previous = 0;
    double noCache = 0, withCache = 0;
    for (int i = 1; i <= n; ++i) {
        long long a, r;
        std::cin >> a >> r;
        long long read = previous, write = input - read;
        std::cout << "call " << i << ": input=" << input << " read=" << read << " write=" << write << '\n';
        noCache += (input * in + a * out) / 1e6;
        withCache += (read * in * readMult + write * in * writeMult + a * out) / 1e6;
        previous = input;
        input += a + r;   // the reply and the tool results join the next prompt
    }
    std::cout << std::fixed << std::setprecision(4);
    std::cout << "no cache: $" << noCache << '\n';
    std::cout << "with cache: $" << withCache << '\n';
    std::cout << std::setprecision(1) << "saved: " << 100 * (noCache - withCache) / noCache << "%\n";
}
```

```hint
Keep two numbers: this call's input size and the previous call's input size. After printing call `i`,
the next input grows by `a + r`.
```

```stdin
4 20 1.25 0.05
10000 500 3
400 2000
300 1500
600 0
```

```expected
call 1: input=10500 read=0 write=10500
call 2: input=12900 read=10500 write=2400
call 3: input=14700 read=12900 write=1800
no cache: $0.1784
with cache: $0.1042
saved: 41.6%
```

```stdin
3 15 1.25 0.1
2000 100 1
60 0
```

```expected
call 1: input=2100 read=0 write=2100
no cache: $0.0072
with cache: $0.0088
saved: -21.9%
```

```stdin
5 25 2 0.1
50000 1000 5
1000 4000
1000 4000
1000 4000
1000 4000
2000 0
```

```expected hidden
call 1: input=51000 read=0 write=51000
call 2: input=56000 read=51000 write=5000
call 3: input=61000 read=56000 write=5000
call 4: input=66000 read=61000 write=5000
call 5: input=71000 read=66000 write=5000
no cache: $1.6750
with cache: $0.9770
saved: 41.7%
```
:::
