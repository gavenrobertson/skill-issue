---
title: Message Routing and Mailboxes
summary: The plumbing of message-passing agents - envelopes, mailboxes, delivery guarantees, topics, dead letters, bounded queues and backpressure, request/response correlation, timeouts and deadlocks.
---

When agents share nothing and talk only through messages, you need the same machinery as any distributed
system. The good news is that it is old, well-understood machinery: the **actor model**. Each agent is an
actor with a **mailbox** (a queue). It processes one message at a time, can send messages to other actors'
addresses, and changes only its own state.

## The envelope

Never pass bare strings between agents. Wrap every message in an envelope your router can reason about:

```json
{
  "id": "msg-0193",
  "from": "lead",
  "to": "researcher",
  "type": "request",
  "correlation_id": null,
  "sent_at": 1714,
  "payload": {"task": "Find the rate limits of the search API", "report_format": "bullet list"}
}
```

- `id` is unique per message, so duplicates can be detected and logs can refer to it.
- `type` separates **requests** (expect a reply), **responses** (answer a request) and **events**
  (fire-and-forget notifications).
- `correlation_id` on a response names the request it answers. Without it, a lead with three outstanding
  requests can't tell which report is which.

## Delivery guarantees

What can your router promise?

- **Ordering.** Messages from one sender to one receiver are usually delivered in the order they were sent
  (FIFO per pair). Messages from *different* senders have no defined order relative to each other.
- **At-most-once vs at-least-once.** If a delivery might be lost, you retry, and then the receiver might see a
  message twice. As in the previous module, the cure is idempotent handling keyed by the message `id`.
- **Dead letters.** A message to an address that doesn't exist (a typo in an agent name, an agent that was
  shut down) should not vanish. Put it in a **dead letter queue** and log it; silent loss is the worst
  failure mode because nothing ever times out visibly.

## Topics: publish/subscribe

Direct addressing (`to: "researcher"`) couples the sender to the receiver. With **topics**, agents
**subscribe** to named channels and senders **publish** to a topic without knowing who listens:
`findings.security` might be read by the lead and an audit logger. A publish with no subscribers is,
again, a dead letter.

## Bounded mailboxes and backpressure

An unbounded mailbox is a memory leak waiting for a fast producer. Give mailboxes a **capacity** and a
policy for when they are full:

| Policy | Effect | Good for |
| --- | --- | --- |
| drop newest | reject the incoming message | rate-limited inputs where old items are still valid |
| drop oldest | evict the oldest queued message | status updates where only the latest matters |
| block / reject to sender | the sender waits or gets an error | work items that must not be lost |

Telling the sender "I'm full" is **backpressure**: it slows the producer down instead of silently losing
work.

## Request/response over asynchronous messages

A request sent through a mailbox may be answered much later, or never. The sender keeps a table of
**pending requests** keyed by id, each with a **deadline**:

- a response whose `correlation_id` is pending completes that request
- a request whose deadline passes **times out**; the sender stops waiting and can retry or give up
- a response that arrives after its request timed out is **late** and must be ignored (the sender has
  already moved on, maybe retried; acting on it now could apply a result twice)
- a response for an id that was never sent is a bug or an attack; log it

## Deadlocks

If agent A waits for a reply from B while B waits for a reply from A, neither ever proceeds. With more agents
the cycle can be longer (A waits for B, B for C, C for A). Draw the **wait-for graph** (an edge `A -> B`
means "A is blocked waiting on B") and a cycle in it is a deadlock. Two defences: timeouts on every wait
(the cycle breaks when one times out), and detecting cycles in the wait-for graph directly.

```cpp run
#include <deque>
#include <iostream>
#include <map>
#include <string>

struct Envelope {
    int id;
    std::string from, to, text;
};

int main() {
    std::map<std::string, std::deque<Envelope>> mailbox = {{"lead", {}}, {"researcher", {}}};
    std::deque<Envelope> deadLetters;
    int nextId = 1;
    auto send = [&](const std::string& from, const std::string& to, const std::string& text) {
        Envelope e{nextId++, from, to, text};
        auto it = mailbox.find(to);
        if (it == mailbox.end()) deadLetters.push_back(e);
        else it->second.push_back(e);
    };
    send("lead", "researcher", "find rate limits");
    send("lead", "reseacher", "find pricing");   // typo in the address
    send("researcher", "lead", "limit is 50 rpm");

    for (auto& [name, box] : mailbox) {
        while (!box.empty()) {
            const Envelope& e = box.front();
            std::cout << name << " <- #" << e.id << " from " << e.from << ": " << e.text << '\n';
            box.pop_front();
        }
    }
    for (const auto& e : deadLetters) std::cout << "dead letter #" << e.id << " to " << e.to << '\n';
}
```

```output
lead <- #3 from researcher: limit is 50 rpm
researcher <- #1 from lead: find rate limits
dead letter #2 to reseacher
```

:::quiz
A lead sends a request with a 30-second deadline. The request times out, the lead retries, and then the
**original** response arrives. What should the lead do with it?

- [ ] Use it, since it answers the question
- [x] Ignore it as a late response; the retry's response will complete the pending request
- [ ] Treat it as the answer to the retry
- [ ] Crash, because responses must never arrive late

After a timeout the original request is no longer pending. Acting on its late answer could apply a result
twice or mix up which attempt produced what.
:::

:::exercise Mailbox router {easy}
Route messages between agents' mailboxes.

**Input:** the first line is `agents NAME1 NAME2 ...`. Then commands:

- `send FROM TO TEXT...`: deliver to `TO`'s mailbox, or, if `TO` is not a known agent, print
  `dead letter: FROM -> TO: TEXT`
- `recv NAME`: take the oldest message from `NAME`'s mailbox and print `NAME <- FROM: TEXT`, or
  `NAME: empty`

Message texts keep their words separated by single spaces. After the last command print
`pending: NAME=N ...` for every agent in the order of the first line.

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
#include <deque>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <utility>
#include <vector>

int main() {
    std::vector<std::string> order;
    std::map<std::string, std::deque<std::pair<std::string, std::string>>> boxes;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "agents") {
            for (std::string a; in >> a;) {
                order.push_back(a);
                boxes[a];
            }
        } else if (cmd == "send") {
            std::string from, to, text, w;
            in >> from >> to;
            while (in >> w) text += (text.empty() ? "" : " ") + w;
            auto it = boxes.find(to);
            if (it == boxes.end()) std::cout << "dead letter: " << from << " -> " << to << ": " << text << '\n';
            else it->second.emplace_back(from, text);
        } else if (cmd == "recv") {
            std::string name;
            in >> name;
            auto it = boxes.find(name);
            if (it == boxes.end() || it->second.empty()) {
                std::cout << name << ": empty\n";
            } else {
                std::cout << name << " <- " << it->second.front().first << ": " << it->second.front().second << '\n';
                it->second.pop_front();
            }
        }
    }
    std::cout << "pending:";
    for (const auto& a : order) std::cout << ' ' << a << '=' << boxes[a].size();
    std::cout << '\n';
}
```

```hint
A `std::deque` per agent is a FIFO queue: `push_back` to deliver, `front` and `pop_front` to receive.
```

```stdin
agents lead researcher coder
send lead researcher find the API docs
send lead coder implement retries
send coder lead which backoff?
recv researcher
recv lead
recv lead
send lead tester run the suite
```

```expected
researcher <- lead: find the API docs
lead <- coder: which backoff?
lead: empty
dead letter: lead -> tester: run the suite
pending: lead=0 researcher=0 coder=1
```

```stdin
agents a
recv a
send a a   note to   self
recv a
recv zed
```

```expected hidden
a: empty
a <- a: note to self
zed: empty
pending: a=0
```
:::

:::exercise Topics with bounded mailboxes {medium}
Add publish/subscribe and bounded mailboxes with a drop policy.

**Input** commands, in order:

- `agent NAME CAPACITY POLICY`: `POLICY` is `drop_oldest` or `drop_newest`
- `subscribe NAME TOPIC`
- `publish FROM TOPIC TEXT...`: deliver to every subscriber of `TOPIC` except `FROM`, in subscription
  order. If there is nobody to deliver to, print `dead letter: TOPIC: TEXT`
- `drain NAME`: print every queued message, oldest first, as `NAME <- [TOPIC] FROM: TEXT`, then empty the
  mailbox; print `NAME: empty` if there was none

When a delivery finds the mailbox full: with `drop_oldest`, remove the oldest queued message, print
`NAME dropped oldest: TEXT` (that message's text) and queue the new one; with `drop_newest`, print
`NAME dropped newest: TEXT` (the new message's text) and don't queue it.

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
#include <deque>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include <vector>

struct Msg {
    std::string topic, from, text;
};
struct Box {
    std::size_t capacity = 0;
    bool dropOldest = true;
    std::deque<Msg> q;
};

int main() {
    std::map<std::string, Box> boxes;
    std::map<std::string, std::vector<std::string>> subscribers;
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        std::string cmd;
        if (!(in >> cmd)) continue;
        if (cmd == "agent") {
            std::string name, policy;
            Box b;
            in >> name >> b.capacity >> policy;
            b.dropOldest = policy == "drop_oldest";
            boxes[name] = b;
        } else if (cmd == "subscribe") {
            std::string name, topic;
            in >> name >> topic;
            subscribers[topic].push_back(name);
        } else if (cmd == "publish") {
            std::string from, topic, text, w;
            in >> from >> topic;
            while (in >> w) text += (text.empty() ? "" : " ") + w;
            int delivered = 0;
            for (const auto& name : subscribers[topic]) {
                if (name == from) continue;
                ++delivered;
                Box& b = boxes[name];
                if (b.q.size() >= b.capacity) {
                    if (!b.dropOldest) {
                        std::cout << name << " dropped newest: " << text << '\n';
                        continue;
                    }
                    if (!b.q.empty()) {
                        std::cout << name << " dropped oldest: " << b.q.front().text << '\n';
                        b.q.pop_front();
                    }
                }
                if (b.q.size() < b.capacity) b.q.push_back({topic, from, text});
            }
            if (delivered == 0) std::cout << "dead letter: " << topic << ": " << text << '\n';
        } else if (cmd == "drain") {
            std::string name;
            in >> name;
            Box& b = boxes[name];
            if (b.q.empty()) std::cout << name << ": empty\n";
            for (const auto& m : b.q) std::cout << name << " <- [" << m.topic << "] " << m.from << ": " << m.text << '\n';
            b.q.clear();
        }
    }
}
```

```hint
Keep subscribers as a `std::map<topic, std::vector<name>>` so delivery follows subscription order.
```

```hint
A mailbox with capacity 0 can never hold anything: with `drop_newest` every delivery is dropped, and with
`drop_oldest` there is nothing to evict and nothing is queued. Make sure your code doesn't pop from an
empty deque.
```

```stdin
agent lead 2 drop_newest
agent audit 2 drop_oldest
subscribe lead findings
subscribe audit findings
subscribe audit status
publish researcher findings rate limit is 50 rpm
publish researcher findings retries use jitter
publish coder findings timeout missing
publish lead status plan approved
drain lead
drain audit
publish lead deploys v2 shipped
drain lead
```

```expected
lead dropped newest: timeout missing
audit dropped oldest: rate limit is 50 rpm
audit dropped oldest: retries use jitter
lead <- [findings] researcher: rate limit is 50 rpm
lead <- [findings] researcher: retries use jitter
audit <- [findings] coder: timeout missing
audit <- [status] lead: plan approved
dead letter: deploys: v2 shipped
lead: empty
```

```stdin
agent solo 0 drop_oldest
agent other 1 drop_newest
subscribe solo t
subscribe other t
publish other t hello
publish solo t hi there
publish x t third
drain solo
drain other
```

```expected hidden
other dropped newest: third
solo: empty
other <- [t] solo: hi there
```
:::

:::exercise Correlate requests and responses {hard}
Track outstanding requests between agents with deadlines, and classify every response.

**Input:** one event per line, with non-decreasing times:

- `T request ID FROM TO TIMEOUT`: a request sent at time `T`, due by `T + TIMEOUT` (inclusive)
- `T response ID`: a response correlated to request `ID` arrives at time `T`

**Processing:** before handling an event at time `T`, every pending request whose deadline is **less than**
`T` times out, in order of deadline and then id (ids compared as strings), printing
`t=DEADLINE timeout ID (FROM->TO)`. Then:

- a request whose `ID` was already used (pending, answered or timed out): `t=T duplicate request ID (rejected)`
- a new request: becomes pending (print nothing)
- a response to a pending request: `t=T reply ID after L ticks` (`L = T - sent time`)
- a response to a request that timed out: `t=T late reply ID (ignored)`
- a response to a request that was already answered: `t=T duplicate reply ID`
- a response to an id never requested: `t=T unknown reply ID`

At the end of the input, every still-pending request times out (same order and format).

**Output:** those lines, then `answered A, timed out B, late C`.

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
#include <set>
#include <sstream>
#include <string>
#include <utility>

struct Request {
    std::string from, to, state = "pending";
    long long sent = 0, deadline = 0;
};

int main() {
    std::map<std::string, Request> reqs;
    std::set<std::pair<long long, std::string>> pending;   // (deadline, id)
    int answered = 0, timedOut = 0, late = 0;
    auto expire = [&](long long before, bool all) {
        while (!pending.empty() && (all || pending.begin()->first < before)) {
            auto [deadline, id] = *pending.begin();
            pending.erase(pending.begin());
            Request& r = reqs[id];
            r.state = "timeout";
            ++timedOut;
            std::cout << "t=" << deadline << " timeout " << id << " (" << r.from << "->" << r.to << ")\n";
        }
    };
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream in(line);
        long long t;
        std::string kind, id;
        if (!(in >> t >> kind >> id)) continue;
        expire(t, false);
        auto it = reqs.find(id);
        if (kind == "request") {
            if (it != reqs.end()) {
                std::cout << "t=" << t << " duplicate request " << id << " (rejected)\n";
                continue;
            }
            Request r;
            long long timeout;
            in >> r.from >> r.to >> timeout;
            r.sent = t;
            r.deadline = t + timeout;
            reqs[id] = r;
            pending.insert({r.deadline, id});
        } else if (kind == "response") {
            if (it == reqs.end()) {
                std::cout << "t=" << t << " unknown reply " << id << '\n';
            } else if (it->second.state == "pending") {
                it->second.state = "answered";
                pending.erase({it->second.deadline, id});
                ++answered;
                std::cout << "t=" << t << " reply " << id << " after " << t - it->second.sent << " ticks\n";
            } else if (it->second.state == "timeout") {
                ++late;
                std::cout << "t=" << t << " late reply " << id << " (ignored)\n";
            } else {
                std::cout << "t=" << t << " duplicate reply " << id << '\n';
            }
        }
    }
    expire(0, true);
    std::cout << "answered " << answered << ", timed out " << timedOut << ", late " << late << '\n';
}
```

```hint
Keep pending requests in a `std::set<std::pair<deadline, id>>`. Expiring is then "pop from the front while
the deadline is less than the current time", and it comes out in exactly the required order.
```

```hint
Keep **every** request ever seen in a map with its state (`pending`, `answered`, `timeout`). The state is
what distinguishes a late reply from a duplicate one and from an unknown one.
```

```stdin
0 request r1 lead researcher 10
1 request r2 lead coder 5
4 response r2
6 request r3 lead tester 3
10 response r1
12 response r3
13 response r1
```

```expected
t=4 reply r2 after 3 ticks
t=9 timeout r3 (lead->tester)
t=10 reply r1 after 10 ticks
t=12 late reply r3 (ignored)
t=13 duplicate reply r1
answered 2, timed out 1, late 1
```

```stdin
0 request a x y 2
0 request b x z 2
3 response b
3 request a x y 9
5 response nope
5 request c y x 0
5 response c
```

```expected
t=2 timeout a (x->y)
t=2 timeout b (x->z)
t=3 late reply b (ignored)
t=3 duplicate request a (rejected)
t=5 unknown reply nope
t=5 reply c after 0 ticks
answered 1, timed out 2, late 1
```

```stdin
0 request q1 a b 5
0 request q0 a c 5
2 request q2 b a 1
9 response q0
```

```expected hidden
t=3 timeout q2 (b->a)
t=5 timeout q0 (a->c)
t=5 timeout q1 (a->b)
t=9 late reply q0 (ignored)
answered 0, timed out 3, late 1
```

```stdin
7 request only a b 3
```

```expected hidden
t=10 timeout only (a->b)
answered 0, timed out 1, late 0
```
:::
