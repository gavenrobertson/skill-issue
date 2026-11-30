---
title: Retries, Backoff and Timeouts
summary: Which API errors are worth retrying, exponential backoff with full jitter, honoring retry-after, deadlines and timeouts, safe retries of tools with side effects, and how to make all of it testable with an injected clock and PRNG.
---

Over thousands of model calls, some will fail: rate limits, an overloaded service, a dropped connection.
An agent that dies on the first `529` is useless; one that hammers the API in a tight retry loop makes
the outage worse. The standard answer is **retries with exponential backoff and jitter**, bounded by
attempt limits and deadlines.

## Which errors to retry

| Failure | Retry? | Why |
| --- | --- | --- |
| `400` invalid request, `401` auth, `402` billing, `403` permission, `404` not found, `413` too large | no | the same request fails the same way; fix it |
| `429` rate limit | yes, after waiting | honor the `retry-after` header when present; a 429 for a hard spend cap won't clear by waiting |
| `500` internal error, `529` overloaded | yes | usually transient |
| connection reset, timeout | yes | the request may or may not have been processed |
| an `error` event in the middle of a stream | yes | retry the whole request |

The official SDKs already retry some of these automatically (with a configurable maximum). If you add
your own retry layer on top, the attempts **multiply**: three SDK retries inside five of yours is twenty
calls. Retry in one place.

## Exponential backoff with jitter

Wait longer after each failure: `base * 2^(n-1)` before retry `n`, capped at a maximum. Doubling gives an
overloaded service room to recover. The cap keeps waits reasonable.

Exponential backoff alone has a flaw: if a thousand clients fail at the same moment, they all retry at
the same moments too, in synchronized waves (the *thundering herd*). **Jitter** spreads them out. With
**full jitter**, the actual wait is a uniformly random value between 0 and the backoff value:

```
backoff(n) = min(cap, base * 2^(n-1))
wait(n)    = random integer in [0, backoff(n)]
```

When the server says how long to wait (a `retry-after` header on a 429), use that instead.

## Deadlines and timeouts

Bound every request with a **timeout**, and the whole operation with a **deadline**: before each retry,
check whether waiting and trying again could still finish in time; if not, give up now instead of
waiting uselessly. Be careful with library timeouts: many HTTP clients' timeouts are *per read*, reset by
every byte received, so a connection trickling data can block far longer than the number suggests. Track
a deadline with a monotonic clock (`std::chrono::steady_clock`) at the loop level.

## Retries and side effects

Retrying a **model call** is safe: it doesn't change anything (it just costs money). Retrying a **tool**
is a different matter. If `send_email` timed out, did the email go out? Blindly retrying might send it
twice. For tools with side effects:

- pass an **idempotency key** (for example the `tool_use` id) so the downstream service can drop duplicates,
- or check the state before redoing the action,
- or don't retry automatically: return an error result and let the model (or a human) decide.

## Making it testable

Retry logic is notoriously under-tested, because real failures are rare and real waits are slow. Inject
the two sources of non-determinism, **time** and **randomness**:

```cpp
struct RetryPolicy {
    long long baseMs, capMs;
    int maxAttempts;
};

// the real program passes a sleeping function and a random generator; tests pass fakes
template <class Attempt, class Sleep, class Random>
Result callWithRetries(const RetryPolicy& p, Attempt attempt, Sleep sleep, Random random);
```

A test supplies a fake `sleep` that just adds to a counter, and a seeded pseudo-random generator, so the
exact sequence of waits is reproducible. The exercises below do exactly that.

:::quiz
A request fails with `400 invalid_request_error`. What should the retry logic do?

- [ ] Retry immediately
- [ ] Retry with exponential backoff
- [x] Not retry: report the error, because the request itself is wrong
- [ ] Retry once with a different model

A 400 means the request is malformed; sending it again gives the same answer. Only transient failures
are worth retrying.
:::

:::quiz
Why add random jitter to exponential backoff?

- [ ] To make each individual retry faster
- [x] So clients that failed at the same time don't all retry at the same time
- [ ] Because servers reject retries that arrive at exact intervals
- [ ] To make the wait time unpredictable for security reasons

Without jitter, synchronized clients retry in waves that can keep an overloaded service down. Jitter
spreads the retries out.
:::

:::exercise Retry or not {easy}
**Input:** one outcome per line: an HTTP status code, or the words `timeout` or `connection_reset`.
**Output:** `OUTCOME: ok` for codes 200 to 299, `OUTCOME: retry` for 429, 500, 502, 503, 504, 529,
`timeout` and `connection_reset`, and `OUTCOME: fail` for everything else.

```cpp starter
#include <iostream>
#include <string>

int main() {
    std::string outcome;
    while (std::cin >> outcome) {
        std::cout << outcome << ": retry\n";
    }
}
```

```cpp solution
#include <iostream>
#include <set>
#include <string>

std::string classify(const std::string& outcome) {
    static const std::set<std::string> transient = {"429", "500", "502", "503", "504", "529", "timeout", "connection_reset"};
    if (transient.count(outcome)) return "retry";
    if (outcome.size() == 3 && outcome[0] == '2' && outcome[1] >= '0' && outcome[1] <= '9' && outcome[2] >= '0' &&
        outcome[2] <= '9')
        return "ok";
    return "fail";
}

int main() {
    std::string outcome;
    while (std::cin >> outcome) std::cout << outcome << ": " << classify(outcome) << '\n';
}
```

```hint
A `std::set<std::string>` of the transient outcomes makes the retry check one line.
```

```stdin
200
429
400
529
timeout
```

```expected
200: ok
429: retry
400: fail
529: retry
timeout: retry
```

```stdin
201
401
503
413
connection_reset
299
404
```

```expected hidden
201: ok
401: fail
503: retry
413: fail
connection_reset: retry
299: ok
404: fail
```
:::

:::exercise Backoff schedule {medium}
Simulate the retries of one request with exponential backoff (no jitter yet).

Attempt 1 is made immediately. After failed attempt `n`, if the outcome is retryable (as in the previous
exercise) and `n < maxAttempts`, wait before attempt `n + 1`:

- the outcome's `retry-after` value if it has one (written `429:3000` for 3000 ms),
- otherwise `min(cap, base * 2^(n-1))` milliseconds.

**Input:** a line `base cap maxAttempts`, then a line of outcomes for the successive attempts (there are
always enough).
**Output:** one line per attempt, `attempt N: OUTCOME -> ACTION`, where the action is `success` (2xx),
`not retryable`, `giving up` (retryable, but it was attempt `maxAttempts`) or `retry in Dms`. Then
`total wait: Wms`. `OUTCOME` is printed as given, including any `:retry-after` part.

```cpp starter
#include <iostream>
#include <string>

int main() {
    long long base, cap;
    int maxAttempts;
    std::cin >> base >> cap >> maxAttempts;
    std::string outcome;
    while (std::cin >> outcome) {
    }
    std::cout << "total wait: 0ms\n";
}
```

```cpp solution
#include <algorithm>
#include <iostream>
#include <set>
#include <string>

std::string classify(const std::string& code) {
    static const std::set<std::string> transient = {"429", "500", "502", "503", "504", "529", "timeout", "connection_reset"};
    if (transient.count(code)) return "retry";
    if (code.size() == 3 && code[0] == '2') return "ok";
    return "fail";
}

int main() {
    long long base, cap;
    int maxAttempts;
    std::cin >> base >> cap >> maxAttempts;
    long long totalWait = 0;
    std::string outcome;
    for (int n = 1; n <= maxAttempts && std::cin >> outcome; ++n) {
        auto colon = outcome.find(':');
        std::string code = outcome.substr(0, colon);
        std::cout << "attempt " << n << ": " << outcome << " -> ";
        std::string kind = classify(code);
        if (kind == "ok") { std::cout << "success\n"; break; }
        if (kind == "fail") { std::cout << "not retryable\n"; break; }
        if (n == maxAttempts) { std::cout << "giving up\n"; break; }
        long long wait = colon != std::string::npos ? std::stoll(outcome.substr(colon + 1))
                                                    : std::min(cap, base << (n - 1));   // base * 2^(n-1)
        totalWait += wait;
        std::cout << "retry in " << wait << "ms\n";
    }
    std::cout << "total wait: " << totalWait << "ms\n";
}
```

```hint
Split each outcome at `:`: the part before is the code to classify, the part after (if any) the
retry-after value.
```

```hint
`base << (n - 1)` is `base * 2^(n-1)` for non-negative integers. Cap it with `std::min(cap, ...)`.
```

```stdin
500 8000 5
529 529 500 200
```

```expected
attempt 1: 529 -> retry in 500ms
attempt 2: 529 -> retry in 1000ms
attempt 3: 500 -> retry in 2000ms
attempt 4: 200 -> success
total wait: 3500ms
```

```stdin
1000 4000 4
429:3000 500 500 500 500
```

```expected
attempt 1: 429:3000 -> retry in 3000ms
attempt 2: 500 -> retry in 2000ms
attempt 3: 500 -> retry in 4000ms
attempt 4: 500 -> giving up
total wait: 9000ms
```

```stdin
250 1000 6
timeout 503 502 504 401 200
```

```expected hidden
attempt 1: timeout -> retry in 250ms
attempt 2: 503 -> retry in 500ms
attempt 3: 502 -> retry in 1000ms
attempt 4: 504 -> retry in 1000ms
attempt 5: 401 -> not retryable
total wait: 2750ms
```

```stdin
100 100000 3
200
```

```expected hidden
attempt 1: 200 -> success
total wait: 0ms
```
:::

:::exercise Full jitter with a deadline {medium}
Add full jitter and a deadline. Every attempt takes `latency` ms. Time starts at 0.

After failed attempt `n` (retryable, `n < maxAttempts`), compute `backoff = min(cap, base * 2^(n-1))` and
`wait = x % (backoff + 1)`, where `x` is the next value of a SplitMix64 generator seeded with `seed`
(the same generator as in module 1's challenges; draw exactly one value per wait). If
`now + wait + latency > deadline`, the next attempt couldn't finish in time: print `deadline exceeded`
instead of waiting, and stop.

**Input:** a line `base cap maxAttempts latency deadline seed`, then a line of outcomes (codes only, no
retry-after).
**Output:** per attempt, `t=T attempt N: CODE -> ACTION`, where `T` is the time the attempt **started**
and `ACTION` is `success`, `not retryable`, `giving up`, `deadline exceeded` or `retry in Dms`; then
`finished at Tms` (the time when the last attempt ended).

```cpp starter
#include <cstdint>
#include <iostream>
#include <string>

int main() {
    long long base, cap, latency, deadline;
    int maxAttempts;
    std::uint64_t seed;
    std::cin >> base >> cap >> maxAttempts >> latency >> deadline >> seed;
}
```

```cpp solution
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <set>
#include <string>

struct SplitMix64 {
    std::uint64_t state;
    std::uint64_t next() {
        state += 0x9E3779B97F4A7C15ULL;
        std::uint64_t z = state;
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
        return z ^ (z >> 31);
    }
};

std::string classify(const std::string& code) {
    static const std::set<std::string> transient = {"429", "500", "502", "503", "504", "529", "timeout", "connection_reset"};
    if (transient.count(code)) return "retry";
    if (code.size() == 3 && code[0] == '2') return "ok";
    return "fail";
}

int main() {
    long long base, cap, latency, deadline;
    int maxAttempts;
    std::uint64_t seed;
    std::cin >> base >> cap >> maxAttempts >> latency >> deadline >> seed;
    SplitMix64 rng{seed};
    long long now = 0;
    std::string code;
    for (int n = 1; n <= maxAttempts && std::cin >> code; ++n) {
        std::cout << "t=" << now << " attempt " << n << ": " << code << " -> ";
        now += latency;   // the attempt itself
        std::string kind = classify(code);
        if (kind == "ok") { std::cout << "success\n"; break; }
        if (kind == "fail") { std::cout << "not retryable\n"; break; }
        if (n == maxAttempts) { std::cout << "giving up\n"; break; }
        long long backoff = std::min(cap, base << (n - 1));
        long long wait = static_cast<long long>(rng.next() % static_cast<std::uint64_t>(backoff + 1));
        if (now + wait + latency > deadline) { std::cout << "deadline exceeded\n"; break; }
        std::cout << "retry in " << wait << "ms\n";
        now += wait;
    }
    std::cout << "finished at " << now << "ms\n";
}
```

```hint
Keep a single `now` variable: add `latency` when an attempt runs and `wait` when you sleep. The attempt's
start time is `now` before adding its latency.
```

```hint
Draw the random number only when you are about to compute a wait, and use unsigned arithmetic for
SplitMix64.
```

```stdin
500 8000 6 200 60000 42
529 529 500 529 200
```

```expected
t=0 attempt 1: 529 -> retry in 73ms
t=273 attempt 2: 529 -> retry in 313ms
t=786 attempt 3: 500 -> retry in 168ms
t=1154 attempt 4: 529 -> retry in 542ms
t=1896 attempt 5: 200 -> success
finished at 2096ms
```

```stdin
1000 30000 10 1000 9000 7
500 500 500 500 500 500 500
```

```expected
t=0 attempt 1: 500 -> retry in 310ms
t=1310 attempt 2: 500 -> retry in 1650ms
t=3960 attempt 3: 500 -> retry in 2921ms
t=7881 attempt 4: 500 -> deadline exceeded
finished at 8881ms
```

```stdin
100 400 4 50 100000 123456789
503 timeout 429 529
```

```expected hidden
t=0 attempt 1: 503 -> retry in 82ms
t=132 attempt 2: timeout -> retry in 126ms
t=308 attempt 3: 429 -> retry in 9ms
t=367 attempt 4: 529 -> giving up
finished at 417ms
```

```stdin
100 400 4 50 100000 1
404
```

```expected hidden
t=0 attempt 1: 404 -> not retryable
finished at 50ms
```
:::
